package content

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"sta-backend/internal/auth"
	"sta-backend/internal/pagination"
	"sta-backend/internal/security"
	"sta-backend/internal/storage"
)

type Handler struct {
	authService        *auth.Service
	repository         Repository
	threadLimiter      *security.FixedWindowLimiter
	postLimiter        *security.FixedWindowLimiter
	mentionLimiter     *security.FixedWindowLimiter
	experienceLimiter  *security.FixedWindowLimiter
	revisionLimiter    *security.FixedWindowLimiter
	reactionLimiter    *security.FixedWindowLimiter
	thumbnailLimiter   *security.FixedWindowLimiter
	viewLimiter        *security.FixedWindowLimiter
	distributedLimiter security.DistributedLimiter
	blobStore          storage.BlobStore
	scanner            storage.Scanner
	notifier           Notifier
	views              ViewRecorder
}

func NewHandler(authService *auth.Service, repository Repository) (*Handler, error) {
	if authService == nil || repository == nil {
		return nil, errors.New("content handler dependencies are missing")
	}
	return &Handler{
		authService: authService,
		repository:  repository,
		// These endpoints previously had no rate limiting at all (a real
		// gap, independent of storage backend); thresholds are new and
		// generous — reactions in particular are cheap/frequent by nature.
		threadLimiter:     security.NewFixedWindowLimiter(10, time.Minute, 10000),
		postLimiter:       security.NewFixedWindowLimiter(20, time.Minute, 10000),
		mentionLimiter:    security.NewFixedWindowLimiter(60, time.Minute, 10000),
		experienceLimiter: security.NewFixedWindowLimiter(10, time.Minute, 10000),
		revisionLimiter:   security.NewFixedWindowLimiter(10, time.Minute, 10000),
		reactionLimiter:   security.NewFixedWindowLimiter(60, time.Minute, 10000),
		thumbnailLimiter:  security.NewFixedWindowLimiter(10, time.Minute, 10000),
		viewLimiter:       security.NewFixedWindowLimiter(viewsPerMinute, time.Minute, 10000),
	}, nil
}

// ConfigureThumbnailStorage wires the object store (and optional malware
// scanner) used for article thumbnails. Without a store the upload route
// answers 503 and uploaded thumbnails cannot be served.
func (h *Handler) ConfigureThumbnailStorage(blobStore storage.BlobStore, scanner storage.Scanner) {
	h.blobStore = blobStore
	h.scanner = scanner
}

// ConfigureDistributedLimiter wires a cross-replica rate-limit backend on top
// of the local fast-path limiters, mirroring the pattern already used by
// auth/chat/support/verification.
func (h *Handler) ConfigureDistributedLimiter(limiter security.DistributedLimiter) {
	h.distributedLimiter = limiter
}

