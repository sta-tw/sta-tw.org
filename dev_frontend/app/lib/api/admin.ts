import { apiFetch } from "./client";
import type { ExperienceThumbnail } from "./content";
import type { Portfolio, PortfolioReviewStatus } from "./portfolio";
import type {
    IdentityStatus,
    SchoolIdentityVerificationStatus,
    VerifiedIdentityType
} from "./profile";
import type { Page } from "./forum";
import type { SitePolicyDocuments, SitePolicyKey } from "./site-policies";

/** GET /api/v1/admin/stats — one snapshot of platform counters + outbox health. */
export interface OutboxHealth {
    pending: number;
    failed: number;
    abandoned: number;
}

export interface AdminStats {
    generated_at: string;
    accounts: {
        total: number;
        active: number;
        suspended: number;
        deleted: number;
        students: number;
        seniors: number;
        parents: number;
        educators: number;
        verified: number;
    };
    applications: {
        total: number;
        draft: number;
        confirmed: number;
        withdrawn: number;
        archived: number;
    };
    experiences: { total: number; published: number; hidden: number; unpublished: number };
    forum: { spaces: number; threads: number; posts: number };
    chat: { lounge_messages: number };
    support_tickets: { total: number; open: number; closed: number };
    verification_requests: { pending: number; approved: number; rejected: number };
    result_batches: { total: number; pending_review: number; published: number };
    audit_log: { total: number };
    outbox: {
        email: OutboxHealth;
        chat_sync: OutboxHealth;
        support_discord: OutboxHealth;
        willingness_notifications: OutboxHealth;
    };
}

export function getStats(mfaCode?: string) {
    return apiFetch<AdminStats>("/api/v1/admin/stats", { headers: mfaHeader(mfaCode) });
}

export interface AdmissionsDisplayLatestYear {
    academic_year: number;
    is_set: boolean;
}

export function getAdmissionsDisplayLatestYear(mfaCode?: string) {
    return apiFetch<{ data: AdmissionsDisplayLatestYear }>(
        "/api/v1/admin/admissions/display-latest-year",
        { headers: mfaHeader(mfaCode) }
    );
}

export function setAdmissionsDisplayLatestYear(academicYear: number, mfaCode?: string) {
    return apiFetch<{ data: AdmissionsDisplayLatestYear }>(
        "/api/v1/admin/admissions/display-latest-year",
        {
            method: "PUT",
            body: { academic_year: academicYear },
            headers: mfaHeader(mfaCode)
        }
    );
}

// --- users --------------------------------------------------------------

export type AccountStatus = "active" | "pending_verification" | "suspended" | "deleted";
export type { IdentityStatus } from "./profile";

export interface AdminUser {
    id: string;
    username: string;
    identity_status: IdentityStatus;
    school_identity_verified: boolean;
    identity_type: VerifiedIdentityType | null;
    account_status: AccountStatus;
    email_verified: boolean;
    is_admin: boolean;
    is_admissions_moderator: boolean;
    last_login_at?: string;
    suspended_at?: string;
    suspension_reason?: string;
    created_at: string;
}

export interface AdminUserDetail extends AdminUser {
    suspended_by?: string;
    active_sessions: number;
    applications: number;
    experiences: number;
    /** Decrypted only in this single-account detail view, never in the list. */
    email: string;
    /** "" when the account has no school email on file (see backend
     * auth.AdminContactStore.GetAccountContact) — pre-dates the column, or
     * never went through school-email registration. */
    school_email: string;
    display_name: string;
    bio: string;
    links: AdminProfileLink[];
}

export interface AdminProfileLink {
    label: string;
    url: string;
}

export interface ListUsersFilter {
    status?: AccountStatus;
    verification?: SchoolIdentityVerificationStatus;
    identity?: VerifiedIdentityType;
    role?: "admin";
    q?: string;
    cursor?: string;
}

export function listUsers(filter: ListUsersFilter = {}, mfaCode?: string) {
    return apiFetch<Page<AdminUser>>("/api/v1/admin/users", {
        query: { limit: 50, ...filter },
        headers: mfaHeader(mfaCode)
    });
}

export function getUser(accountId: string, mfaCode?: string) {
    return apiFetch<AdminUserDetail>(`/api/v1/admin/users/${accountId}`, {
        headers: mfaHeader(mfaCode)
    });
}

