import { identityTypeLabels } from "./api/profile";

/** Article author_type / admission_outcome are free text (e.g. 「特選錄取生」「正取」),
 * but older data may hold an English code; only those codes are translated. */
const authorTypeLabels: Record<string, string> = identityTypeLabels;

const admissionOutcomeLabels: Record<string, string> = {
    admitted: "正取",
    waitlisted: "備取",
    rejected: "未錄取",
    pending: "尚未放榜"
};

function storedLabel(labels: Record<string, string>, value?: string | null) {
    const text = value?.trim() ?? "";
    return Object.hasOwn(labels, text) ? labels[text] : text;
}

export const authorTypeLabel = (value?: string | null) => storedLabel(authorTypeLabels, value);

export const admissionOutcomeLabel = (value?: string | null) =>
    storedLabel(admissionOutcomeLabels, value);
