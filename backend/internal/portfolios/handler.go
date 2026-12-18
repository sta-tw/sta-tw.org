package portfolios

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"sta-backend/internal/auth"
	"sta-backend/internal/security"
	"sta-backend/internal/storage"
)

const (
	// Ten 20 MiB files plus room for the JSON payload and multipart framing.
	maxSaveRequestBytes   = MaxItems*MaxFileBytes + 1<<20
	multipartMemoryBytes  = 1 << 20
	uploadReadTimeout     = 2 * time.Minute
	uploadResponseTimeout = 30 * time.Second
	uploadRequestsPerMin  = 10
	downloadURLLifetime   = 5 * time.Minute
	blobCleanupTimeout    = 30 * time.Second
	maxPayloadFieldLength = 64 << 10
)

type Handler struct {
	authService        *auth.Service
	repository         Repository
	blobStore          storage.BlobStore
	scanner            storage.Scanner
	uploadLimiter      *security.FixedWindowLimiter
	viewLimiter        *security.FixedWindowLimiter
	distributedLimiter security.DistributedLimiter
	notifier           Notifier
	views              ViewRecorder
}

// ConfigureDistributedLimiter wires a cross-replica rate-limit backend on top
// of the local fast-path limiter.
func (h *Handler) ConfigureDistributedLimiter(limiter security.DistributedLimiter) {
	h.distributedLimiter = limiter
}

func NewHandler(authService *auth.Service, repository Repository, blobStore storage.BlobStore, scanner storage.Scanner) (*Handler, error) {
	if authService == nil || repository == nil || blobStore == nil {
		return nil, errors.New("portfolios handler dependencies are missing")
	}
	return &Handler{
		authService:   authService,
		repository:    repository,
		blobStore:     blobStore,
		scanner:       scanner,
		uploadLimiter: security.NewFixedWindowLimiter(uploadRequestsPerMin, time.Minute, 10000),
	}, nil
}

func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/me/portfolios", h.listMine)
	mux.HandleFunc("GET /api/v1/me/portfolios/{portfolioID}", h.getMine)
	mux.HandleFunc("POST /api/v1/portfolios", h.create)
	mux.HandleFunc("GET /api/v1/portfolios", h.browse)
	mux.HandleFunc("PUT /api/v1/portfolios/{portfolioID}", h.update)
	mux.HandleFunc("DELETE /api/v1/portfolios/{portfolioID}", h.delete)
	mux.HandleFunc("POST /api/v1/portfolios/{portfolioID}/submit", h.submit)
	mux.HandleFunc("PUT /api/v1/portfolios/{portfolioID}/like", h.like)
	mux.HandleFunc("DELETE /api/v1/portfolios/{portfolioID}/like", h.unlike)
	mux.HandleFunc("POST /api/v1/portfolios/{portfolioID}/views", h.recordView)
	mux.HandleFunc("GET /api/v1/users/{username}/portfolios", h.listUserPortfolios)
	mux.HandleFunc("GET /api/v1/saved-portfolios", h.listSaved)
	mux.HandleFunc("PUT /api/v1/saved-portfolios/{portfolioID}", h.save)
	mux.HandleFunc("DELETE /api/v1/saved-portfolios/{portfolioID}", h.unsave)
	mux.HandleFunc("GET /api/v1/portfolio-items/{itemID}/download", h.download)
	mux.HandleFunc("GET /api/v1/portfolio-items/{itemID}/preview", h.preview)
	mux.HandleFunc("GET /api/v1/admin/portfolios", h.listAdmin)
	mux.HandleFunc("POST /api/v1/admin/portfolios/{portfolioID}/review", h.review)
}