export interface UpdateUserInput {
    reason: string;
    username?: string;
    email?: string;
    school_email?: string;
    display_name?: string;
    bio?: string;
    links?: AdminProfileLink[];
}

/** Edits account contacts and the text fields of a user's profile. Passing
 * an empty school_email clears the optional saved school email.
 * Password is deliberately never settable here — see resetUserPassword. */
export function updateUser(accountId: string, input: UpdateUserInput, mfaCode?: string) {
    return apiFetch<{ status: string }>(`/api/v1/admin/users/${accountId}`, {
        method: "PUT",
        body: input,
        headers: mfaHeader(mfaCode)
    });
}

/** Re-sends the school-email activation link for an account stuck
 * 'pending_verification' — typically after correcting a mistyped school
 * email via updateUser first. */
export function resendActivation(accountId: string, mfaCode?: string) {
    return apiFetch<{ status: string; expires_at: string }>(
        `/api/v1/admin/users/${accountId}/resend-activation`,
        { method: "POST", headers: mfaHeader(mfaCode) }
    );
}

/** Re-sends the contact-email verification link for an active account whose
 * email is still unverified — separate from resendActivation, which is for
 * the pre-activation school-email link. */
export function resendEmailVerification(accountId: string, mfaCode?: string) {
    return apiFetch<{ status: string; expires_at: string }>(
        `/api/v1/admin/users/${accountId}/resend-email-verification`,
        { method: "POST", headers: mfaHeader(mfaCode) }
    );
}

export function suspendUser(accountId: string, reason: string, mfaCode?: string) {
    return apiFetch<{ status: string; sessions_revoked: number }>(
        `/api/v1/admin/users/${accountId}/suspend`,
        {
            method: "POST",
            body: { reason },
            headers: mfaHeader(mfaCode)
        }
    );
}

export function reinstateUser(accountId: string, reason: string, mfaCode?: string) {
    return apiFetch<{ status: string }>(`/api/v1/admin/users/${accountId}/reinstate`, {
        method: "POST",
        body: { reason },
        headers: mfaHeader(mfaCode)
    });
}

export function forceLogoutUser(accountId: string, reason: string, mfaCode?: string) {
    return apiFetch<{ sessions_revoked: number }>(`/api/v1/admin/users/${accountId}/force-logout`, {
        method: "POST",
        body: { reason },
        headers: mfaHeader(mfaCode)
    });
}

/** Grants or revokes admissions_moderator — a brochure board moderator's
 * scoped access to /admin/admissions only, with no visibility into anything
 * else under /admin (see internal/admissions.IsAdmin and admin-shell.tsx). */
export function setAdmissionsModerator(
    accountId: string,
    grant: boolean,
    reason: string,
    mfaCode?: string
) {
    return apiFetch<{ admissions_moderator: boolean }>(
        `/api/v1/admin/users/${accountId}/admissions-moderator`,
        {
            method: "POST",
            body: { grant, reason },
            headers: mfaHeader(mfaCode)
        }
    );
}

/** Sends the same "set a new password" email the self-service forgot-password
 * flow sends, for a user who's locked out. Never exposes the account's
 * plaintext email to the admin. */
export function resetUserPassword(accountId: string, mfaCode?: string) {
    return apiFetch<{ status: string }>(`/api/v1/admin/users/${accountId}/reset-password`, {
        method: "POST",
        headers: mfaHeader(mfaCode)
    });
}

export interface CreateInvitedUserInput {
    mode: "invite";
    username: string;
    email: string;
}

export interface CreateServiceUserInput {
    mode: "service";
    username: string;
    label: string;
    grant_admin: boolean;
}

/** An active, human-usable account with an admin-chosen password instead of
 * an emailed set-password link — for a throwaway account with no real
 * mailbox behind it (e.g. a batch of brochure-proofreading logins). */
export interface CreatePasswordUserInput {
    mode: "password";
    username: string;
    password: string;
    grant_admissions_moderator: boolean;
}

export interface CreatedInvitedUser {
    account: AdminUser;
    invited: true;
}

export interface CreatedServiceUser {
    account: AdminUser;
    /** Returned once, here, and never recoverable afterward. */
    token: string;
    granted_admin: boolean;
}

export interface CreatedPasswordUser {
    account: AdminUser;
    admissions_moderator: boolean;
}

