import { apiFetch } from "./client";

/** applications.Application — a 校系 the student applied to. Unrelated to
 * account-applications.ts (the sign-up request flow). */
export interface Application {
    id: string;
    program_identifier: string;
    school_code: string;
    school_name: string;
    program_code: string;
    program_name: string;
    academic_year: number;
    status: string;
    locked_at?: string;
    /** Last four characters of the saved 准考證號碼, when one is set. */
    candidate_number_last4?: string;
    /** 1-based 志願序, when the application has been ranked. */
    preference_rank?: number;
    /** True while a 准考證更正申請 is waiting for an admin. */
    pending_correction?: boolean;
}

/** "115 學年度 國立臺灣大學 資訊工程學系" */
export const applicationLabel = (application: Application) =>
    `${application.academic_year} 學年度 ${application.school_name} ${application.program_name}`;

/** POST /api/v1/applications accepts 1..50 identifiers per request. */
export const APPLICATION_BATCH_LIMIT = 50;

/** GET /api/v1/applications — needs a verified identity (403
 * verification_required otherwise). */
export function listApplications(options?: { signal?: AbortSignal }) {
    return apiFetch<{ data: Application[] }>("/api/v1/applications", {
        signal: options?.signal
    });
}

/** results.NormalizeCandidateNumber */
export const CANDIDATE_NUMBER_PATTERN = /^[A-Za-z0-9_-]{4,64}$/;

export const isValidCandidateNumber = (value: string) =>
    CANDIDATE_NUMBER_PATTERN.test(value.trim());

/** results.NormalizeCandidateName caps names at 100 characters. */
export const CANDIDATE_NAME_MAX_LENGTH = 100;

export interface NewApplicationItem {
    program_identifier: string;
    candidate_number: string;
    candidate_name?: string;
}

/** POST /api/v1/applications — creates confirmed (locked) applications with
 * their 准考證號碼 in one transaction; student identity only. A blank
 * candidate_name is left out. */
export function createApplications(items: NewApplicationItem[]) {
    return apiFetch<{ data: Application[] }>("/api/v1/applications", {
        method: "POST",
        body: {
            items: items.map(({ program_identifier, candidate_number, candidate_name }) => ({
                program_identifier,
                candidate_number: candidate_number.trim(),
                ...(candidate_name?.trim() ? { candidate_name: candidate_name.trim() } : {})
            }))
        }
    });
}

/** DELETE /api/v1/applications/{applicationID} — 409 application_in_use
 * once results or willingness data reference it; responds 204. */
export function deleteApplication(applicationID: string) {
    return apiFetch<void>(`/api/v1/applications/${encodeURIComponent(applicationID)}`, {
        method: "DELETE"
    });
}

export type CorrectionStatus = "pending" | "approved" | "rejected";

/** results.Correction (student view) — never echoes the full number/name. */
export interface ApplicationCorrection {
    id: string;
    status: CorrectionStatus;
    candidate_number_last4: string;
    candidate_name_set: boolean;
    reason: string;
    review_reason?: string;
    created_at: string;
    reviewed_at?: string;
}

/** GET /api/v1/applications/{applicationID}/corrections — newest first. */
export function listApplicationCorrections(
    applicationID: string,
    options?: { signal?: AbortSignal }
) {
    return apiFetch<{ data: ApplicationCorrection[] }>(
        `/api/v1/applications/${encodeURIComponent(applicationID)}/corrections`,
        { signal: options?.signal }
    );
}

/** POST /api/v1/applications/{applicationID}/corrections — 409
 * correction_pending while one is open, candidate_number_not_set when the
 * number should simply be filled in instead. */
export function requestApplicationCorrection(
    applicationID: string,
    input: { candidate_number: string; candidate_name?: string; reason: string }
) {
    const name = input.candidate_name?.trim();
    return apiFetch<{ data: ApplicationCorrection }>(
        `/api/v1/applications/${encodeURIComponent(applicationID)}/corrections`,
        {
            method: "POST",
            body: {
                candidate_number: input.candidate_number.trim(),
                ...(name ? { candidate_name: name } : {}),
                reason: input.reason.trim()
            }
        }
    );
}

