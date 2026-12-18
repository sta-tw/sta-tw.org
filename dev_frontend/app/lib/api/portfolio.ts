import { API_BASE_URL, apiFetch, apiUpload } from "./client";

/** Who can see a portfolio: only its author, verified 特選生 (交換備審 —
 * shared with those who share theirs), or everyone (公開備審). */
export type PortfolioVisibility = "private" | "exchange" | "public" | "public_exchange";

/** Review state of the latest saved version. Private portfolios never go
 * through review and stay "draft". */
export type PortfolioReviewStatus = "draft" | "pending_review" | "approved" | "rejected";

/** One named document of a portfolio (自傳, 讀書計畫, ...), always a PDF. */
export interface PortfolioItem {
    id: string;
    name: string;
    file_name: string;
    file_size_bytes: number;
    updated_at: string;
}

/** A 備審 for one 校系: several named PDFs shared at one visibility. */
export interface Portfolio {
    id: string;
    academic_year: number;
    school_name: string;
    program_name: string;
    visibility: PortfolioVisibility;
    review_status: PortfolioReviewStatus;
    rejection_reason?: string;
    items: PortfolioItem[];
    author_username: string;
    author_name: string;
    /** The author's custom profile slug; public profiles are only reachable
     * through it, so no slug means no profile link. */
    author_profile_slug?: string;
    like_count: number;
    /** Whether the caller liked / saved it (false when signed out). */
    liked: boolean;
    saved: boolean;
    created_at: string;
    updated_at: string;
}

export const portfolioVisibilityLabels: Record<PortfolioVisibility, string> = {
    private: "私人備審",
    exchange: "交換備審",
    public_exchange: "公開並參與交換",
    public: "公開備審"
};

/** "國立清華大學 藝術學院學士班" */
export const portfolioLabel = (portfolio: Pick<Portfolio, "school_name" | "program_name">) =>
    `${portfolio.school_name} ${portfolio.program_name}`;

/** Newest update across the portfolio and its items. */
export const portfolioUpdatedAt = (portfolio: Portfolio) =>
    portfolio.items.reduce(
        (latest, item) => (item.updated_at > latest ? item.updated_at : latest),
        portfolio.updated_at
    );

export const PORTFOLIO_ITEM_NAME_MAX_LENGTH = 25;
export const PORTFOLIO_ITEM_LIMIT = 10;
export const PORTFOLIO_FILE_MAX_BYTES = 20 * 1024 * 1024;
export const PORTFOLIO_FILE_ACCEPT = ".pdf,application/pdf";

export interface PortfolioItemInput {
    /** Set when keeping or renaming an existing item. */
    id?: string;
    name: string;
    /** Required for a new item; replaces the file of an existing one. */
    file?: File;
}

export interface PortfolioInput {
    academic_year: number;
    school_name: string;
    program_name: string;
    visibility: PortfolioVisibility;
    items: PortfolioItemInput[];
}

const portfolioPath = (portfolioID: string) =>
    `/api/v1/portfolios/${encodeURIComponent(portfolioID)}`;

/** GET /api/v1/me/portfolios — the caller's portfolios in every visibility,
 * most recently changed first. */
export function listMyPortfolios(options?: { signal?: AbortSignal }) {
    return apiFetch<{ data: Portfolio[] }>("/api/v1/me/portfolios", { signal: options?.signal });
}

/** GET /api/v1/me/portfolios/{portfolioID} */
export function getMyPortfolio(portfolioID: string, options?: { signal?: AbortSignal }) {
    return apiFetch<{ data: Portfolio }>(
        `/api/v1/me/portfolios/${encodeURIComponent(portfolioID)}`,
        { signal: options?.signal }
    );
}

/** POST /api/v1/portfolios (new) or PUT /api/v1/portfolios/{id} — multipart:
 * a `payload` JSON part plus one `file:{index}` part per new or replaced
 * item. Items left out are deleted; saving resets the review to draft.
 * Exchange needs a verified identity (403 verification_required). */