export async function createUser(
    input: CreateInvitedUserInput | CreateServiceUserInput | CreatePasswordUserInput,
    mfaCode?: string
) {
    const response = await apiFetch<{
        data: CreatedInvitedUser | CreatedServiceUser | CreatedPasswordUser;
    }>("/api/v1/admin/users", {
        method: "POST",
        body: input,
        headers: mfaHeader(mfaCode)
    });
    return response.data;
}

// --- audit log -----------------------------------------------------------

export interface AuditRow {
    id: number;
    actor_account_id?: string;
    action: string;
    entity_type: string;
    entity_key: string;
    before_data?: unknown;
    after_data?: unknown;
    reason: string;
    request_id?: string;
    created_at: string;
}

export interface ListAuditLogFilter {
    entity_type?: string;
    entity_key?: string;
    action?: string;
    actor?: string;
    since?: string;
    until?: string;
    cursor?: string;
}

export function listAuditLog(filter: ListAuditLogFilter = {}, mfaCode?: string) {
    return apiFetch<Page<AuditRow>>("/api/v1/admin/audit-log", {
        query: { limit: 50, ...filter },
        headers: mfaHeader(mfaCode)
    });
}

// --- settings --------------------------------------------------------------

export interface RequireAdminMfaSetting {
    value: boolean;
    is_set?: boolean;
}

/** GET /api/v1/admin/settings/require-admin-mfa */
export function getRequireAdminMfa(mfaCode?: string) {
    return apiFetch<RequireAdminMfaSetting>("/api/v1/admin/settings/require-admin-mfa", {
        headers: mfaHeader(mfaCode)
    });
}

/** POST /api/v1/admin/settings/require-admin-mfa */
export function setRequireAdminMfa(value: boolean, mfaCode?: string) {
    return apiFetch<RequireAdminMfaSetting>("/api/v1/admin/settings/require-admin-mfa", {
        method: "POST",
        body: { value },
        headers: mfaHeader(mfaCode)
    });
}

export interface PreviewMaintenanceSetting {
    value: boolean;
    is_set?: boolean;
    updated_at?: string | null;
    promotion?: PreviewFrontendPromotion | null;
}

export interface PreviewFrontendPromotion {
    id: string;
    status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
    requested_at: string;
    requested_by: string;
    started_at?: string;
    completed_at?: string;
    source_sha256?: string;
    error?: string;
}

/** GET /api/v1/admin/settings/preview-maintenance — 特.tw preview host. */
export function getPreviewMaintenance(mfaCode?: string) {
    return apiFetch<PreviewMaintenanceSetting>("/api/v1/admin/settings/preview-maintenance", {
        headers: mfaHeader(mfaCode)
    });
}

/** POST /api/v1/admin/settings/preview-maintenance */
export function setPreviewMaintenance(value: boolean, mfaCode?: string) {
    return apiFetch<PreviewMaintenanceSetting>("/api/v1/admin/settings/preview-maintenance", {
        method: "POST",
        body: { value },
        headers: mfaHeader(mfaCode)
    });
}

/** GET /api/v1/admin/settings/mail-reply-template */
export function getMailReplyTemplate(mfaCode?: string) {
    return apiFetch<{ value: string }>("/api/v1/admin/settings/mail-reply-template", {
        headers: mfaHeader(mfaCode)
    });
}

/** POST /api/v1/admin/settings/mail-reply-template — value must contain both [內容] and [簽名]. */
export function setMailReplyTemplate(value: string, mfaCode?: string) {
    return apiFetch<{ value: string }>("/api/v1/admin/settings/mail-reply-template", {
        method: "POST",
        body: { value },
        headers: mfaHeader(mfaCode)
    });
}

/** GET /api/v1/admin/settings/site-policies */
export function getAdminSitePolicies(mfaCode?: string) {
    return apiFetch<{ data: SitePolicyDocuments }>("/api/v1/admin/settings/site-policies", {
        headers: mfaHeader(mfaCode)
    });
}

/** POST /api/v1/admin/settings/site-policies/{policy} */
export function setAdminSitePolicy(policy: SitePolicyKey, value: string, mfaCode?: string) {
    return apiFetch<{ value: string }>("/api/v1/admin/settings/site-policies/" + policy, {
        method: "POST",
        body: { value },
        headers: mfaHeader(mfaCode)
    });
}