func (h *Handler) listMine(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	portfolios, err := h.repository.ListMine(r.Context(), session.Session.Account.ID)
	if err != nil {
		writeRepositoryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": portfolios})
}

func (h *Handler) getMine(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	portfolioID, ok := pathID(w, r, "portfolioID")
	if !ok {
		return
	}
	portfolio, err := h.repository.GetMine(r.Context(), session.Session.Account.ID, portfolioID)
	if err != nil {
		writeRepositoryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": portfolio})
}

func (h *Handler) create(w http.ResponseWriter, r *http.Request) {
	h.savePortfolio(w, r, false)
}

func (h *Handler) update(w http.ResponseWriter, r *http.Request) {
	h.savePortfolio(w, r, true)
}

type stagedPart struct {
	index  int
	itemID uuid.UUID
	upload storage.StagedUpload
}

func (h *Handler) savePortfolio(w http.ResponseWriter, r *http.Request, existing bool) {
	session, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	account := session.Session.Account
	portfolioID := uuid.New()
	if existing {
		if portfolioID, ok = pathID(w, r, "portfolioID"); !ok {
			return
		}
	}
	if !h.allowUpload(w, r, account.ID) {
		return
	}

	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "multipart/form-data" {
		writeError(w, http.StatusBadRequest, "invalid_multipart", "multipart request is invalid")
		return
	}
	// The server's default deadlines are too short for larger PDFs on
	// slow connections. Extend them only after authentication and rate limiting.
	controller := http.NewResponseController(w)
	uploadDeadline := time.Now().Add(uploadReadTimeout)
	if err := controller.SetWriteDeadline(uploadDeadline.Add(uploadResponseTimeout)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		writeError(w, http.StatusInternalServerError, "internal_error", "could not configure upload timeout")
		return
	}
	if err := controller.SetReadDeadline(uploadDeadline); err != nil && !errors.Is(err, http.ErrNotSupported) {
		writeError(w, http.StatusInternalServerError, "internal_error", "could not configure upload timeout")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxSaveRequestBytes)
	if err := r.ParseMultipartForm(multipartMemoryBytes); err != nil {
		if errors.Is(err, os.ErrDeadlineExceeded) {
			writeError(w, http.StatusRequestTimeout, "upload_timeout", "the upload took too long")
			return
		}
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "uploaded files are too large")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid_multipart", "multipart request is invalid")
		return
	}
	defer func() { _ = r.MultipartForm.RemoveAll() }()

	payload := r.MultipartForm.Value["payload"]
	if len(payload) != 1 || len(r.MultipartForm.Value) != 1 || len(payload[0]) > maxPayloadFieldLength {
		writeError(w, http.StatusBadRequest, "invalid_request", "payload is invalid")
		return
	}
	var input SaveInput
	if err := decodeJSON(strings.NewReader(payload[0]), &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "payload is invalid")
		return
	}
	input, err = NormalizeSaveInput(input)
	if err != nil {
		writeError(w, http.StatusUnprocessableEntity, "validation_failed", "portfolio data is invalid")
		return
	}
	if (input.Visibility == VisibilityExchange || input.Visibility == VisibilityPublicExchange) && !isVerifiedIdentity(account.IdentityStatus) {
		writeError(w, http.StatusForbidden, "verification_required", "verified identity is required")
		return
	}

	fileHeaders := map[int]*multipart.FileHeader{}
	fileIndexes := map[int]bool{}
	for field, headers := range r.MultipartForm.File {
		index, ok := ParseFileField(field)
		if !ok || len(headers) != 1 {
			writeError(w, http.StatusUnprocessableEntity, "validation_failed", "file parts are invalid")
			return
		}
		fileHeaders[index] = headers[0]
		fileIndexes[index] = true
	}

	currentItems := map[uuid.UUID]bool{}
	if existing {
		current, err := h.repository.GetMine(r.Context(), account.ID, portfolioID)
		if err != nil {
			writeRepositoryError(w, err)
			return
		}
		for _, item := range current.Items {
			currentItems[item.ID] = true
		}
	}
	plan, err := PlanItems(input.Items, currentItems, fileIndexes, uuid.New)
	if err != nil {
		writeError(w, http.StatusUnprocessableEntity, "validation_failed", "portfolio items are invalid")
		return
	}

	staged := make([]stagedPart, 0, len(fileHeaders))
	defer func() {
		for _, part := range staged {
			part.upload.Close()
		}
	}()
	for _, item := range plan {
		if item.FileIndex < 0 {
			continue
		}
		upload, status, code, ok := stagePDF(fileHeaders[item.FileIndex])
		if !ok {
			writeError(w, status, code, "uploaded file was rejected")
			return
		}
		staged = append(staged, stagedPart{index: item.FileIndex, itemID: item.ID, upload: upload})
		if err := storage.ScanStagedUpload(r.Context(), h.scanner, upload); err != nil {
			if errors.Is(err, storage.ErrMalwareDetected) {
				writeError(w, http.StatusUnprocessableEntity, "malware_detected", "uploaded file was rejected")
			} else {
				writeError(w, http.StatusServiceUnavailable, "scan_unavailable", "file scanning is temporarily unavailable")
			}
			return
		}
	}

	uploaded := map[int]*UploadedFile{}
	newKeys := make([]string, 0, len(staged))
	for _, part := range staged {
		key := StorageKey(account.ID, portfolioID, part.itemID, uuid.New())
		newKeys = append(newKeys, key)
		if err := h.putStaged(r.Context(), key, part.upload); err != nil {
			h.removeBlobs(r.Context(), newKeys)
			writeError(w, http.StatusBadGateway, "storage_unavailable", "file storage is unavailable")
			return
		}
		uploaded[part.index] = &UploadedFile{
			StorageKey:       key,
			OriginalFileName: part.upload.OriginalName,
			SizeBytes:        part.upload.Size,
			SHA256Hex:        part.upload.SHA256Hex,
		}
	}

	data := SaveData{
		AcademicYear: input.AcademicYear,
		SchoolName:   input.SchoolName,
		ProgramName:  input.ProgramName,
		Visibility:   input.Visibility,
		Items:        make([]ItemWrite, 0, len(plan)),
	}
	for _, item := range plan {
		write := ItemWrite{ID: item.ID, Existing: item.Existing, Name: item.Name}
		if item.FileIndex >= 0 {
			write.File = uploaded[item.FileIndex]
		}
		data.Items = append(data.Items, write)
	}

	var portfolio Portfolio
	var staleKeys []string
	status := http.StatusCreated
	if existing {
		portfolio, staleKeys, err = h.repository.Update(r.Context(), account.ID, portfolioID, data)
		status = http.StatusOK
	} else {
		portfolio, err = h.repository.Create(r.Context(), account.ID, portfolioID, data)
	}
	if err != nil {
		h.removeBlobs(r.Context(), newKeys)
		writeRepositoryError(w, err)
		return
	}
	h.removeBlobs(r.Context(), staleKeys)
	writeJSON(w, status, map[string]any{"data": portfolio})
}

