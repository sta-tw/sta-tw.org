"use client";

import { useId, useState, type FormEvent } from "react";
import Button from "../../components/button";
import Field, { FieldGroup } from "../../components/field";
import FileUpload from "../../components/file-upload";
import { Input } from "../../components/input";
import Select from "../../components/select";
import { ErrorText } from "../../components/status";
import { ToggleChipGroup } from "../../components/toggle-chip";
import {
    VERIFICATION_DOCUMENT_ACCEPT,
    VERIFICATION_DOCUMENT_MAX_BYTES,
    submitDocumentVerification,
    type VerificationDocumentType,
    type VerificationIdentityType,
    type VerificationRequestWithDetails
} from "../../lib/api/verification";
import {
    listAccountSchoolDirectory,
    type AccountSchoolDirectoryEntry
} from "../../lib/api/school-directory";
import { getCurrentAcademicYear } from "../../lib/api/admissions";
import { useAction, useResource } from "../../lib/use-resource";
import SchoolPicker, {
    findSchoolByCode,
    findSchoolByName,
    type SchoolDirectory
} from "../../components/school-picker";
import {
    academicFields,
    academicYearOptions,
    documentTypeOptions,
    identityTypeOptions
} from "./verification-options";

type FieldName = "identity" | "document" | "school" | "year" | "fields" | "file";

const yearOptions = academicYearOptions();
const fieldOptions = academicFields.map((field) => ({ value: field, label: field }));
const ALLOWED_EXTENSIONS = VERIFICATION_DOCUMENT_ACCEPT.split(",");
const loadAccountSchools = (signal: AbortSignal) =>
    listAccountSchoolDirectory({ signal }).then(({ data }) => data);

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
    const [identityType, setIdentityType] = useState(initial?.identity_type ?? "");
    const [documentType, setDocumentType] = useState(initial?.document_type ?? "");
    const [schoolName, setSchoolName] = useState(
        () => findSchoolByCode(schools.schools, initial?.school_code)?.school_name ?? ""
    );
    const [schoolDirectoryID, setSchoolDirectoryID] = useState(initial?.school_directory_id ?? "");
    const [academicYear, setAcademicYear] = useState(initial ? String(initial.academic_year) : "");
    const [fields, setFields] = useState<string[]>(initial?.academic_fields ?? []);
    const [file, setFile] = useState<File | null>(null);
    const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
    const { pending, error: submitError, run } = useAction();
    const submitting = pending !== null;
    const { state: accountSchoolsState } = useResource(loadAccountSchools);
    const accountSchools = accountSchoolsState.status === "ready" ? accountSchoolsState.data : [];
    const seniorHighs = accountSchools.filter(
        (entry: AccountSchoolDirectoryEntry) =>
            entry.is_active && entry.school_type === "senior_high"
    );
    const currentSchool = seniorHighs.find((school) => school.id === schoolDirectoryID);
    const [studentSchoolName, setStudentSchoolName] = useState("");
    const studentSchoolText = studentSchoolName || currentSchool?.name || "";
    const seniorHighListID = useId();
    const { state: currentYearState } = useResource(loadCurrentYear);
    const currentYear = currentYearState.status === "ready" ? currentYearState.data : null;
    const isStudent = identityType === "student";
    const effectiveYear = isStudent ? (currentYear ? String(currentYear) : "") : academicYear;

    function pickStudentSchool(name: string) {
        setStudentSchoolName(name);
        const match = seniorHighs.find((school) => school.name === name.trim());
        setSchoolDirectoryID(match?.id ?? "");
    }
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
        const school = findSchoolByName(schools.schools, schoolName);
        const next: Partial<Record<FieldName, string>> = {
            identity: identityType ? undefined : "請選擇申請的身分別。",
            document: documentType ? undefined : "請選擇文件類別。",
            school:
                identityType === "student"
                    ? currentSchool
                        ? undefined
                        : "請從學校名錄選擇目前就讀的高中職。"
                    : school
                      ? undefined
                      : "請從清單中選擇錄取學校。",
            year: effectiveYear
                ? undefined
                : isStudent
                  ? "目前學年度載入失敗，請稍後重試。"
                  : "請選擇學年度。",
            fields: fields.length ? undefined : "請至少選擇一個學群。",
            file: file ? undefined : (errors.file ?? "請上傳證明文件。")
        };
        setErrors(next);
        if (Object.values(next).some(Boolean) || (!isStudent && !school) || !file) return;

        const ok = await run(() =>
            submitDocumentVerification(
                {
                    academic_year: Number(effectiveYear),
                    ...(identityType === "student"
                        ? { school_directory_id: schoolDirectoryID }
                        : { school_code: school!.school_code }),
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
                        onChange={(event) => setIdentityType(event.target.value)}
                    />
                </Field>
                <Field label="提交文件類別" required error={errors.document}>
                    <Select
                        options={documentTypeOptions}
                        placeholder="請選擇"
                        value={documentType}
                        onChange={(event) => setDocumentType(event.target.value)}
                    />
                </Field>
                <Field
                    label={identityType === "student" ? "目前就讀高中職" : "錄取學校"}
                    required
                    error={
                        errors.school ??
                        (identityType === "student"
                            ? accountSchoolsState.status === "error"
                                ? "學校名錄載入失敗，請稍後重試。"
                                : undefined
                            : schools.error
                              ? `學校清單載入失敗：${schools.error}`
                              : undefined)
                    }
                >
                    {identityType === "student" ? (
                        <>
                            <Input
                                list={seniorHighListID}
                                value={studentSchoolText}
                                onChange={(event) => pickStudentSchool(event.target.value)}
                                placeholder={
                                    accountSchoolsState.status === "loading"
                                        ? "正在載入學校名錄…"
                                        : "輸入關鍵字搜尋高中職"
                                }
                                autoComplete="off"
                                disabled={accountSchoolsState.status !== "ready"}
                            />
                            <datalist id={seniorHighListID}>
                                {seniorHighs.map((entry) => (
                                    <option key={entry.id} value={entry.name} />
                                ))}
                            </datalist>
                        </>
                    ) : (
                        <SchoolPicker
                            directory={schools}
                            value={schoolName}
                            onChange={setSchoolName}
                            disabled={!schools.schools}
                        />
                    )}
                </Field>
                <Field
                    label="學年度"
                    required
                    hint={isStudent ? "應屆特選生固定為目前學年度。" : undefined}
                    error={errors.year}
                >
                    {isStudent ? (
                        <Input
                            value={
                                currentYear
                                    ? `${currentYear} 學年度`
                                    : currentYearState.status === "loading"
                                      ? "載入中…"
                                      : ""
                            }
                            readOnly
                            disabled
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

            <FieldGroup label="學群" note="（可複選）" required error={errors.fields}>
                <ToggleChipGroup options={fieldOptions} value={fields} onValueChange={setFields} />
            </FieldGroup>

            <Field
                label="證明文件"
                required
                hint="PDF、PNG 或 JPG，50 MB 以內。請確認姓名、學校與身分資訊清晰可辨。"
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