export function savePortfolio(input: PortfolioInput, portfolioID?: string) {
    const formData = new FormData();
    formData.set(
        "payload",
        JSON.stringify({
            academic_year: input.academic_year,
            school_name: input.school_name.trim(),
            program_name: input.program_name.trim(),
            visibility: input.visibility,
            items: input.items.map((item) =>
                item.id ? { id: item.id, name: item.name.trim() } : { name: item.name.trim() }
            )
        })
    );
    input.items.forEach((item, index) => {
        if (item.file) formData.set(`file:${index}`, item.file, item.file.name);
    });
    return apiUpload<{ data: Portfolio }>(
        portfolioID ? portfolioPath(portfolioID) : "/api/v1/portfolios",
        formData,
        { method: portfolioID ? "PUT" : "POST" }
    );
}

/** POST /api/v1/portfolios/{portfolioID}/submit — sends an exchange or
 * public portfolio to admin review (draft / rejected → pending_review). */
export function submitPortfolio(portfolioID: string) {
    return apiFetch<{ data: Portfolio }>(`${portfolioPath(portfolioID)}/submit`, {
        method: "POST"
    });
}

/** DELETE /api/v1/portfolios/{portfolioID} — 204. */
export function deletePortfolio(portfolioID: string) {
    return apiFetch<void>(portfolioPath(portfolioID), { method: "DELETE" });
}

/** GET /api/v1/portfolios?visibility=&q= — approved portfolios, newest
 * first. Exchange: 401 signed out, 403 verification_required when not
 * verified, 403 exchange_share_required without an approved shared one. */
export function browsePortfolios(options: {
    visibility: "exchange" | "public";
    q?: string;
    signal?: AbortSignal;
}) {
    return apiFetch<{ data: Portfolio[] }>("/api/v1/portfolios", {
        query: { visibility: options.visibility, q: options.q || undefined },
        signal: options.signal
    });
}

/** GET /api/v1/users/{username}/portfolios — approved public ones. */
export function listUserPortfolios(username: string, options?: { signal?: AbortSignal }) {
    return apiFetch<{ data: Portfolio[] }>(
        `/api/v1/users/${encodeURIComponent(username)}/portfolios`,
        { signal: options?.signal }
    );
}

/** PUT /api/v1/portfolios/{portfolioID}/like — idempotent. */
export const likePortfolio = (portfolioID: string) =>
    apiFetch<void>(`${portfolioPath(portfolioID)}/like`, { method: "PUT" });

/** DELETE /api/v1/portfolios/{portfolioID}/like — idempotent. */
export const unlikePortfolio = (portfolioID: string) =>
    apiFetch<void>(`${portfolioPath(portfolioID)}/like`, { method: "DELETE" });

const savedPortfolioPath = (portfolioID: string) =>
    `/api/v1/saved-portfolios/${encodeURIComponent(portfolioID)}`;

/** PUT /api/v1/saved-portfolios/{portfolioID} — idempotent. */
export const savePortfolioBookmark = (portfolioID: string) =>
    apiFetch<void>(savedPortfolioPath(portfolioID), { method: "PUT" });

/** DELETE /api/v1/saved-portfolios/{portfolioID} — idempotent. */
export const removePortfolioBookmark = (portfolioID: string) =>
    apiFetch<void>(savedPortfolioPath(portfolioID), { method: "DELETE" });

/** GET /api/v1/saved-portfolios — newest first; portfolios that are no
 * longer visible drop out. */
export function listSavedPortfolios(options?: { signal?: AbortSignal }) {
    return apiFetch<{ data: Portfolio[] }>("/api/v1/saved-portfolios", {
        signal: options?.signal
    });
}

/** GET /api/v1/portfolio-items/{itemID}/download — a short-lived URL (not
 * wrapped in `data`, like the other file downloads). */
export function getPortfolioItemDownload(itemID: string) {
    return apiFetch<{ url: string; expires_in: number }>(
        `/api/v1/portfolio-items/${encodeURIComponent(itemID)}/download`
    );
}

export function portfolioItemPreviewUrl(itemID: string) {
    return `${API_BASE_URL}/api/v1/portfolio-items/${encodeURIComponent(itemID)}/preview`;
}