// stagePDF copies one file part to a private temp file, enforcing the PDF
// type and the per-file size limit.
func stagePDF(header *multipart.FileHeader) (storage.StagedUpload, int, string, bool) {
	if header == nil {
		return storage.StagedUpload{}, http.StatusUnprocessableEntity, "validation_failed", false
	}
	if header.Size > MaxFileBytes {
		return storage.StagedUpload{}, http.StatusRequestEntityTooLarge, "file_too_large", false
	}
	declared := header.Header.Get("Content-Type")
	if err := CheckPDFUpload(header.Filename, declared); err != nil {
		return storage.StagedUpload{}, http.StatusUnprocessableEntity, "invalid_file", false
	}
	file, err := header.Open()
	if err != nil {
		return storage.StagedUpload{}, http.StatusBadRequest, "invalid_multipart", false
	}
	defer file.Close()
	upload, err := storage.StageUploadWithLimit(header.Filename, PDFContentType, file, MaxFileBytes)
	if err != nil {
		return storage.StagedUpload{}, http.StatusUnprocessableEntity, "invalid_file", false
	}
	if upload.ContentType != PDFContentType || !stagedHasPDFSignature(upload.Path) {
		upload.Close()
		return storage.StagedUpload{}, http.StatusUnprocessableEntity, "invalid_file", false
	}
	return upload, 0, "", true
}

func stagedHasPDFSignature(path string) bool {
	file, err := os.Open(path)
	if err != nil {
		return false
	}
	defer file.Close()
	header := make([]byte, 5)
	if _, err := io.ReadFull(file, header); err != nil {
		return false
	}
	return HasPDFSignature(header)
}