export type ResultStatus = "admitted" | "waitlisted" | "rejected" | "unknown";

/** results.Report — 404 result_not_found until the official list is out. */
export interface ApplicationResult {
    application_id: string;
    result_status: ResultStatus;
    official_rank?: number;
    quota?: number;
    front_candidate_count: number;
    front_response_count: number;
    position_after_declines?: number;
    /** Already a percentage (0–100), averaged from willingness values. */
    reference_probability?: number;
    current_willingness?: number;
    candidate_number_last4?: string;
    candidate_number_set: boolean;
}

export interface ApplicationInquiry {
    id: string;
    round: "result_released" | "acceptance_deadline";
    response_deadline?: string;
    created_at: string;
    responded: boolean;
    current_willingness?: number;
}

/** results.validWillingness */
export const WILLINGNESS_VALUES = [0, 20, 40, 60, 80, 100] as const;

/** 顯示正式 API 支援的報到意願選項。 */
export const willingnessLabels: Record<(typeof WILLINGNESS_VALUES)[number], string> = {
    100: "必報到",
    80: "很可能報到",
    60: "傾向報到",
    40: "觀望中",
    20: "不太可能報到",
    0: "確定放棄"
};

/** GET /api/v1/applications/{applicationID}/result */
export function getApplicationResult(applicationID: string, options?: { signal?: AbortSignal }) {
    return apiFetch<{ data: ApplicationResult }>(
        `/api/v1/applications/${encodeURIComponent(applicationID)}/result`,
        { signal: options?.signal }
    );
}

/** GET /api/v1/applications/{applicationID}/inquiries */
export function listApplicationInquiries(
    applicationID: string,
    options?: { signal?: AbortSignal }
) {
    return apiFetch<{ data: ApplicationInquiry[] }>(
        `/api/v1/applications/${encodeURIComponent(applicationID)}/inquiries`,
        { signal: options?.signal }
    );
}

/** PUT /api/v1/applications/{applicationID}/candidate-number — fills in a
 * missing candidate number (and optional name) once; 409
 * candidate_number_locked when one is already set. Responds 204. */
export function setCandidateNumber(
    applicationID: string,
    candidateNumber: string,
    candidateName?: string
) {
    const name = candidateName?.trim();
    return apiFetch<void>(
        `/api/v1/applications/${encodeURIComponent(applicationID)}/candidate-number`,
        {
            method: "PUT",
            body: { candidate_number: candidateNumber, ...(name ? { candidate_name: name } : {}) }
        }
    );
}

/** PUT /api/v1/applications/{applicationID}/willingness */
export function setWillingness(
    applicationID: string,
    input: { value: (typeof WILLINGNESS_VALUES)[number]; inquiry_id?: string }
) {
    return apiFetch<{ data: unknown }>(
        `/api/v1/applications/${encodeURIComponent(applicationID)}/willingness`,
        { method: "PUT", body: input }
    );
}

/** PUT /api/v1/applications/preferences — the full 志願序, most wanted
 * first. Only confirmed applications with a candidate number can be ranked
 * (400 invalid_preferences otherwise); responds 204. */
export function setApplicationPreferences(applicationIDs: string[]) {
    return apiFetch<void>("/api/v1/applications/preferences", {
        method: "PUT",
        body: { application_ids: applicationIDs }
    });
}

/** One row of the anonymous 交叉查榜 board: everyone on the official list
 * for the program, in list order. */
export interface ResultBoardRow {
    /** "正取" or "備取 3" style label from the official list. */
    label: string;
    result_status: "admitted" | "waitlisted";
    /** Whether that candidate has registered for 交叉查榜 here. */
    registered: boolean;
    willingness?: (typeof WILLINGNESS_VALUES)[number];
    is_me: boolean;
}

/** GET /api/v1/applications/{applicationID}/result/board — 404
 * result_not_found until the list is out, like the result itself. */
export function getResultBoard(applicationID: string, options?: { signal?: AbortSignal }) {
    return apiFetch<{ data: ResultBoardRow[] }>(
        `/api/v1/applications/${encodeURIComponent(applicationID)}/result/board`,
        { signal: options?.signal }
    );
}