// --- article moderation --------------------------------------------------

export type ExperienceReviewStatus = "draft" | "pending_review" | "approved" | "rejected";

export interface AdminExperienceRevision {
    id: string;
    experience_id: string;
    account_id: string;
    author_username: string;
    visibility: "hidden" | "published" | "unpublished";
    review_status: ExperienceReviewStatus;
    rejection_reason?: string;
    title: string;
    body_preview?: string;
    body?: string;
    author_type: string;
    admission_outcome: string;
    revision_number: number;
    /** The revision's own tags; older backends omit it. */
    tags?: string[];
    /** Author-written card summary; "" falls back to a body excerpt. */
    summary?: string;
    thumbnail?: ExperienceThumbnail;
    created_at: string;
    updated_at: string;
}

/** GET /api/v1/admin/experience-revisions — MFA-protected article review queue. */
export function adminListExperienceRevisions(
    reviewStatus?: ExperienceReviewStatus,
    cursor?: string,
    mfaCode?: string
) {
    return apiFetch<Page<AdminExperienceRevision>>("/api/v1/admin/experience-revisions", {
        query: { limit: 20, cursor, review_status: reviewStatus },
        headers: mfaHeader(mfaCode)
    });
}

/** GET /api/v1/admin/experience-revisions/{revisionID} — includes full article body. */
export function adminGetExperienceRevision(revisionId: string, mfaCode?: string) {
    return apiFetch<{ data: AdminExperienceRevision }>(
        `/api/v1/admin/experience-revisions/${revisionId}`,
        { headers: mfaHeader(mfaCode) }
    );
}

/** POST /api/v1/admin/experience-revisions/{revisionID}/review. Approval publishes it. */
export function reviewExperienceRevision(
    revisionId: string,
    input: { approved: boolean; reason?: string },
    mfaCode?: string
) {
    return apiFetch<{ data: unknown }>(`/api/v1/admin/experience-revisions/${revisionId}/review`, {
        method: "POST",
        body: { approved: input.approved, reason: input.reason ?? "" },
        headers: mfaHeader(mfaCode)
    });
}

// --- forum moderation -----------------------------------------------------

export type ForumThreadStatus = "published" | "hidden" | "locked" | "removed" | "archived";
export type ForumPostStatus = "published" | "hidden" | "removed" | "archived";

/** Moderation view of a thread — includes the poster's account id/username,
 * which the public forum API never exposes. */
export interface AdminForumThread {
    id: string;
    space_id: string;
    title: string;
    status: ForumThreadStatus;
    account_id: string;
    author_username: string;
    created_at: string;
    updated_at: string;
}

export interface AdminForumPost {
    id: string;
    thread_id: string;
    body: string;
    quoted_experience_id?: string;
    status: ForumPostStatus;
    account_id: string;
    author_username: string;
    created_at: string;
}

/** GET /api/v1/admin/forum/threads — every thread across every space, newest first. */
export function adminListForumThreads(cursor?: string, mfaCode?: string) {
    return apiFetch<Page<AdminForumThread>>("/api/v1/admin/forum/threads", {
        query: { limit: 50, cursor },
        headers: mfaHeader(mfaCode)
    });
}

/** GET /api/v1/admin/forum/threads/{id}/posts — every post in a thread, including removed ones. */
export function adminListForumPosts(threadId: string, mfaCode?: string) {
    return apiFetch<{ data: AdminForumPost[] }>(`/api/v1/admin/forum/threads/${threadId}/posts`, {
        headers: mfaHeader(mfaCode)
    });
}

/** POST .../lock — blocks new replies; the thread and its posts stay visible. */
export function lockForumThread(threadId: string, mfaCode?: string) {
    return apiFetch<void>(`/api/v1/admin/forum/threads/${threadId}/lock`, {
        method: "POST",
        headers: mfaHeader(mfaCode)
    });
}

export function unlockForumThread(threadId: string, mfaCode?: string) {
    return apiFetch<void>(`/api/v1/admin/forum/threads/${threadId}/unlock`, {
        method: "POST",
        headers: mfaHeader(mfaCode)
    });
}

/** DELETE .../threads/{id} — soft delete (status becomes 'removed'); hides it from the public forum. */
export function deleteForumThread(threadId: string, mfaCode?: string) {
    return apiFetch<void>(`/api/v1/admin/forum/threads/${threadId}`, {
        method: "DELETE",
        headers: mfaHeader(mfaCode)
    });
}