func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/forum/spaces", h.listSpaces)
	mux.HandleFunc("GET /api/v1/forum/mention-suggestions", h.mentionSuggestions)
	mux.HandleFunc("POST /api/v1/forum/spaces/{spaceID}/join", h.joinSpace)
	mux.HandleFunc("POST /api/v1/forum/spaces/{spaceID}/leave", h.leaveSpace)
	mux.HandleFunc("GET /api/v1/forum/spaces/{spaceID}/threads", h.listThreads)
	mux.HandleFunc("POST /api/v1/forum/spaces/{spaceID}/threads", h.createThread)
	mux.HandleFunc("GET /api/v1/forum/threads/{threadID}/posts", h.listPosts)
	mux.HandleFunc("POST /api/v1/forum/threads/{threadID}/posts", h.createPost)
	mux.HandleFunc("PATCH /api/v1/forum/posts/{postID}", h.updateOwnPost)
	mux.HandleFunc("DELETE /api/v1/forum/posts/{postID}", h.withdrawOwnPost)
	mux.HandleFunc("GET /api/v1/experiences", h.listExperiences)
	mux.HandleFunc("GET /api/v1/experiences/{experienceID}", h.getExperience)
	mux.HandleFunc("POST /api/v1/experiences", h.createExperience)
	mux.HandleFunc("POST /api/v1/experiences/thumbnails", h.uploadThumbnail)
	mux.HandleFunc("GET /api/v1/experience-thumbnails/{thumbnailID}", h.getThumbnail)
	mux.HandleFunc("POST /api/v1/experiences/{experienceID}/revisions", h.createRevision)
	mux.HandleFunc("POST /api/v1/experiences/{experienceID}/views", h.recordExperienceView)
	mux.HandleFunc("POST /api/v1/experience-revisions/{revisionID}/submit", h.submitRevision)
	mux.HandleFunc("POST /api/v1/experiences/{experienceID}/unpublish", h.unpublishExperience)
	mux.HandleFunc("GET /api/v1/admin/experience-revisions", h.adminListExperienceRevisions)
	mux.HandleFunc("GET /api/v1/admin/experience-revisions/{revisionID}", h.adminGetExperienceRevision)
	mux.HandleFunc("POST /api/v1/admin/experience-revisions/{revisionID}/review", h.reviewExperience)
	mux.HandleFunc("PUT /api/v1/forum/posts/{postID}/reactions/{emoji}", h.addPostReaction)
	mux.HandleFunc("DELETE /api/v1/forum/posts/{postID}/reactions/{emoji}", h.removePostReaction)
	mux.HandleFunc("PUT /api/v1/experiences/{experienceID}/reactions/{emoji}", h.addExperienceReaction)
	mux.HandleFunc("DELETE /api/v1/experiences/{experienceID}/reactions/{emoji}", h.removeExperienceReaction)
	mux.HandleFunc("GET /api/v1/admin/forum/threads", h.adminListThreads)
	mux.HandleFunc("GET /api/v1/admin/forum/threads/{threadID}/posts", h.adminListPosts)
	mux.HandleFunc("POST /api/v1/admin/forum/threads/{threadID}/lock", h.lockThread)
	mux.HandleFunc("POST /api/v1/admin/forum/threads/{threadID}/unlock", h.unlockThread)
	mux.HandleFunc("POST /api/v1/admin/forum/threads/{threadID}/archive", h.archiveThread)
	mux.HandleFunc("DELETE /api/v1/admin/forum/threads/{threadID}", h.deleteThread)
	mux.HandleFunc("POST /api/v1/admin/forum/posts/{postID}/archive", h.archivePost)
	mux.HandleFunc("DELETE /api/v1/admin/forum/posts/{postID}", h.deletePost)
}

