import { describeError } from "./describe-error";
import { ApiError } from "./api/types";

/** The applications/results/corrections APIs answer in English; these are
 * the codes a student or admin can actually act on. */
const messages: Record<string, string> = {
    invalid_candidate_number: "准考證號碼格式不正確，請重新確認。",
    invalid_candidate_name: "考生姓名格式不正確（最多 100 字），請重新確認。",
    invalid_program_identifier: "校系資料有誤，請重新搜尋後再加入。",
    duplicate_program: "同一個校系不能重複加入。",
    application_conflict: "部分校系已經登記過了，請重新整理後再試。",
    conflict: "這個准考證號碼已被其他申請使用，請重新確認。",
    candidate_number_locked: "准考證號碼已鎖定，如需修改請送出更正申請。",
    candidate_number_not_set: "這個校系還沒有准考證號碼，請直接填寫。",
    correction_pending: "已有更正申請正在審核中。",
    application_in_use: "這個校系已有放榜或意願資料，無法直接刪除，請聯絡客服。",
    invalid_status: "這筆申請已經處理過了，請重新整理。",
    invalid_review: "退回時請填寫理由（最多 2000 字）。",
    not_found: "找不到這筆資料，可能已被刪除，請重新整理。"
};

export function describeApplicationError(cause: unknown): string {
    if (cause instanceof ApiError && messages[cause.code]) return messages[cause.code];
    return describeError(cause);
}

/** Wraps an action for useAction().run so its error line reads in Chinese. */
export async function translateApplicationErrors<T>(action: () => Promise<T>): Promise<T> {
    try {
        return await action();
    } catch (cause) {
        if (cause instanceof ApiError && messages[cause.code]) {
            throw new ApiError(cause.status, cause.code, messages[cause.code]);
        }
        throw cause;
    }
}
