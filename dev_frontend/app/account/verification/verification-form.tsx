"use client";

import { useMemo, useState, type FormEvent } from "react";
import Button from "../../components/button";
import Field, { FieldGroup } from "../../components/field";
import FileUpload from "../../components/file-upload";
import Select from "../../components/select";
import { ErrorText } from "../../components/status";
import { ToggleChipGroup } from "../../components/toggle-chip";
import { describeError } from "../../lib/describe-error";
import {
    listAccountSchoolDirectory,
    type AccountSchoolDirectoryEntry
} from "../../lib/api/school-directory";
import {
    VERIFICATION_DOCUMENT_ACCEPT,
    VERIFICATION_DOCUMENT_MAX_BYTES,
    submitDocumentVerification,
    type VerificationDocumentType,
    type VerificationIdentityType,
    type VerificationRequestWithDetails
} from "../../lib/api/verification";
import { getCurrentAcademicYear } from "../../lib/api/admissions";
import { useAction, useResource } from "../../lib/use-resource";
import SchoolPicker, {
    findSchoolByCode,
    type SchoolDirectory,
    type SchoolOption
} from "../../components/school-picker";
import {
    academicFields,
    academicYearOptions,
    documentTypeOptionsFor,
    identityTypeOptions
} from "./verification-options";

type FieldName = "identity" | "document" | "school" | "year" | "fields" | "file";

const yearOptions = academicYearOptions();
const STUDENT_GRADES = [
    { label: "高三", offset: 0 },
    { label: "高二", offset: 1 },
    { label: "高一", offset: 2 }
] as const;
const fieldOptions = academicFields.map((field) => ({ value: field, label: field }));
const ALLOWED_EXTENSIONS = VERIFICATION_DOCUMENT_ACCEPT.split(",");
const loadSeniorHighSchools = (signal: AbortSignal) =>
    listAccountSchoolDirectory({ signal }).then(({ data }) =>
        data.filter((entry) => entry.is_active && entry.school_type === "senior_high")
    );
const loadCurrentYear = (signal: AbortSignal) =>
    getCurrentAcademicYear({ signal }).then(({ data }) => data.academic_year);