func (h *Handler) listSpaces(w http.ResponseWriter, r *http.Request) {
	accountID := h.optionalAccountID(r)
	spaces, err := h.repository.ListSpaces(r.Context(), accountID)
	if err != nil {
		writeContentError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	writeContentJSON(w, http.StatusOK, map[string]any{"data": spaces})
}

func (h *Handler) joinSpace(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireMutation(w, r)
	if !ok {
		return
	}
	spaceID, err := uuid.Parse(r.PathValue("spaceID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_space_id", "space id is invalid")
		return
	}
	if err := h.repository.JoinSpace(r.Context(), session.Session.Account.ID, spaceID); err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) leaveSpace(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireMutation(w, r)
	if !ok {
		return
	}
	spaceID, err := uuid.Parse(r.PathValue("spaceID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_space_id", "space id is invalid")
		return
	}
	if err := h.repository.LeaveSpace(r.Context(), session.Session.Account.ID, spaceID); err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) listThreads(w http.ResponseWriter, r *http.Request) {
	spaceID, err := uuid.Parse(r.PathValue("spaceID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_space_id", "space id is invalid")
		return
	}
	limit, cursor, ok := contentPageQuery(w, r)
	if !ok {
		return
	}
	threads, nextCursor, err := h.repository.ListThreads(r.Context(), h.optionalAccountID(r), spaceID, limit, cursor)
	if err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	writeContentJSON(w, http.StatusOK, map[string]any{"data": threads, "next_cursor": nextCursor})
}

func (h *Handler) listPosts(w http.ResponseWriter, r *http.Request) {
	threadID, err := uuid.Parse(r.PathValue("threadID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_thread_id", "thread id is invalid")
		return
	}
	limit, cursor, ok := contentPageQuery(w, r)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	posts, nextCursor, err := h.repository.ListPosts(r.Context(), h.optionalAccountID(r), threadID, limit, cursor)
	if err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	writeContentJSON(w, http.StatusOK, map[string]any{"data": posts, "next_cursor": nextCursor})
}

func (h *Handler) createThread(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireVerifiedIdentity(w, r)
	if !ok {
		return
	}
	if !h.checkRateLimit(w, r, h.threadLimiter, "content-thread", session.Session.Account.ID.String(), 10, time.Minute) {
		return
	}
	spaceID, err := uuid.Parse(r.PathValue("spaceID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_space_id", "space id is invalid")
		return
	}
	var input struct {
		Title string `json:"title"`
		Body  string `json:"body"`
	}
	if err := decodeContentJSON(r, &input); err != nil || strings.TrimSpace(input.Title) == "" || strings.TrimSpace(input.Body) == "" || len(input.Title) > 300 || len(input.Body) > 100000 {
		writeContentError(w, http.StatusBadRequest, "invalid_thread", "thread data is invalid")
		return
	}
	thread, post, err := h.repository.CreateThread(r.Context(), session.Session.Account.ID, spaceID, strings.TrimSpace(input.Title), strings.TrimSpace(input.Body))
	if err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	h.notifyForumPost(r, session.Session.Account, thread.ID, post.ID, thread.Title+"\n"+post.Body, post.Body, false)
	writeContentJSON(w, http.StatusCreated, map[string]any{"thread": thread, "first_post": post})
}

func (h *Handler) createPost(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireVerifiedIdentity(w, r)
	if !ok {
		return
	}
	if !h.checkRateLimit(w, r, h.postLimiter, "content-post", session.Session.Account.ID.String(), 20, time.Minute) {
		return
	}
	threadID, err := uuid.Parse(r.PathValue("threadID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_thread_id", "thread id is invalid")
		return
	}
	var input struct {
		Body               string     `json:"body"`
		QuotedExperienceID *uuid.UUID `json:"quoted_experience_id"`
		ReplyToPostID      *uuid.UUID `json:"reply_to_post_id"`
	}
	if err := decodeContentJSON(r, &input); err != nil || strings.TrimSpace(input.Body) == "" || len(input.Body) > 100000 {
		writeContentError(w, http.StatusBadRequest, "invalid_post", "post data is invalid")
		return
	}
	post, err := h.repository.CreatePost(r.Context(), session.Session.Account.ID, threadID, strings.TrimSpace(input.Body), input.QuotedExperienceID, input.ReplyToPostID)
	if err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	h.notifyForumPost(r, session.Session.Account, threadID, post.ID, post.Body, post.Body, true)
	writeContentJSON(w, http.StatusCreated, map[string]any{"data": post})
}

func (h *Handler) updateOwnPost(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireVerifiedIdentity(w, r)
	if !ok {
		return
	}
	if !h.checkRateLimit(w, r, h.postLimiter, "content-post", session.Session.Account.ID.String(), 20, time.Minute) {
		return
	}
	postID, err := uuid.Parse(r.PathValue("postID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_post_id", "post id is invalid")
		return
	}
	var input struct {
		Body string `json:"body"`
	}
	if err := decodeContentJSON(r, &input); err != nil || strings.TrimSpace(input.Body) == "" || len(input.Body) > 100000 {
		writeContentError(w, http.StatusBadRequest, "invalid_post", "post data is invalid")
		return
	}
	if err := h.repository.UpdateOwnPost(r.Context(), session.Session.Account.ID, postID, strings.TrimSpace(input.Body)); err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) withdrawOwnPost(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireMutation(w, r)
	if !ok {
		return
	}
	postID, err := uuid.Parse(r.PathValue("postID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_post_id", "post id is invalid")
		return
	}
	if err := h.repository.WithdrawOwnPost(r.Context(), session.Session.Account.ID, postID); err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) listExperiences(w http.ResponseWriter, r *http.Request) {
	limit, cursor, ok := contentPageQuery(w, r)
	if !ok {
		return
	}
	experiences, nextCursor, err := h.repository.ListPublishedExperiences(r.Context(), limit, cursor)
	if err != nil {
		writeContentError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	writeContentJSON(w, http.StatusOK, map[string]any{"data": experiences, "next_cursor": nextCursor})
}

func (h *Handler) getExperience(w http.ResponseWriter, r *http.Request) {
	experienceID, err := uuid.Parse(r.PathValue("experienceID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_experience_id", "experience id is invalid")
		return
	}
	var accountID *uuid.UUID
	if session, authErr := h.authService.Authenticate(r.Context(), r); authErr == nil {
		id := session.Session.Account.ID
		accountID = &id
	}
	experience, err := h.repository.GetExperience(r.Context(), accountID, experienceID)
	if errors.Is(err, ErrNotFound) {
		writeContentError(w, http.StatusNotFound, "not_found", "experience not found")
		return
	}
	if err != nil {
		writeContentError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	writeContentJSON(w, http.StatusOK, map[string]any{"data": experience})
}

func (h *Handler) createExperience(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireMutation(w, r)
	if !ok {
		return
	}
	if !h.checkRateLimit(w, r, h.experienceLimiter, "content-experience", session.Session.Account.ID.String(), 10, time.Minute) {
		return
	}
	var input CreateExperienceInput
	if err := decodeContentJSON(r, &input); err != nil || ValidateText(input.Title, input.Body) != nil || normalizeExperienceTags(&input.Tags) != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_experience", "experience data is invalid")
		return
	}
	if !writeExtrasError(w, normalizeExperienceExtras(&input.Summary, &input.Thumbnail), "invalid_experience", "experience data is invalid") {
		return
	}
	experience, err := h.repository.CreateExperience(r.Context(), session.Session.Account.ID, input)
	if err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	writeContentJSON(w, http.StatusCreated, map[string]any{"data": experience})
}

func (h *Handler) createRevision(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireMutation(w, r)
	if !ok {
		return
	}
	if !h.checkRateLimit(w, r, h.revisionLimiter, "content-revision", session.Session.Account.ID.String(), 10, time.Minute) {
		return
	}
	experienceID, err := uuid.Parse(r.PathValue("experienceID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_experience_id", "experience id is invalid")
		return
	}
	var input CreateRevisionInput
	if err := decodeContentJSON(r, &input); err != nil || ValidateText(input.Title, input.Body) != nil || normalizeExperienceTags(&input.Tags) != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_revision", "revision data is invalid")
		return
	}
	if !writeExtrasError(w, normalizeExperienceExtras(&input.Summary, &input.Thumbnail), "invalid_revision", "revision data is invalid") {
		return
	}
	experience, err := h.repository.CreateRevision(r.Context(), session.Session.Account.ID, experienceID, input)
	if err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	writeContentJSON(w, http.StatusCreated, map[string]any{"data": experience})
}

// writeExtrasError reports a summary/thumbnail validation failure; it returns
// true when err is nil and the request may continue.
func writeExtrasError(w http.ResponseWriter, err error, code, message string) bool {
	switch {
	case err == nil:
		return true
	case errors.Is(err, ErrInvalidThumbnail):
		writeContentError(w, http.StatusBadRequest, "invalid_thumbnail", "thumbnail is invalid")
	default:
		writeContentError(w, http.StatusBadRequest, code, message)
	}
	return false
}

var thumbnailContentTypes = map[string]bool{"image/png": true, "image/jpeg": true, "image/webp": true}

func (h *Handler) uploadThumbnail(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireMutation(w, r)
	if !ok {
		return
	}
	if h.blobStore == nil {
		writeContentError(w, http.StatusServiceUnavailable, "storage_unavailable", "file storage is unavailable")
		return
	}
	accountID := session.Session.Account.ID
	if !h.checkRateLimit(w, r, h.thumbnailLimiter, "content-thumbnail", accountID.String(), 10, time.Minute) {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, MaxThumbnailBytes+1<<20)
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_multipart", "multipart request is invalid")
		return
	}
	defer func() { _ = r.MultipartForm.RemoveAll() }()
	file, header, err := r.FormFile("file")
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "file_required", "file is required")
		return
	}
	defer file.Close()
	staged, err := storage.StageUploadWithLimit(header.Filename, header.Header.Get("Content-Type"), file, MaxThumbnailBytes)
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_file", "file must be a PNG, JPEG or WebP image up to 5 MiB")
		return
	}
	defer staged.Close()
	if !thumbnailContentTypes[staged.ContentType] {
		writeContentError(w, http.StatusBadRequest, "invalid_file", "file must be a PNG, JPEG or WebP image up to 5 MiB")
		return
	}
	if err := storage.ScanStagedUpload(r.Context(), h.scanner, staged); err != nil {
		if errors.Is(err, storage.ErrMalwareDetected) {
			writeContentError(w, http.StatusUnprocessableEntity, "malware_detected", "uploaded file was rejected")
		} else {
			writeContentError(w, http.StatusServiceUnavailable, "scan_unavailable", "file scanning is temporarily unavailable")
		}
		return
	}
	storageKey := "experience-thumbnails/" + accountID.String() + "/" + uuid.NewString()
	stagedFile, err := os.Open(staged.Path)
	if err != nil {
		writeContentError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	err = h.blobStore.Put(r.Context(), storageKey, stagedFile, staged.Size, staged.ContentType)
	_ = stagedFile.Close()
	if err != nil {
		_ = h.blobStore.Remove(r.Context(), storageKey)
		writeContentError(w, http.StatusBadGateway, "storage_unavailable", "file storage is unavailable")
		return
	}
	thumbnailID, err := h.repository.CreateExperienceThumbnail(r.Context(), accountID, storageKey, staged.ContentType, staged.Size, staged.SHA256Hex)
	if err != nil {
		_ = h.blobStore.Remove(r.Context(), storageKey)
		h.writeRepositoryError(w, err)
		return
	}
	writeContentJSON(w, http.StatusCreated, map[string]any{"data": map[string]string{"url": ThumbnailURL(thumbnailID)}})
}

