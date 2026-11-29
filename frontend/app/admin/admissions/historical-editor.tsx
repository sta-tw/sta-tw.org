import {
    useEffect,
    useRef,
    useState,
    type Dispatch,
    type ReactNode,
    type SetStateAction
} from "react";
import { Dialog } from "radix-ui";
import { Loader2, Plus } from "lucide-react";
import { twMerge } from "tailwind-merge";
import Button from "../../components/button";
import Field from "../../components/field";
import { Input, Textarea } from "../../components/input";
import { EmptyState, ErrorText, StatusBadge, type BadgeTone } from "../../components/status";
import type { AdminAdmissionProgram, ProgramReviewStatus } from "../../lib/api/admissions";

export type HistoricalYearEdit = {
    admission_quota: string;
    applicant_count: string;
    admitted_count: string;
    waitlisted_count: string;
    promoted_count: string;
    notes: string;
};

type HistoricalEditorProps = {
    program: AdminAdmissionProgram;
    years: AdminAdmissionProgram[] | null;
    adding: boolean;
    setAdding: Dispatch<SetStateAction<boolean>>;
    newYear: string;
    setNewYear: Dispatch<SetStateAction<string>>;
    admissionQuota: string;
    setAdmissionQuota: Dispatch<SetStateAction<string>>;
    applicantCount: string;
    setApplicantCount: Dispatch<SetStateAction<string>>;
    admittedCount: string;
    setAdmittedCount: Dispatch<SetStateAction<string>>;
    waitlistedCount: string;
    setWaitlistedCount: Dispatch<SetStateAction<string>>;
    promotedCount: string;
    setPromotedCount: Dispatch<SetStateAction<string>>;
    notesInput: string;
    setNotesInput: Dispatch<SetStateAction<string>>;
    pending: boolean;
    error: string | null;
    rowEdits: Record<string, HistoricalYearEdit>;
    setRowEdits: Dispatch<SetStateAction<Record<string, HistoricalYearEdit>>>;
    savingRows: Set<string>;
    rowError: string | null;
    deleteTarget: AdminAdmissionProgram | null;
    setDeleteTarget: Dispatch<SetStateAction<AdminAdmissionProgram | null>>;
    deleteReason: string;
    setDeleteReason: Dispatch<SetStateAction<string>>;
    deletingYear: boolean;
    deleteError: string | null;
    setDeleteError: Dispatch<SetStateAction<string | null>>;
    programStatusLabel: Record<ProgramReviewStatus, string>;
    submitNewYear: () => Promise<void>;
    saveRow: (entry: AdminAdmissionProgram, edit: HistoricalYearEdit) => Promise<void>;
    removeHistoricalYear: () => Promise<void>;
};