/** POST .../threads/{id}/archive — keeps a thread as evidence (e.g. a possible
 * legal matter) rather than ordinary moderation; hidden from the public forum
 * like a delete, but tagged separately for admins. Deliberately one-way —
 * there is no unarchive endpoint. */
export function archiveForumThread(threadId: string, mfaCode?: string) {
    return apiFetch<void>(`/api/v1/admin/forum/threads/${threadId}/archive`, {
        method: "POST",
        headers: mfaHeader(mfaCode)
    });
}

/** DELETE .../posts/{id} — soft delete a single reply. */
export function deleteForumPost(postId: string, mfaCode?: string) {
    return apiFetch<void>(`/api/v1/admin/forum/posts/${postId}`, {
        method: "DELETE",
        headers: mfaHeader(mfaCode)
    });
}

/** POST .../posts/{id}/archive — see archiveForumThread. */
export function archiveForumPost(postId: string, mfaCode?: string) {
    return apiFetch<void>(`/api/v1/admin/forum/posts/${postId}/archive`, {
        method: "POST",
        headers: mfaHeader(mfaCode)
    });
}

/** applications_corrections review queue — /api/v1/admin/applications/corrections. */
export type AdminCorrectionStatus = "pending" | "approved" | "rejected";

/** Full candidate numbers/names are decrypted for admins only. */
export interface AdminApplicationCorrection {
    id: string;
    status: AdminCorrectionStatus;
    username: string;
    academic_year: number;
    school_name: string;
    program_name: string;
    program_identifier: string;
    current_candidate_number: string;
    current_candidate_name?: string;
    requested_candidate_number: string;
    requested_candidate_name?: string;
    reason: string;
    review_reason?: string;
    created_at: string;
    reviewed_at?: string;
}

export interface ApplicationReviewInput {
    approved: boolean;
    /** Required (≤2000) when rejecting. */
    reason: string;
}

/** GET /api/v1/admin/applications/corrections — defaults to pending, 50 per page. */
export function listApplicationCorrections(
    filter: { status?: AdminCorrectionStatus; limit?: number; offset?: number } = {},
    mfaCode?: string
) {
    return apiFetch<{
        data: AdminApplicationCorrection[];
        meta: { limit: number; offset: number; count: number };
    }>("/api/v1/admin/applications/corrections", {
        query: { status: filter.status, limit: filter.limit, offset: filter.offset },
        headers: mfaHeader(mfaCode)
    });
}

/** POST .../corrections/{id}/review — approving applies the new number in
 * the same transaction; 409 invalid_status unless still pending. */
export function reviewApplicationCorrection(
    correctionId: string,
    input: ApplicationReviewInput,
    mfaCode?: string
) {
    return apiFetch<{ data: AdminApplicationCorrection }>(
        `/api/v1/admin/applications/corrections/${encodeURIComponent(correctionId)}/review`,
        { method: "POST", body: input, headers: mfaHeader(mfaCode) }
    );
}

/** applications.ServiceTicket — a student's request to add a 校系 after
 * the locked submission. username/school_name/program_name are newer
 * fields the backend may not send yet. */
export interface ApplicationServiceTicket {
    id: string;
    program_identifier: string;
    reason: string;
    status: string;
    created_at: string;
    username?: string;
    school_name?: string;
    program_name?: string;
    academic_year?: number;
}

/** GET /api/v1/admin/applications/service-tickets — open tickets only. */
export function listApplicationServiceTickets(mfaCode?: string) {
    return apiFetch<{ data: ApplicationServiceTicket[] }>(
        "/api/v1/admin/applications/service-tickets",
        { headers: mfaHeader(mfaCode) }
    );
}

/** POST .../service-tickets/{ticketID}/review */
export function reviewApplicationServiceTicket(
    ticketId: string,
    input: ApplicationReviewInput,
    mfaCode?: string
) {
    return apiFetch<{ data: ApplicationServiceTicket }>(
        `/api/v1/admin/applications/service-tickets/${encodeURIComponent(ticketId)}/review`,
        { method: "POST", body: input, headers: mfaHeader(mfaCode) }
    );
}

// --- portfolio review -----------------------------------------------------

/** GET /api/v1/admin/portfolios — defaults to pending_review, 50 per page,
 * most recently updated first. Items and author are included. */