export default function VerificationForm({
    schools,
    initial,
    replacing,
    onSubmitted,
    onCancel
}: {
    schools: SchoolDirectory;
    /** Prefills the form, e.g. when changing or renewing a submission. */
    initial?: VerificationRequestWithDetails;
    /** A pending request this submission supersedes; withdrawn first. */
    replacing?: string;
    onSubmitted: () => void;
    onCancel?: () => void;
}) {
    const { state: seniorHighSchoolState } = useResource(loadSeniorHighSchools);
    const seniorHighSchools = useMemo(
        () => (seniorHighSchoolState.status === "ready" ? seniorHighSchoolState.data : []),
        [seniorHighSchoolState]
    );
    const [identityType, setIdentityType] = useState<VerificationIdentityType | "">(
        initial?.identity_type ?? ""
    );
    const [documentType, setDocumentType] = useState<VerificationDocumentType | "">(
        initial?.document_type ?? ""
    );
    const [schoolCode, setSchoolCode] = useState(() =>
        initial?.identity_type === "student"
            ? null
            : (findSchoolByCode(schools.schools, initial?.school_code)?.school_code ?? null)
    );
    const [schoolDirectoryId, setSchoolDirectoryId] = useState(() =>
        initial?.identity_type === "student" ? (initial.school_directory_id ?? null) : null
    );
    const [schoolName, setSchoolName] = useState(() =>
        initial?.identity_type === "student"
            ? initial.school_directory_id
                ? (initial.school_name ?? "")
                : ""
            : (findSchoolByCode(schools.schools, initial?.school_code)?.school_name ?? "")
    );
    const [academicYear, setAcademicYear] = useState(initial ? String(initial.academic_year) : "");
    const [fields, setFields] = useState<string[]>(initial?.academic_fields ?? []);
    const [file, setFile] = useState<File | null>(null);
    const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
    const { pending, error: submitError, run } = useAction();
    const submitting = pending !== null;
    const isCurrentStudent = identityType === "student";
    const { state: currentYearState } = useResource(loadCurrentYear);
    const currentYear = currentYearState.status === "ready" ? currentYearState.data : null;
    // 應屆 requests target the current year (高三) up to two years ahead
    // (高二 +1, 高一 +2); the backend enforces the same range.
    const studentYearOptions = currentYear
        ? STUDENT_GRADES.map((grade) => ({
              value: String(currentYear + grade.offset),
              label: `${grade.label}（${currentYear + grade.offset} 學年度特選）`
          }))
        : [];
    const effectiveYear = isCurrentStudent
        ? studentYearOptions.some((option) => option.value === academicYear)
            ? academicYear
            : currentYear
              ? String(currentYear)
              : ""
        : academicYear;
    const isStudentIdentity = identityType === "student" || identityType === "senior";
    const documentOptions = documentTypeOptionsFor(identityType);
    const schoolLabel = isCurrentStudent
        ? "高中職就讀學校"
        : isStudentIdentity
          ? "錄取學校"
          : "關聯學校";
    const yearLabel = isStudentIdentity ? "特選學年度" : "關聯學年度";
    const schoolOptions = useMemo<SchoolOption[]>(
        () =>
            isCurrentStudent
                ? seniorHighSchools.map((school: AccountSchoolDirectoryEntry) => ({
                      id: school.id,
                      name: school.name,
                      category: "高中職" as const
                  }))
                : (schools.schools ?? []).map((school) => ({
                      id: school.school_code,
                      code: school.school_code,
                      name: school.school_name,
                      category: "大專院校" as const
                  })),
        [isCurrentStudent, schools.schools, seniorHighSchools]
    );

    function handleFile(selected: File) {
        const extension = `.${selected.name.split(".").pop()?.toLowerCase()}`;
        let error: string | undefined;
        if (!ALLOWED_EXTENSIONS.includes(extension)) error = "請上傳 PDF、PNG 或 JPG 檔案。";
        else if (selected.size > VERIFICATION_DOCUMENT_MAX_BYTES) error = "檔案需小於 50 MB。";
        setErrors((current) => ({ ...current, file: error }));
        setFile(error ? null : selected);
    }

    async function handleSubmit(event: FormEvent) {
        event.preventDefault();
        const selectedSeniorHighSchool = isCurrentStudent
            ? seniorHighSchools.find((school) => school.id === schoolDirectoryId)
            : undefined;
        const selectedUniversity = isCurrentStudent
            ? undefined
            : findSchoolByCode(schools.schools, schoolCode ?? undefined);
        const schoolSelected = isCurrentStudent
            ? Boolean(selectedSeniorHighSchool)
            : Boolean(selectedUniversity);
        const next: Partial<Record<FieldName, string>> = {
            identity: identityType ? undefined : "請選擇申請的身分別。",
            document: documentType ? undefined : "請選擇文件類別。",
            school: schoolSelected ? undefined : "請從清單中選擇學校。",
            year: effectiveYear
                ? undefined
                : isCurrentStudent
                  ? "目前學年度載入失敗，請稍後重試。"
                  : "請選擇學年度。",
            fields: fields.length || !isStudentIdentity ? undefined : "請至少選擇一個學群。",
            file: file ? undefined : (errors.file ?? "請上傳證明文件。")
        };
        setErrors(next);
        if (Object.values(next).some(Boolean) || !schoolSelected || !file) return;

        const ok = await run(() =>
            submitDocumentVerification(
                {
                    academic_year: Number(effectiveYear),
                    ...(isCurrentStudent
                        ? { school_directory_id: selectedSeniorHighSchool!.id }
                        : { school_code: selectedUniversity!.school_code }),
                    identity_type: identityType as VerificationIdentityType,
                    document_type: documentType as VerificationDocumentType,
                    academic_fields: fields
                },
                file,
                replacing
            )
        );
        if (ok) onSubmitted();
    }

    return (
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
            <div className="grid gap-6 md:grid-cols-2">
                <Field label="申請的身分別" required error={errors.identity}>
                    <Select
                        options={identityTypeOptions}
                        placeholder="請選擇"
                        value={identityType}
                        onChange={(event) => {
                            setIdentityType(event.target.value as VerificationIdentityType | "");
                            setDocumentType("");
                            setSchoolCode(null);
                            setSchoolDirectoryId(null);
                            setSchoolName("");
                            setErrors((current) => ({
                                ...current,
                                document: undefined,
                                school: undefined
                            }));
                        }}
                    />
                </Field>
                <Field label="提交文件類別" required error={errors.document}>
                    <Select
                        options={documentOptions}
                        placeholder="請選擇"
                        value={documentType}
                        onChange={(event) =>
                            setDocumentType(event.target.value as VerificationDocumentType | "")
                        }
                    />
                </Field>
                <Field
                    label={schoolLabel}
                    required
                    hint={
                        isCurrentStudent
                            ? "請填目前就讀的高中職；錄取學校會在屆別轉換時交叉確認後整理。"
                            : isStudentIdentity
                              ? "請選擇您的錄取學校。"
                              : "請選擇與您申請身分相關的特選生就讀學校。"
                    }
                    error={
                        errors.school ??
                        (isCurrentStudent
                            ? seniorHighSchoolState.status === "error"
                                ? `高中職清單載入失敗：${describeError(seniorHighSchoolState.error)}`
                                : undefined
                            : schools.error
                              ? `學校清單載入失敗：${schools.error}`
                              : undefined)
                    }
                >
                    <SchoolPicker
                        options={schoolOptions}
                        value={schoolName}
                        selectedId={isCurrentStudent ? schoolDirectoryId : schoolCode}
                        onChange={(name) => {
                            setSchoolName(name);
                            setSchoolCode(null);
                            setSchoolDirectoryId(null);
                            setErrors((current) => ({ ...current, school: undefined }));
                        }}
                        onSelect={(option) => {
                            setSchoolName(option.name);
                            setSchoolCode(isCurrentStudent ? null : (option.code ?? null));
                            setSchoolDirectoryId(isCurrentStudent ? option.id : null);
                            setErrors((current) => ({ ...current, school: undefined }));
                        }}
                        disabled={
                            isCurrentStudent
                                ? seniorHighSchoolState.status !== "ready"
                                : !schools.schools
                        }
                    />
                </Field>
                <Field
                    label={yearLabel}
                    required
                    hint={
                        isCurrentStudent
                            ? "依目前年級選擇：高三申請本學年度，高二、高一可提前申請之後的學年度。"
                            : undefined
                    }
                    error={errors.year}
                >
                    {isCurrentStudent ? (
                        <Select
                            options={studentYearOptions}
                            placeholder={
                                currentYearState.status === "loading" ? "載入中…" : "請選擇"
                            }
                            value={effectiveYear}
                            onChange={(event) => setAcademicYear(event.target.value)}
                            disabled={!currentYear}
                        />
                    ) : (
                        <Select
                            options={yearOptions}
                            placeholder="請選擇"
                            value={academicYear}
                            onChange={(event) => setAcademicYear(event.target.value)}
                        />
                    )}
                </Field>
            </div>

            <FieldGroup
                label={isStudentIdentity ? "學群" : "關聯學群"}
                note={isStudentIdentity ? "（可複選）" : "（可複選，選填）"}
                required={isStudentIdentity}
                error={errors.fields}
            >
                <ToggleChipGroup options={fieldOptions} value={fields} onValueChange={setFields} />
            </FieldGroup>

            <Field
                label="證明文件"
                required
                hint={verificationFileHint(identityType)}
                error={errors.file}
            >
                <FileUpload
                    accept={VERIFICATION_DOCUMENT_ACCEPT}
                    onFileSelected={handleFile}
                    fileName={file?.name}
                    disabled={submitting}
                />
            </Field>

            <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" disabled={submitting}>
                    {submitting ? "提交中…" : "提交審核"}
                </Button>
                {onCancel && (
                    <Button
                        type="button"
                        variant="secondary"
                        disabled={submitting}
                        onClick={onCancel}
                    >
                        取消
                    </Button>
                )}
                <ErrorText>{submitError}</ErrorText>
            </div>
        </form>
    );
}

function verificationFileHint(identityType: VerificationIdentityType | "") {
    if (!identityType) return "PDF、PNG 或 JPG，50 MB 以內。請確認文件能清楚證明您申請的身分。";
    const proof: Record<VerificationIdentityType, string> = {
        student: "請上傳可辨識姓名的學生證或錄取通知。",
        senior: "請上傳能證明曾經錄取或就讀特選的資料。",
        parent: "請上傳能證明您與特選生親子或監護關係的資料。",
        educator: "請上傳能證明您任職或輔導特選生的資料。"
    };
    return `PDF、PNG 或 JPG，50 MB 以內。${proof[identityType]}`;
}