func (h *Handler) putStaged(ctx context.Context, key string, upload storage.StagedUpload) error {
	file, err := os.Open(upload.Path)
	if err != nil {
		return err
	}
	defer file.Close()
	return h.blobStore.Put(ctx, key, file, upload.Size, PDFContentType)
}

// removeBlobs deletes objects best-effort, even if the request was canceled.
func (h *Handler) removeBlobs(ctx context.Context, keys []string) {
	if len(keys) == 0 {
		return
	}
	cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), blobCleanupTimeout)
	defer cancel()
	for _, key := range keys {
		if key != "" {
			_ = h.blobStore.Remove(cleanupCtx, key)
		}
	}
}

func (h *Handler) allowUpload(w http.ResponseWriter, r *http.Request, accountID uuid.UUID) bool {
	now := time.Now()
	result := h.uploadLimiter.Take(accountID.String(), now)
	security.WriteRateLimitHeaders(w, result, now)
	allowed, err := security.CheckDistributed(r.Context(), h.distributedLimiter, result.Allowed, "portfolios-upload", accountID.String(), uploadRequestsPerMin, time.Minute, now)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "rate_limit_unavailable", "rate limiting is temporarily unavailable")
		return false
	}
	if !allowed {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "too many uploads")
		return false
	}
	return true
}

