import { apiFetch } from "./client";

export type AccountSchoolType = "university" | "senior_high";

export interface AccountSchoolDirectoryEntry {
    id: string;
    name: string;
    school_type: AccountSchoolType;
    is_active: boolean;
    updated_at: string;
}

export interface UnlistedSchoolSuggestion {
    name: string;
    profiles_count: number;
}

/** GET /api/v1/account-schools — active schools used by account profiles. */
export function listAccountSchoolDirectory(options?: { signal?: AbortSignal }) {
    return apiFetch<{ data: AccountSchoolDirectoryEntry[] }>("/api/v1/account-schools", {
        signal: options?.signal
    });
}

export function listAdminAccountSchoolDirectory(mfaCode?: string) {
    return apiFetch<{
        data: AccountSchoolDirectoryEntry[];
        suggestions: UnlistedSchoolSuggestion[];
    }>("/api/v1/admin/account-schools", { headers: mfaHeader(mfaCode) });
}

export function createAccountSchoolDirectoryEntry(
    input: Pick<AccountSchoolDirectoryEntry, "name" | "school_type"> & { reason: string },
    mfaCode?: string
) {
    return apiFetch<{ data: AccountSchoolDirectoryEntry; profiles_associated: number }>(
        "/api/v1/admin/account-schools",
        {
            method: "POST",
            body: input,
            headers: mfaHeader(mfaCode)
        }
    );
}

export function updateAccountSchoolDirectoryEntry(
    id: string,
    input: Pick<AccountSchoolDirectoryEntry, "name" | "school_type" | "is_active"> & {
        reason: string;
    },
    mfaCode?: string
) {
    return apiFetch<{ data: AccountSchoolDirectoryEntry }>(
        `/api/v1/admin/account-schools/${encodeURIComponent(id)}`,
        { method: "PUT", body: input, headers: mfaHeader(mfaCode) }
    );
}

function mfaHeader(code?: string): Record<string, string> | undefined {
    return code ? { "X-MFA-Code": code } : undefined;
}
