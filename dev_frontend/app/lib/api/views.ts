import { apiFetch } from "./client";

export type ViewTarget = "experience" | "portfolio";

/** POST /api/v1/experiences/{id}/views or /api/v1/portfolios/{id}/views —
 * 204. Counts one view per viewer; the backend ignores the author's own. */
export function recordView(target: ViewTarget, id: string) {
    const collection = target === "experience" ? "experiences" : "portfolios";
    return apiFetch<void>(`/api/v1/${collection}/${encodeURIComponent(id)}/views`, {
        method: "POST"
    });
}
