import { currentRocYear, rocYearOptions } from "../../lib/format";
import { identityTypeLabels } from "../../lib/api/profile";
import type {
    VerificationDocumentType,
    VerificationIdentityType
} from "../../lib/api/verification";

export const identityTypeOptions: { value: VerificationIdentityType; label: string }[] = (
    ["student", "senior", "parent", "educator"] as const
).map((value) => ({ value, label: identityTypeLabels[value] }));

const documentTypeLabels: Record<VerificationDocumentType, string> = {
    student_id: "學生證",
    admission_letter: "錄取通知",
    alumni_proof: "歷屆錄取或就讀證明",
    parent_relationship: "親子或監護關係證明",
    educator_credential: "任職或輔導身分證明",
    other: "其他可佐證文件"
};

const documentTypesByIdentity: Record<VerificationIdentityType, VerificationDocumentType[]> = {
    student: ["student_id", "admission_letter", "other"],
    senior: ["alumni_proof", "admission_letter", "other"],
    parent: ["parent_relationship", "other"],
    educator: ["educator_credential", "other"]
};

export function documentTypeOptionsFor(identityType: VerificationIdentityType | "") {
    return (
        identityType ? documentTypesByIdentity[identityType] : Object.keys(documentTypeLabels)
    ).map((value) => ({
        value: value as VerificationDocumentType,
        label: documentTypeLabels[value as VerificationDocumentType]
    }));
}

export function documentTypeLabelFor(
    identityType: VerificationIdentityType,
    documentType: VerificationDocumentType
) {
    return documentTypesByIdentity[identityType].includes(documentType)
        ? documentTypeLabels[documentType]
        : undefined;
}

export const academicFields = [
    "資訊學群",
    "工程學群",
    "數理化學群",
    "醫藥衛生學群",
    "生命科學學群",
    "生物資源學群",
    "地球與環境學群",
    "建築與設計學群",
    "藝術學群",
    "社會與心理學群",
    "大眾傳播學群",
    "外語學群",
    "文史哲學群",
    "教育學群",
    "法政學群",
    "管理學群",
    "財經學群",
    "遊憩與運動學群",
    "跨域／不分系"
] as const;

/** Includes historic admissions years for alumni and family or educator links. */
export function academicYearOptions(now = new Date()) {
    const rocYear = currentRocYear(now);
    return rocYearOptions({ from: 104, to: rocYear + 1, suffix: " 學年度" });
}