export function adminListPortfolios(
    filter: { status?: PortfolioReviewStatus; limit?: number; offset?: number } = {},
    mfaCode?: string
) {
    return apiFetch<{
        data: Portfolio[];
        meta: { status: PortfolioReviewStatus; limit: number; offset: number; count: number };
    }>("/api/v1/admin/portfolios", {
        query: { status: filter.status, limit: filter.limit, offset: filter.offset },
        headers: mfaHeader(mfaCode)
    });
}

/** POST /api/v1/admin/portfolios/{id}/review — reason required (≤2000) when
 * rejecting; 409 invalid_state unless still pending_review. */
export function reviewPortfolio(
    portfolioId: string,
    input: { approved: boolean; reason: string },
    mfaCode?: string
) {
    return apiFetch<{ data: Portfolio }>(
        `/api/v1/admin/portfolios/${encodeURIComponent(portfolioId)}/review`,
        { method: "POST", body: input, headers: mfaHeader(mfaCode) }
    );
}

// --- support tickets ------------------------------------------------------

export type SupportTicketStatus = "open" | "waiting_staff" | "waiting_user" | "closed" | "spam";

export interface SupportTicket {
    id: string;
    ticket_number: string;
    category: string;
    subject: string;
    status: SupportTicketStatus;
    assigned_to?: string;
    discord_sync_status: string;
    created_at: string;
    updated_at: string;
    closed_at?: string;
    requester?: { account_id?: string; username?: string; email?: string };
}

export interface SupportAttachment {
    id: string;
    ticket_id: string;
    message_id: string;
    original_name: string;
    mime_type: string;
    file_size_bytes: number;
    sha256: string;
    created_at: string;
}

export interface SupportMessage {
    id: string;
    author_type: "user" | "admin" | "system";
    source_platform: string;
    body: string;
    created_at: string;
    edited_at?: string;
    status: string;
    attachments?: SupportAttachment[];
}

export interface SupportTicketDetail {
    ticket: SupportTicket;
    messages: SupportMessage[];
}

export const SUPPORT_MESSAGE_MAX_LENGTH = 8000;

const supportTicketPath = (ticketId: string) =>
    `/api/v1/admin/support/tickets/${encodeURIComponent(ticketId)}`;

/** GET /api/v1/admin/support/tickets — latest activity first, 50 per page. */
export function adminListSupportTickets(
    filter: { status?: SupportTicketStatus; limit?: number; offset?: number } = {},
    mfaCode?: string
) {
    return apiFetch<{ data: SupportTicket[] }>("/api/v1/admin/support/tickets", {
        query: { status: filter.status, limit: filter.limit, offset: filter.offset },
        headers: mfaHeader(mfaCode)
    });
}

/** GET /api/v1/admin/support/tickets/{ticketID} — ticket plus every message. */
export function adminGetSupportTicket(ticketId: string, mfaCode?: string) {
    return apiFetch<{ data: SupportTicketDetail }>(supportTicketPath(ticketId), {
        headers: mfaHeader(mfaCode)
    });
}

/** POST .../messages — JSON {body}; 201 with the new message. */
export function adminReplySupportTicket(ticketId: string, body: string, mfaCode?: string) {
    return apiFetch<{ data: SupportMessage }>(`${supportTicketPath(ticketId)}/messages`, {
        method: "POST",
        body: { body },
        headers: mfaHeader(mfaCode)
    });
}

/** POST .../close */
export function adminCloseSupportTicket(ticketId: string, mfaCode?: string) {
    return apiFetch<{ data: SupportTicket }>(`${supportTicketPath(ticketId)}/close`, {
        method: "POST",
        headers: mfaHeader(mfaCode)
    });
}

/** GET .../attachments/{attachmentID}/download — a 5-minute signed URL. */
export function adminGetSupportAttachmentDownload(
    ticketId: string,
    attachmentId: string,
    mfaCode?: string
) {
    return apiFetch<{ data: SupportAttachment; url: string; expires_in: number }>(
        `${supportTicketPath(ticketId)}/attachments/${encodeURIComponent(attachmentId)}/download`,
        { headers: mfaHeader(mfaCode) }
    );
}

function mfaHeader(code?: string): Record<string, string> | undefined {
    return code ? { "X-MFA-Code": code } : undefined;
}