// getThumbnail redirects to a short-lived signed URL for an uploaded
// thumbnail the caller may see; see ExperienceThumbnailKey for the rule.
func (h *Handler) getThumbnail(w http.ResponseWriter, r *http.Request) {
	thumbnailID, err := uuid.Parse(r.PathValue("thumbnailID"))
	if err != nil {
		writeContentError(w, http.StatusNotFound, "not_found", "thumbnail not found")
		return
	}
	if h.blobStore == nil {
		writeContentError(w, http.StatusServiceUnavailable, "storage_unavailable", "file storage is unavailable")
		return
	}
	storageKey, err := h.repository.ExperienceThumbnailKey(r.Context(), h.optionalAccountID(r), thumbnailID)
	if errors.Is(err, ErrNotFound) {
		writeContentError(w, http.StatusNotFound, "not_found", "thumbnail not found")
		return
	}
	if err != nil {
		writeContentError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	signed, err := h.blobStore.PresignGet(r.Context(), storageKey, 5*time.Minute)
	if err != nil {
		writeContentError(w, http.StatusBadGateway, "storage_unavailable", "file storage is unavailable")
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=240")
	http.Redirect(w, r, signed.String(), http.StatusFound)
}

func (h *Handler) submitRevision(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireMutation(w, r)
	if !ok {
		return
	}
	if !h.checkRateLimit(w, r, h.revisionLimiter, "content-revision", session.Session.Account.ID.String(), 10, time.Minute) {
		return
	}
	revisionID, err := uuid.Parse(r.PathValue("revisionID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_revision_id", "revision id is invalid")
		return
	}
	experience, err := h.repository.SubmitRevision(r.Context(), session.Session.Account.ID, revisionID)
	if err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	writeContentJSON(w, http.StatusOK, map[string]any{"data": experience})
}

func (h *Handler) unpublishExperience(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireMutation(w, r)
	if !ok {
		return
	}
	experienceID, err := uuid.Parse(r.PathValue("experienceID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_experience_id", "experience id is invalid")
		return
	}
	if err := h.repository.UnpublishExperience(r.Context(), session.Session.Account.ID, experienceID); err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) reviewExperience(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireAdminMutation(w, r)
	if !ok {
		return
	}
	revisionID, err := uuid.Parse(r.PathValue("revisionID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_revision_id", "revision id is invalid")
		return
	}
	var input ReviewInput
	if err := decodeContentJSON(r, &input); err != nil || (!input.Approved && strings.TrimSpace(input.Reason) == "") || len(input.Reason) > 2000 {
		writeContentError(w, http.StatusBadRequest, "invalid_review", "review data is invalid")
		return
	}
	experience, err := h.repository.ReviewExperience(r.Context(), session.Session.Account.ID, revisionID, input)
	if err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	h.notifyExperienceReview(r, experience, revisionID, input)
	writeContentJSON(w, http.StatusOK, map[string]any{"data": experience})
}

func (h *Handler) adminListExperienceRevisions(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	limit, cursor, ok := contentPageQuery(w, r)
	if !ok {
		return
	}
	status := r.URL.Query().Get("review_status")
	switch status {
	case "", "draft", "pending_review", "approved", "rejected":
	default:
		writeContentError(w, http.StatusBadRequest, "invalid_query", "review_status is invalid")
		return
	}
	revisions, nextCursor, err := h.repository.AdminListExperienceRevisions(r.Context(), status, limit, cursor)
	if err != nil {
		writeContentError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	writeContentJSON(w, http.StatusOK, map[string]any{"data": revisions, "next_cursor": nextCursor})
}

func (h *Handler) adminGetExperienceRevision(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	revisionID, err := uuid.Parse(r.PathValue("revisionID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_revision_id", "revision id is invalid")
		return
	}
	revision, err := h.repository.AdminGetExperienceRevision(r.Context(), revisionID)
	if err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	writeContentJSON(w, http.StatusOK, map[string]any{"data": revision})
}

func (h *Handler) adminListThreads(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	limit, cursor, ok := contentPageQuery(w, r)
	if !ok {
		return
	}
	threads, nextCursor, err := h.repository.AdminListThreads(r.Context(), limit, cursor)
	if err != nil {
		writeContentError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	writeContentJSON(w, http.StatusOK, map[string]any{"data": threads, "next_cursor": nextCursor})
}

func (h *Handler) adminListPosts(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	threadID, err := uuid.Parse(r.PathValue("threadID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_thread_id", "thread id is invalid")
		return
	}
	posts, err := h.repository.AdminListPosts(r.Context(), threadID)
	if err != nil {
		writeContentError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	writeContentJSON(w, http.StatusOK, map[string]any{"data": posts})
}

func (h *Handler) lockThread(w http.ResponseWriter, r *http.Request) {
	h.setThreadStatus(w, r, ThreadStatusLocked)
}

func (h *Handler) unlockThread(w http.ResponseWriter, r *http.Request) {
	h.setThreadStatus(w, r, ThreadStatusPublished)
}

func (h *Handler) deleteThread(w http.ResponseWriter, r *http.Request) {
	h.setThreadStatus(w, r, ThreadStatusRemoved)
}

// archiveThread marks a thread as kept-for-evidence rather than ordinary
// moderation; deliberately one-way (no "unarchive" endpoint) so a
// preserved-as-evidence flag can't be casually toggled back off.
func (h *Handler) archiveThread(w http.ResponseWriter, r *http.Request) {
	h.setThreadStatus(w, r, ThreadStatusArchived)
}

func (h *Handler) setThreadStatus(w http.ResponseWriter, r *http.Request, status string) {
	if _, ok := h.requireAdminMutation(w, r); !ok {
		return
	}
	threadID, err := uuid.Parse(r.PathValue("threadID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_thread_id", "thread id is invalid")
		return
	}
	if err := h.repository.SetThreadStatus(r.Context(), threadID, status); err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) deletePost(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdminMutation(w, r); !ok {
		return
	}
	postID, err := uuid.Parse(r.PathValue("postID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_post_id", "post id is invalid")
		return
	}
	if err := h.repository.SetPostStatus(r.Context(), postID, PostStatusRemoved); err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// archivePost mirrors archiveThread for a single post/reply.
func (h *Handler) archivePost(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdminMutation(w, r); !ok {
		return
	}
	postID, err := uuid.Parse(r.PathValue("postID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_post_id", "post id is invalid")
		return
	}
	if err := h.repository.SetPostStatus(r.Context(), postID, PostStatusArchived); err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) requireAuth(w http.ResponseWriter, r *http.Request) (auth.RequestSession, bool) {
	session, err := h.authService.Authenticate(r.Context(), r)
	if err != nil {
		if errors.Is(err, auth.ErrAdminMFARequired) || errors.Is(err, auth.ErrAdminMFAInvalid) {
			writeContentError(w, http.StatusPreconditionRequired, "admin_mfa_required", "administrator MFA verification is required")
			return auth.RequestSession{}, false
		}
		writeContentError(w, http.StatusUnauthorized, "unauthorized", "authentication is required")
		return auth.RequestSession{}, false
	}
	return session, true
}

func (h *Handler) optionalAccountID(r *http.Request) *uuid.UUID {
	session, err := h.authService.Authenticate(r.Context(), r)
	if err != nil {
		return nil
	}
	id := session.Session.Account.ID
	return &id
}

func (h *Handler) requireMutation(w http.ResponseWriter, r *http.Request) (auth.RequestSession, bool) {
	session, ok := h.requireAuth(w, r)
	if !ok {
		return auth.RequestSession{}, false
	}
	if err := h.authService.AuthorizeMutation(r, session); err != nil {
		writeContentError(w, http.StatusForbidden, "csrf_required", "request verification failed")
		return auth.RequestSession{}, false
	}
	return session, true
}

// requireVerifiedIdentity gates thread/post creation on a real, verified
// identity (school or senior email, not the 'temporary' default new accounts
// start in) — so a forum post always traces back to someone reachable, which
// matters both for garden-variety moderation and for the rarer case the
// platform needs to respond to a legal request about who posted something.
func (h *Handler) requireVerifiedIdentity(w http.ResponseWriter, r *http.Request) (auth.RequestSession, bool) {
	session, ok := h.requireMutation(w, r)
	if !ok {
		return auth.RequestSession{}, false
	}
	if session.Session.Account.IdentityStatus == "temporary" {
		// Admins are already individually accountable through the admin role
		// itself, so the identity-verification gate would otherwise block
		// them from ever posting (e.g. an announcement) without a reason
		// that matters here.
		isAdmin, err := h.repository.IsAdmin(r.Context(), session.Session.Account.ID)
		if err != nil {
			writeContentError(w, http.StatusInternalServerError, "internal_error", "internal server error")
			return auth.RequestSession{}, false
		}
		if !isAdmin {
			writeContentError(w, http.StatusForbidden, "identity_verification_required", "a verified school or senior identity is required to post")
			return auth.RequestSession{}, false
		}
	}
	return session, true
}

// checkRateLimit applies a local-then-distributed rate check and writes the
// appropriate error response on rejection. Callers should `return` when it
// reports false.
func (h *Handler) checkRateLimit(w http.ResponseWriter, r *http.Request, limiter *security.FixedWindowLimiter, namespace, key string, limit int, window time.Duration) bool {
	now := time.Now()
	rl := limiter.Take(key, now)
	security.WriteRateLimitHeaders(w, rl, now)
	allowed, err := security.CheckDistributed(r.Context(), h.distributedLimiter, rl.Allowed, namespace, key, limit, window, now)
	if err != nil {
		writeContentError(w, http.StatusServiceUnavailable, "rate_limit_unavailable", "rate limiting is temporarily unavailable")
		return false
	}
	if !allowed {
		writeContentError(w, http.StatusTooManyRequests, "rate_limited", "too many requests")
		return false
	}
	return true
}

// requireAdmin gates a read — session + admin role + MFA, no CSRF. A GET
// never carries X-CSRF-Token (see client.ts's apiFetch, which only attaches
// it for a non-GET method), so demanding one here made every admin forum
// listing 403 with "request verification failed" before a staff member had
// even tried to change anything.
func (h *Handler) requireAdmin(w http.ResponseWriter, r *http.Request) (auth.RequestSession, bool) {
	session, ok := h.requireAuth(w, r)
	if !ok {
		return auth.RequestSession{}, false
	}
	isAdmin, err := h.repository.IsAdmin(r.Context(), session.Session.Account.ID)
	if err != nil {
		writeContentError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return auth.RequestSession{}, false
	}
	if !isAdmin {
		writeContentError(w, http.StatusForbidden, "admin_required", "administrator permission is required")
		return auth.RequestSession{}, false
	}
	if err := h.authService.RequireAdminMFA(r.Context(), session.Session.Account.ID, r.Header.Get("X-MFA-Code")); err != nil {
		writeContentError(w, http.StatusPreconditionRequired, "admin_mfa_required", "administrator MFA verification is required")
		return auth.RequestSession{}, false
	}
	return session, true
}

// requireAdminMutation layers the CSRF check back on top of requireAdmin —
// for the actual lock/unlock/archive/delete endpoints, which do need it.
func (h *Handler) requireAdminMutation(w http.ResponseWriter, r *http.Request) (auth.RequestSession, bool) {
	session, ok := h.requireAdmin(w, r)
	if !ok {
		return auth.RequestSession{}, false
	}
	if err := h.authService.AuthorizeMutation(r, session); err != nil {
		writeContentError(w, http.StatusForbidden, "csrf_required", "request verification failed")
		return auth.RequestSession{}, false
	}
	return session, true
}

func (h *Handler) addPostReaction(w http.ResponseWriter, r *http.Request) {
	h.reactionOp(w, r, ReactionTargetPost, "postID", true)
}
func (h *Handler) removePostReaction(w http.ResponseWriter, r *http.Request) {
	h.reactionOp(w, r, ReactionTargetPost, "postID", false)
}
func (h *Handler) addExperienceReaction(w http.ResponseWriter, r *http.Request) {
	h.reactionOp(w, r, ReactionTargetExperience, "experienceID", true)
}
func (h *Handler) removeExperienceReaction(w http.ResponseWriter, r *http.Request) {
	h.reactionOp(w, r, ReactionTargetExperience, "experienceID", false)
}

func (h *Handler) reactionOp(w http.ResponseWriter, r *http.Request, targetType, idParam string, add bool) {
	session, ok := h.requireMutation(w, r)
	if !ok {
		return
	}
	if !h.checkRateLimit(w, r, h.reactionLimiter, "content-reaction", session.Session.Account.ID.String(), 60, time.Minute) {
		return
	}
	targetID, err := uuid.Parse(r.PathValue(idParam))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_id", "target id is invalid")
		return
	}
	emoji, err := NormalizeReaction(r.PathValue("emoji"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_reaction", "reaction is invalid")
		return
	}
	inserted := false
	if add {
		inserted, err = h.repository.SetReaction(r.Context(), targetType, targetID, session.Session.Account.ID, emoji)
	} else {
		err = h.repository.RemoveReaction(r.Context(), targetType, targetID, session.Session.Account.ID, emoji)
	}
	if errors.Is(err, ErrInvalidReaction) {
		writeContentError(w, http.StatusBadRequest, "invalid_reaction", "reaction is invalid")
		return
	}
	if err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	if inserted && targetType == ReactionTargetExperience {
		h.notifyExperienceReaction(r, session.Session.Account, targetID)
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) writeRepositoryError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		writeContentError(w, http.StatusNotFound, "not_found", "content resource not found")
	case errors.Is(err, ErrForbidden):
		writeContentError(w, http.StatusForbidden, "forbidden", "content access is not allowed")
	case errors.Is(err, ErrConflict):
		writeContentError(w, http.StatusConflict, "conflict", "content resource conflict")
	case errors.Is(err, ErrInvalidStatus):
		writeContentError(w, http.StatusConflict, "invalid_status", "content status transition is invalid")
	case errors.Is(err, ErrAdminRequired):
		writeContentError(w, http.StatusForbidden, "admin_required", "administrator permission is required")
	case errors.Is(err, ErrInvalidThumbnail):
		writeContentError(w, http.StatusBadRequest, "invalid_thumbnail", "thumbnail is invalid")
	case errors.Is(err, ErrLinkHeavy):
		writeContentError(w, http.StatusUnprocessableEntity, "link_heavy", "連結的字數多於正文，請補充內容或減少連結後再送出審核。")
	default:
		writeContentError(w, http.StatusInternalServerError, "internal_error", "internal server error")
	}
}

func decodeContentJSON(r *http.Request, destination any) error {
	decoder := json.NewDecoder(r.Body)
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

type contentErrorBody struct {
	Error contentError `json:"error"`
}
type contentError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeContentJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if status != http.StatusNoContent {
		_ = json.NewEncoder(w).Encode(payload)
	}
}

func writeContentError(w http.ResponseWriter, status int, code, message string) {
	writeContentJSON(w, status, contentErrorBody{Error: contentError{Code: code, Message: message}})
}

// contentPageQuery reads the shared ?limit=&cursor= keyset pagination inputs.
// On invalid input it writes a 400 and returns ok=false.
func contentPageQuery(w http.ResponseWriter, r *http.Request) (int, pagination.Cursor, bool) {
	limit := 50
	if raw := r.URL.Query().Get("limit"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 || parsed > 100 {
			writeContentError(w, http.StatusBadRequest, "invalid_query", "list query is invalid")
			return 0, pagination.Cursor{}, false
		}
		limit = parsed
	}
	cursor, err := pagination.Decode(r.URL.Query().Get("cursor"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_query", "list query is invalid")
		return 0, pagination.Cursor{}, false
	}
	return limit, cursor, true
}