export default function HistoricalEditor({
    program,
    years,
    adding,
    setAdding,
    newYear,
    setNewYear,
    admissionQuota,
    setAdmissionQuota,
    applicantCount,
    setApplicantCount,
    admittedCount,
    setAdmittedCount,
    waitlistedCount,
    setWaitlistedCount,
    promotedCount,
    setPromotedCount,
    notesInput,
    setNotesInput,
    pending,
    error,
    rowEdits,
    setRowEdits,
    savingRows,
    rowError,
    deleteTarget,
    setDeleteTarget,
    deleteReason,
    setDeleteReason,
    deletingYear,
    deleteError,
    setDeleteError,
    programStatusLabel,
    submitNewYear,
    saveRow,
    removeHistoricalYear
}: HistoricalEditorProps) {
    const [rowSaveStatuses, setRowSaveStatuses] = useState<
        Record<string, "saved" | "dirty" | "saving" | "error">
    >({});
    const latestEditsRef = useRef(rowEdits);
    const versionsRef = useRef<Record<string, number>>({});
    const savedVersionsRef = useRef<Record<string, number>>({});
    const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
    const savePromisesRef = useRef<Record<string, Promise<boolean>>>({});
    const saveRowRef = useRef(saveRow);
    const mountedRef = useRef(true);
    const flushAllRowsRef = useRef<() => Promise<boolean>>(async () => true);
    // eslint-disable-next-line react-hooks/refs
    latestEditsRef.current = rowEdits;
    // eslint-disable-next-line react-hooks/refs
    saveRowRef.current = saveRow;

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            void flushAllRowsRef.current();
        };
    }, []);

    function setRowSaveStatus(identifier: string, status: "saved" | "dirty" | "saving" | "error") {
        if (!mountedRef.current) return;
        setRowSaveStatuses((current) => ({ ...current, [identifier]: status }));
    }

    function flushRow(entry: AdminAdmissionProgram): Promise<boolean> {
        const identifier = entry.program_identifier;
        if (timersRef.current[identifier]) {
            clearTimeout(timersRef.current[identifier]);
            delete timersRef.current[identifier];
        }
        const active = savePromisesRef.current[identifier];
        if (active) return active;

        const operation = (async () => {
            while (
                (savedVersionsRef.current[identifier] ?? 0) < (versionsRef.current[identifier] ?? 0)
            ) {
                const version = versionsRef.current[identifier] ?? 0;
                const edit = latestEditsRef.current[identifier];
                if (!edit) return true;
                setRowSaveStatus(identifier, "saving");
                try {
                    await saveRowRef.current(entry, edit);
                    savedVersionsRef.current[identifier] = version;
                    if (version === versionsRef.current[identifier]) {
                        setRowSaveStatus(identifier, "saved");
                        return true;
                    }
                } catch {
                    if (version !== versionsRef.current[identifier]) continue;
                    setRowSaveStatus(identifier, "error");
                    return false;
                }
            }
            return true;
        })();
        savePromisesRef.current[identifier] = operation;
        void operation.finally(() => {
            if (savePromisesRef.current[identifier] === operation) {
                delete savePromisesRef.current[identifier];
            }
        });
        return operation;
    }

    function updateRowField(
        entry: AdminAdmissionProgram,
        field: keyof HistoricalYearEdit,
        value: string
    ) {
        const identifier = entry.program_identifier;
        const current = latestEditsRef.current[identifier] ?? rowEdits[identifier];
        if (!current) return;
        const next = { ...current, [field]: value };
        latestEditsRef.current = { ...latestEditsRef.current, [identifier]: next };
        setRowEdits((previous) => ({
            ...previous,
            [identifier]: { ...(previous[identifier] ?? current), [field]: value }
        }));
        versionsRef.current[identifier] = (versionsRef.current[identifier] ?? 0) + 1;
        setRowSaveStatus(identifier, "dirty");
        if (timersRef.current[identifier]) clearTimeout(timersRef.current[identifier]);
        timersRef.current[identifier] = setTimeout(() => {
            delete timersRef.current[identifier];
            void flushRow(entry);
        }, 700);
    }

    async function flushAllRows(targetYears = years): Promise<boolean> {
        const results = await Promise.all((targetYears ?? []).map((entry) => flushRow(entry)));
        return results.every(Boolean);
    }
    // eslint-disable-next-line react-hooks/refs
    flushAllRowsRef.current = flushAllRows;

    async function openDeleteAfterSave(entry: AdminAdmissionProgram) {
        if (!(await flushAllRows())) return;
        setDeleteTarget(entry);
        setDeleteReason("");
        setDeleteError(null);
    }

    async function createYearAfterSave() {
        if (await flushAllRows()) await submitNewYear();
    }

    function rowStatusText(identifier: string) {
        const status = rowSaveStatuses[identifier];
        return status === "dirty"
            ? "待儲存"
            : status === "saving"
              ? "儲存中…"
              : status === "error"
                ? "儲存失敗，修改後重試"
                : "已儲存";
    }

    const rowFields: { key: Exclude<keyof HistoricalYearEdit, "notes">; label: string }[] = [
        { key: "admission_quota", label: "招生人數" },
        { key: "applicant_count", label: "報名人數" },
        { key: "admitted_count", label: "正取人數" },
        { key: "waitlisted_count", label: "備取人數" },
        { key: "promoted_count", label: "最終遞補人數" }
    ];

    return (
        <div className="border-t border-ink/10 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h4 className="font-sans text-base font-medium text-ink">各年度招生資料</h4>
                <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setAdding((value) => !value)}
                    className="gap-2"
                >
                    {adding ? null : <Plus aria-hidden className="size-4" />}
                    {adding ? "取消新增" : "新增學年度"}
                </Button>
            </div>
            <p className="mt-1 font-sans text-sm leading-6 text-copy-muted">
                依「學校代碼＋科系代碼」歸類，同一個科系每學年度各一筆。後台可先建立及維護各年度資料；前台只會把已上架且早於目前最新學年度的資料列入歷屆，切換到下一年度後，前一年度才會顯示。統計欄位缺值時預填「待統計」，已有資料會保留。
            </p>
            <p className="mt-1 font-sans text-sm leading-6 text-copy-muted">
                招生人數與人數統計欄位皆為自由文字，可依來源資料填寫。
            </p>

            {adding ? (
                <div className="mt-3 rounded-[var(--radius-control)] bg-ink/[0.03] p-4">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7">
                        <CompactField label="學年度">
                            <Input
                                compact
                                value={newYear}
                                onChange={(event) => setNewYear(event.target.value)}
                                placeholder="例如：114"
                            />
                        </CompactField>
                        <CompactField label="招生人數">
                            <Input
                                compact
                                type="text"
                                value={admissionQuota}
                                onChange={(event) => setAdmissionQuota(event.target.value)}
                                placeholder={String(program.admission_quota)}
                            />
                        </CompactField>
                        <CompactField label="報名人數">
                            <Input
                                compact
                                type="text"
                                inputMode="text"
                                value={applicantCount}
                                onChange={(event) => setApplicantCount(event.target.value)}
                            />
                        </CompactField>
                        <CompactField label="正取人數">
                            <Input
                                compact
                                type="text"
                                inputMode="text"
                                value={admittedCount}
                                onChange={(event) => setAdmittedCount(event.target.value)}
                            />
                        </CompactField>
                        <CompactField label="備取人數">
                            <Input
                                compact
                                type="text"
                                inputMode="text"
                                value={waitlistedCount}
                                onChange={(event) => setWaitlistedCount(event.target.value)}
                            />
                        </CompactField>
                        <CompactField label="最終遞補人數">
                            <Input
                                compact
                                type="text"
                                inputMode="text"
                                value={promotedCount}
                                onChange={(event) => setPromotedCount(event.target.value)}
                            />
                        </CompactField>
                        <CompactField label="備註">
                            <Input
                                compact
                                value={notesInput}
                                onChange={(event) => setNotesInput(event.target.value)}
                            />
                        </CompactField>
                    </div>
                    <Button
                        type="button"
                        size="sm"
                        onClick={() => void createYearAfterSave()}
                        disabled={pending}
                        className="mt-3 gap-2"
                    >
                        {pending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
                        {pending ? "建立中…" : "建立"}
                    </Button>
                </div>
            ) : null}
            {error ? (
                <div className="mt-2">
                    <ErrorText>{error}</ErrorText>
                </div>
            ) : null}

            {years === null ? (
                <p className="mt-3 font-sans text-sm text-copy-muted">載入中…</p>
            ) : years.length === 0 ? (
                <div className="mt-3">
                    <EmptyState compact title="目前沒有任何學年度資料。" />
                </div>
            ) : (
                <div className="mt-3">
                    {rowError ? (
                        <div className="mb-2">
                            <ErrorText>{rowError}</ErrorText>
                        </div>
                    ) : null}
                    <div className="overflow-x-auto md:rounded-[var(--radius-control)] md:border md:border-ink/10">
                        <table className="block w-full border-collapse text-left font-sans text-sm md:table">
                            <thead className="hidden text-copy-muted md:table-header-group">
                                <tr className="border-b border-ink/10">
                                    <th className="px-3 py-2 font-medium">學年度</th>
                                    {rowFields.map((field) => (
                                        <th key={field.key} className="px-3 py-2 font-medium">
                                            {field.label}
                                        </th>
                                    ))}
                                    <th className="px-3 py-2 font-medium">備註</th>
                                    <th className="px-3 py-2 font-medium">狀態</th>
                                    <th className="px-3 py-2 font-medium">自動儲存／操作</th>
                                </tr>
                            </thead>
                            <tbody className="flex flex-col gap-3 text-ink md:table-row-group md:divide-y md:divide-ink/10">
                                {years.map((entry) => {
                                    const edit = rowEdits[entry.program_identifier];
                                    if (!edit) return null;
                                    const saveStatus = rowSaveStatuses[entry.program_identifier];
                                    return (
                                        <tr
                                            key={entry.program_identifier}
                                            className="grid grid-cols-2 gap-3 rounded-[var(--radius-control)] bg-ink/[0.03] p-4 sm:grid-cols-3 md:table-row md:rounded-none md:bg-transparent md:p-0"
                                        >
                                            <td className="col-span-full flex items-center justify-between gap-3 md:table-cell md:px-3 md:py-2 md:whitespace-nowrap">
                                                <span className="font-medium">
                                                    {entry.academic_year}
                                                    <span className="md:hidden"> 學年度</span>
                                                </span>
                                                <StatusBadge
                                                    size="sm"
                                                    tone={reviewStatusTone(entry.review_status)}
                                                    className="md:hidden"
                                                >
                                                    {programStatusLabel[entry.review_status] ??
                                                        entry.review_status}
                                                </StatusBadge>
                                            </td>
                                            {rowFields.map((field) => (
                                                <td key={field.key} className="md:px-3 md:py-2">
                                                    <CellLabel>{field.label}</CellLabel>
                                                    <Input
                                                        compact
                                                        type="text"
                                                        inputMode="text"
                                                        aria-label={`${entry.academic_year} 學年度${field.label}`}
                                                        className="md:w-20"
                                                        value={edit[field.key]}
                                                        onChange={(event) =>
                                                            updateRowField(
                                                                entry,
                                                                field.key,
                                                                event.target.value
                                                            )
                                                        }
                                                        onBlur={() => void flushRow(entry)}
                                                    />
                                                </td>
                                            ))}
                                            <td className="col-span-full md:px-3 md:py-2">
                                                <CellLabel>備註</CellLabel>
                                                <Input
                                                    compact
                                                    aria-label={`${entry.academic_year} 學年度備註`}
                                                    className="md:w-36"
                                                    value={edit.notes}
                                                    onChange={(event) =>
                                                        updateRowField(
                                                            entry,
                                                            "notes",
                                                            event.target.value
                                                        )
                                                    }
                                                    onBlur={() => void flushRow(entry)}
                                                />
                                            </td>
                                            <td className="hidden md:table-cell md:px-3 md:py-2">
                                                <StatusBadge
                                                    size="sm"
                                                    tone={reviewStatusTone(entry.review_status)}
                                                >
                                                    {programStatusLabel[entry.review_status] ??
                                                        entry.review_status}
                                                </StatusBadge>
                                            </td>
                                            <td className="col-span-full md:px-3 md:py-2">
                                                <div className="flex items-center justify-between gap-3 md:justify-start md:whitespace-nowrap">
                                                    <span
                                                        role={
                                                            saveStatus === "error"
                                                                ? "alert"
                                                                : "status"
                                                        }
                                                        className={twMerge(
                                                            "font-sans text-sm text-copy-muted md:order-last",
                                                            saveStatus === "error" && "text-danger"
                                                        )}
                                                    >
                                                        {rowStatusText(entry.program_identifier)}
                                                    </span>
                                                    <Button
                                                        type="button"
                                                        variant="danger"
                                                        size="sm"
                                                        onClick={() =>
                                                            void openDeleteAfterSave(entry)
                                                        }
                                                        disabled={
                                                            savingRows.size > 0 || deletingYear
                                                        }
                                                    >
                                                        移除
                                                    </Button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
            <Dialog.Root
                open={deleteTarget !== null}
                onOpenChange={(open) => {
                    if (!open && !deletingYear) {
                        setDeleteTarget(null);
                        setDeleteReason("");
                        setDeleteError(null);
                    }
                }}
            >
                <Dialog.Portal>
                    <Dialog.Overlay className="fixed inset-0 z-[80] bg-ink/40" />
                    <Dialog.Content className="fixed top-1/2 left-1/2 z-[90] flex max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-[var(--radius-panel)] bg-surface p-6 shadow-[var(--shadow-card)] sm:p-7">
                        <Dialog.Title className="font-sans text-xl font-medium text-ink">
                            移除歷史招生資料
                        </Dialog.Title>
                        <Dialog.Description className="font-sans text-base leading-relaxed text-copy-muted">
                            {deleteTarget
                                ? `確定移除 ${deleteTarget.academic_year} 學年度「${deleteTarget.school_name}・${deleteTarget.admission_program_name}」（${deleteTarget.program_identifier}）？此操作會刪除該年度招生資料及其考試項目、招生時程，管理紀錄仍會保留。若已有報名或放榜資料引用此校系，系統會拒絕移除。`
                                : "此操作會移除該年度招生資料。"}
                        </Dialog.Description>
                        <Field label="移除原因" required error={deleteError}>
                            <Textarea
                                className="min-h-20 px-3 py-2 text-sm leading-6"
                                value={deleteReason}
                                onChange={(event) => setDeleteReason(event.target.value)}
                                maxLength={2000}
                                placeholder="例如：學年度輸入錯誤，應為 116"
                                disabled={deletingYear}
                            />
                        </Field>
                        <div className="mt-1 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                            <Button
                                type="button"
                                variant="secondary"
                                size="base"
                                onClick={() => setDeleteTarget(null)}
                                disabled={deletingYear}
                            >
                                取消
                            </Button>
                            <Button
                                type="button"
                                variant="danger"
                                size="base"
                                onClick={() => void removeHistoricalYear()}
                                disabled={deletingYear || !deleteReason.trim()}
                            >
                                {deletingYear ? "移除中…" : "確認移除"}
                            </Button>
                        </div>
                    </Dialog.Content>
                </Dialog.Portal>
            </Dialog.Root>
        </div>
    );
}

function reviewStatusTone(status: ProgramReviewStatus): BadgeTone {
    if (status === "published" || status === "approved") return "success";
    if (status === "pending") return "pending";
    if (status === "rejected") return "danger";
    return "neutral";
}

/** Field with the dense admin label size, for the 7-column add-year row. */
function CompactField({ label, children }: { label: string; children: ReactNode }) {
    return <Field label={<span className="text-sm">{label}</span>}>{children}</Field>;
}

/** Column label shown above each input on the stacked mobile layout. */
function CellLabel({ children }: { children: ReactNode }) {
    return (
        <span aria-hidden className="mb-1 block font-sans text-sm text-copy-muted md:hidden">
            {children}
        </span>
    );
}