func (h *Handler) submit(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	portfolioID, ok := pathID(w, r, "portfolioID")
	if !ok {
		return
	}
	portfolio, err := h.repository.Submit(r.Context(), session.Session.Account.ID, portfolioID)
	if err != nil {
		writeRepositoryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": portfolio})
}

func (h *Handler) delete(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	portfolioID, ok := pathID(w, r, "portfolioID")
	if !ok {
		return
	}
	keys, err := h.repository.Delete(r.Context(), session.Session.Account.ID, portfolioID)
	if err != nil {
		writeRepositoryError(w, err)
		return
	}
	h.removeBlobs(r.Context(), keys)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) browse(w http.ResponseWriter, r *http.Request) {
	visibility := r.URL.Query().Get("visibility")
	if visibility != VisibilityExchange && visibility != VisibilityPublic {
		writeError(w, http.StatusBadRequest, "invalid_query", "visibility must be exchange or public")
		return
	}
	terms, err := SearchTerms(r.URL.Query().Get("q"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_query", "search query is invalid")
		return
	}
	var viewerID uuid.UUID
	var admin bool
	if visibility == VisibilityExchange {
		w.Header().Set("Cache-Control", "no-store")
		session, ok := h.requireSession(w, r)
		if !ok {
			return
		}
		account := session.Session.Account
		admin, err = h.adminRead(r, account)
		if err != nil {
			writeReadAuthorizationError(w, err)
			return
		}
		if !admin {
			if !isVerifiedIdentity(account.IdentityStatus) {
				writeError(w, http.StatusForbidden, "verification_required", "verified identity is required")
				return
			}
			shared, err := h.repository.HasApprovedShare(r.Context(), account.ID, 0)
			if err != nil {
				writeRepositoryError(w, err)
				return
			}
			if !shared {
				writeError(w, http.StatusForbidden, "exchange_share_required", "an approved portfolio participating in exchange for a verified cohort is required")
				return
			}
		}
		viewerID = account.ID
	} else {
		viewerID = h.optionalViewer(r).ID
	}
	portfolios, err := h.repository.Browse(r.Context(), viewerID, visibility, terms, admin)
	if err != nil {
		writeRepositoryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": portfolios})
}

func (h *Handler) listUserPortfolios(w http.ResponseWriter, r *http.Request) {
	username := strings.TrimSpace(r.PathValue("username"))
	if username == "" || len(username) > 64 {
		writeError(w, http.StatusNotFound, "not_found", "account not found")
		return
	}
	owner, err := h.repository.PublicAccount(r.Context(), username)
	if errors.Is(err, ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", "account not found")
		return
	}
	if err != nil {
		writeRepositoryError(w, err)
		return
	}
	viewer := h.optionalViewer(r)
	if owner.Visibility == "private" && viewer.ID != owner.ID {
		writeError(w, http.StatusNotFound, "not_found", "account not found")
		return
	}
	if owner.Visibility == "members" && viewer.ID == uuid.Nil {
		writeError(w, http.StatusUnauthorized, "unauthorized", "sign in to view this profile")
		return
	}
	portfolios := make([]Portfolio, 0)
	if owner.ShowPortfolio {
		portfolios, err = h.repository.ListUserPublic(r.Context(), viewer.ID, owner.ID)
		if err != nil {
			writeRepositoryError(w, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": portfolios})
}

func (h *Handler) like(w http.ResponseWriter, r *http.Request) {
	h.setLike(w, r, true)
}

func (h *Handler) unlike(w http.ResponseWriter, r *http.Request) {
	h.setLike(w, r, false)
}

func (h *Handler) setLike(w http.ResponseWriter, r *http.Request, liked bool) {
	session, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	portfolioID, ok := pathID(w, r, "portfolioID")
	if !ok {
		return
	}
	account := session.Session.Account
	access, ok := h.requireVisible(w, r, account, portfolioID)
	if !ok {
		return
	}
	if access.OwnerAccountID == account.ID {
		writeError(w, http.StatusConflict, "own_portfolio", "you cannot like your own portfolio")
		return
	}
	inserted, err := h.repository.SetLike(r.Context(), account.ID, portfolioID, liked)
	if err != nil {
		writeRepositoryError(w, err)
		return
	}
	if inserted {
		h.notifyLike(r, account, access)
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) save(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	portfolioID, ok := pathID(w, r, "portfolioID")
	if !ok {
		return
	}
	account := session.Session.Account
	if _, ok := h.requireVisible(w, r, account, portfolioID); !ok {
		return
	}
	if err := h.repository.SetSaved(r.Context(), account.ID, portfolioID, true); err != nil {
		writeRepositoryError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) unsave(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	portfolioID, ok := pathID(w, r, "portfolioID")
	if !ok {
		return
	}
	if err := h.repository.SetSaved(r.Context(), session.Session.Account.ID, portfolioID, false); err != nil {
		writeRepositoryError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) listSaved(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	account := session.Session.Account
	admin, err := h.adminRead(r, account)
	if err != nil {
		writeReadAuthorizationError(w, err)
		return
	}
	var eligible bool
	if !admin {
		eligible, err = h.exchangeEligible(r.Context(), account, 0)
		if err != nil {
			writeRepositoryError(w, err)
			return
		}
	}
	portfolios, err := h.repository.ListSaved(r.Context(), account.ID, eligible, admin)
	if err != nil {
		writeRepositoryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": portfolios})
}

func (h *Handler) download(w http.ResponseWriter, r *http.Request) {
	h.serveItem(w, r, false)
}

func (h *Handler) preview(w http.ResponseWriter, r *http.Request) {
	h.serveItem(w, r, true)
}

func (h *Handler) serveItem(w http.ResponseWriter, r *http.Request, preview bool) {
	itemID, err := uuid.Parse(r.PathValue("itemID"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_item_id", "item id is invalid")
		return
	}
	file, err := h.repository.GetItemFile(r.Context(), itemID)
	if err != nil {
		writeRepositoryError(w, err)
		return
	}
	viewer := h.optionalViewer(r)
	allowed, err := h.canRead(r, viewer, file.Access)
	if err != nil {
		writeReadAuthorizationError(w, err)
		return
	}
	if !allowed {
		writeError(w, http.StatusNotFound, "not_found", "portfolio not found")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	if preview {
		reader, ok := h.blobStore.(storage.BlobReader)
		if !ok {
			writeError(w, http.StatusServiceUnavailable, "storage_unavailable", "file storage is unavailable")
			return
		}
		object, err := reader.Get(r.Context(), file.StorageKey)
		if err != nil {
			writeError(w, http.StatusBadGateway, "storage_unavailable", "file storage is unavailable")
			return
		}
		defer object.Close()
		if object.Size < 1 || object.Size > MaxFileBytes {
			writeError(w, http.StatusBadGateway, "storage_unavailable", "file size is invalid")
			return
		}
		w.Header().Set("Content-Type", PDFContentType)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Length", strconv.FormatInt(object.Size, 10))
		w.Header().Set("Content-Disposition", `inline; filename="portfolio.pdf"`)
		if r.Method != http.MethodHead {
			_, _ = io.CopyN(w, object, object.Size)
		}
		return
	}
	url, err := h.blobStore.PresignGet(r.Context(), file.StorageKey, downloadURLLifetime)
	if err != nil {
		writeError(w, http.StatusBadGateway, "storage_unavailable", "file storage is unavailable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"url": url.String(), "expires_in": int(downloadURLLifetime / time.Second)})
}

func (h *Handler) listAdmin(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireAdmin(w, r)
	if !ok {
		return
	}
	values := r.URL.Query()
	query, err := ParseAdminQuery(values.Get("status"), values.Get("limit"), values.Get("offset"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_query", "portfolio query is invalid")
		return
	}
	portfolios, err := h.repository.ListAdmin(r.Context(), session.Session.Account.ID, query)
	if err != nil {
		writeRepositoryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"data": portfolios,
		"meta": map[string]any{"status": query.Status, "limit": query.Limit, "offset": query.Offset, "count": len(portfolios)},
	})
}

func (h *Handler) review(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireAdminMutation(w, r)
	if !ok {
		return
	}
	portfolioID, ok := pathID(w, r, "portfolioID")
	if !ok {
		return
	}
	var input ReviewInput
	if err := decodeJSON(http.MaxBytesReader(w, r.Body, 64<<10), &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "review data is invalid")
		return
	}
	input, err := NormalizeReview(input)
	if err != nil {
		writeError(w, http.StatusUnprocessableEntity, "validation_failed", "a rejection reason of at most 2000 characters is required")
		return
	}
	portfolio, err := h.repository.Review(r.Context(), session.Session.Account.ID, portfolioID, input.Approved, input.Reason)
	if err != nil {
		writeRepositoryError(w, err)
		return
	}
	h.notifyReview(r, portfolioID, input)
	writeJSON(w, http.StatusOK, map[string]any{"data": portfolio})
}

// requireVisible loads a portfolio and answers 404 unless the account may
// see it.
func (h *Handler) requireVisible(w http.ResponseWriter, r *http.Request, account auth.Account, portfolioID uuid.UUID) (Access, bool) {
	access, err := h.repository.GetAccess(r.Context(), portfolioID)
	if err != nil {
		writeRepositoryError(w, err)
		return Access{}, false
	}
	allowed, err := h.canRead(r, account, access)
	if err != nil {
		writeReadAuthorizationError(w, err)
		return Access{}, false
	}
	if !allowed {
		writeError(w, http.StatusNotFound, "not_found", "portfolio not found")
		return Access{}, false
	}
	return access, true
}

// adminRead grants staff access to portfolio reads across member visibility rules.
func (h *Handler) adminRead(r *http.Request, account auth.Account) (bool, error) {
	if account.ID == uuid.Nil {
		return false, nil
	}
	admin, err := h.repository.IsAdmin(r.Context(), account.ID)
	if err != nil || !admin {
		return false, err
	}
	if err := h.authService.RequireAdminMFA(r.Context(), account.ID, r.Header.Get("X-MFA-Code")); err != nil {
		return false, err
	}
	return true, nil
}

func (h *Handler) canRead(r *http.Request, account auth.Account, access Access) (bool, error) {
	if CanView(access, account.ID, false) {
		return true, nil
	}
	if account.ID == uuid.Nil {
		return false, nil
	}
	admin, err := h.adminRead(r, account)
	if err != nil || admin {
		return admin, err
	}
	if access.Visibility != VisibilityExchange {
		return false, nil
	}
	eligible, err := h.exchangeEligible(r.Context(), account, access.AcademicYear)
	return CanView(access, account.ID, eligible), err
}

func writeReadAuthorizationError(w http.ResponseWriter, err error) {
	if errors.Is(err, auth.ErrAdminMFARequired) || errors.Is(err, auth.ErrAdminMFAInvalid) {
		writeError(w, http.StatusPreconditionRequired, "admin_mfa_required", "administrator MFA verification is required")
		return
	}
	writeRepositoryError(w, err)
}

func (h *Handler) exchangeEligible(ctx context.Context, account auth.Account, year int) (bool, error) {
	if account.ID == uuid.Nil || !isVerifiedIdentity(account.IdentityStatus) {
		return false, nil
	}
	return h.repository.HasApprovedShare(ctx, account.ID, year)
}

// optionalViewer returns the signed-in account, or a zero account when the
// request is anonymous.
func (h *Handler) optionalViewer(r *http.Request) auth.Account {
	session, err := h.authService.Authenticate(r.Context(), r)
	if err != nil {
		return auth.Account{}
	}
	return session.Session.Account
}

func (h *Handler) requireSession(w http.ResponseWriter, r *http.Request) (auth.RequestSession, bool) {
	session, err := h.authService.Authenticate(r.Context(), r)
	if err != nil {
		if errors.Is(err, auth.ErrAdminMFARequired) || errors.Is(err, auth.ErrAdminMFAInvalid) {
			writeError(w, http.StatusPreconditionRequired, "admin_mfa_required", "administrator MFA verification is required")
			return auth.RequestSession{}, false
		}
		writeError(w, http.StatusUnauthorized, "unauthorized", "authentication is required")
		return auth.RequestSession{}, false
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		if err := h.authService.AuthorizeMutation(r, session); err != nil {
			writeError(w, http.StatusForbidden, "csrf_required", "request verification failed")
			return auth.RequestSession{}, false
		}
	}
	return session, true
}

func (h *Handler) requireAdmin(w http.ResponseWriter, r *http.Request) (auth.RequestSession, bool) {
	session, err := h.authService.Authenticate(r.Context(), r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized", "authentication is required")
		return auth.RequestSession{}, false
	}
	isAdmin, err := h.repository.IsAdmin(r.Context(), session.Session.Account.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return auth.RequestSession{}, false
	}
	if !isAdmin {
		writeError(w, http.StatusForbidden, "admin_required", "administrator permission is required")
		return auth.RequestSession{}, false
	}
	if err := h.authService.RequireAdminMFA(r.Context(), session.Session.Account.ID, r.Header.Get("X-MFA-Code")); err != nil {
		writeError(w, http.StatusPreconditionRequired, "admin_mfa_required", "administrator MFA verification is required")
		return auth.RequestSession{}, false
	}
	return session, true
}

func (h *Handler) requireAdminMutation(w http.ResponseWriter, r *http.Request) (auth.RequestSession, bool) {
	session, ok := h.requireAdmin(w, r)
	if !ok {
		return auth.RequestSession{}, false
	}
	if err := h.authService.AuthorizeMutation(r, session); err != nil {
		writeError(w, http.StatusForbidden, "csrf_required", "request verification failed")
		return auth.RequestSession{}, false
	}
	return session, true
}

func pathID(w http.ResponseWriter, r *http.Request, name string) (uuid.UUID, bool) {
	id, err := uuid.Parse(r.PathValue(name))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_portfolio_id", "portfolio id is invalid")
		return uuid.Nil, false
	}
	return id, true
}

func writeRepositoryError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", "portfolio not found")
	case errors.Is(err, ErrInvalidState):
		writeError(w, http.StatusConflict, "invalid_state", "portfolio state transition is invalid")
	case errors.Is(err, ErrValidation):
		writeError(w, http.StatusUnprocessableEntity, "validation_failed", "portfolio data is invalid")
	case errors.Is(err, ErrOwnPortfolio):
		writeError(w, http.StatusConflict, "own_portfolio", "you cannot like your own portfolio")
	case errors.Is(err, ErrInvalidQuery):
		writeError(w, http.StatusBadRequest, "invalid_query", "portfolio query is invalid")
	case errors.Is(err, ErrNotAdmin):
		writeError(w, http.StatusForbidden, "admin_required", "administrator permission is required")
	default:
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
	}
}

func decodeJSON(source io.Reader, destination any) error {
	decoder := json.NewDecoder(source)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(destination); err != nil {
		return err
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return errors.New("multiple JSON values")
	}
	return nil
}

type errorBody struct {
	Error errorDetail `json:"error"`
}

type errorDetail struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, errorBody{Error: errorDetail{Code: code, Message: message}})
}
