import {
    useEffect,
    useRef,
    useState,
    type Dispatch,
    type ReactNode,
    type SetStateAction
} from "react";
import { Dialog } from "radix-ui";
import { Loader2 } from "lucide-react";
import Button from "../../components/button";
import type { AdminAdmissionProgram, ProgramReviewStatus } from "../../lib/api/admissions";
import { inputClass } from "../admin-ui";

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

    return (
        <div className="border-t border-ink/10 pt-5">
            <div className="flex items-center justify-between gap-3">
                <h4 className="font-sans text-sm font-bold text-ink">各年度招生資料</h4>
                <button
                    type="button"
                    onClick={() => setAdding((value) => !value)}
                    className="font-sans text-xs font-bold text-ink underline underline-offset-2"
                >
                    {adding ? "取消新增" : "+ 新增學年度"}
                </button>
            </div>
            <p className="mt-1 font-sans text-xs leading-5 text-copy-muted">
                依「學校代碼＋科系代碼」歸類，同一個科系每學年度各一筆。後台可先建立及維護各年度資料；前台只會把已上架且早於目前最新學年度的資料列入歷屆，切換到下一年度後，前一年度才會顯示。統計欄位缺值時預填「待統計」，已有資料會保留。
            </p>
            <p className="mt-1 font-sans text-xs leading-5 text-copy-muted">
                招生人數與人數統計欄位皆為自由文字，可依來源資料填寫。
            </p>

            {adding ? (
                <div className="mt-3 rounded-[var(--radius-small)] bg-ink/[0.03] p-3">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7">
                        <Field label="學年度">
                            <input
                                className={`${inputClass} w-full`}
                                value={newYear}
                                onChange={(event) => setNewYear(event.target.value)}
                                placeholder="114"
                            />
                        </Field>
                        <Field label="招生人數">
                            <input
                                className={`${inputClass} w-full`}
                                type="text"
                                value={admissionQuota}
                                onChange={(event) => setAdmissionQuota(event.target.value)}
                                placeholder={String(program.admission_quota)}
                            />
                        </Field>
                        <Field label="報名人數">
                            <input
                                className={`${inputClass} w-full`}
                                type="text"
                                inputMode="text"
                                value={applicantCount}
                                onChange={(event) => setApplicantCount(event.target.value)}
                            />
                        </Field>
                        <Field label="正取人數">
                            <input
                                className={`${inputClass} w-full`}
                                type="text"
                                inputMode="text"
                                value={admittedCount}
                                onChange={(event) => setAdmittedCount(event.target.value)}
                            />
                        </Field>
                        <Field label="備取人數">
                            <input
                                className={`${inputClass} w-full`}
                                type="text"
                                inputMode="text"
                                value={waitlistedCount}
                                onChange={(event) => setWaitlistedCount(event.target.value)}
                            />
                        </Field>
                        <Field label="最終遞補人數">
                            <input
                                className={`${inputClass} w-full`}
                                type="text"
                                inputMode="text"
                                value={promotedCount}
                                onChange={(event) => setPromotedCount(event.target.value)}
                            />
                        </Field>
                        <Field label="備註">
                            <input
                                className={`${inputClass} w-full`}
                                value={notesInput}
                                onChange={(event) => setNotesInput(event.target.value)}
                            />
                        </Field>
                    </div>
                    <Button
                        type="button"
                        onClick={() => void createYearAfterSave()}
                        disabled={pending}
                        className="mt-3 h-10 gap-2 px-4 text-sm"
                    >
                        {pending ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null}
                        {pending ? "建立中…" : "建立"}
                    </Button>
                </div>
            ) : null}
            {error ? <p className="mt-2 font-sans text-sm text-red-600">{error}</p> : null}

            {years === null ? (
                <p className="mt-3 font-sans text-sm text-copy-muted">載入中…</p>
            ) : years.length === 0 ? (
                <p className="mt-3 font-sans text-sm text-copy-muted">目前沒有任何學年度資料。</p>
            ) : (
                <div className="mt-3 overflow-x-auto">
                    {rowError ? (
                        <p className="mb-2 font-sans text-sm text-red-600">{rowError}</p>
                    ) : null}
                    <table className="w-full min-w-[42rem] border-collapse text-left font-sans text-sm">
                        <thead className="text-copy-muted">
                            <tr className="border-b border-ink/10">
                                <th className="py-1.5 pr-3 font-medium">學年度</th>
                                <th className="py-1.5 pr-3 font-medium">招生人數</th>
                                <th className="py-1.5 pr-3 font-medium">報名人數</th>
                                <th className="py-1.5 pr-3 font-medium">正取人數</th>
                                <th className="py-1.5 pr-3 font-medium">備取人數</th>
                                <th className="py-1.5 pr-3 font-medium">最終遞補人數</th>
                                <th className="py-1.5 pr-3 font-medium">備註</th>
                                <th className="py-1.5 pr-3 font-medium">狀態</th>
                                <th className="py-1.5 pr-3 font-medium">自動儲存／操作</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-ink/10 text-ink/80">
                            {years.map((entry) => {
                                const edit = rowEdits[entry.program_identifier];
                                if (!edit) return null;
                                const rowInputClass = `${inputClass} w-[4.5rem]`;
                                return (
                                    <tr key={entry.program_identifier}>
                                        <td className="py-1.5 pr-3 whitespace-nowrap">
                                            {entry.academic_year}
                                        </td>
                                        <td className="py-1.5 pr-3">
                                            <input
                                                className={rowInputClass}
                                                type="text"
                                                value={edit.admission_quota}
                                                onChange={(event) =>
                                                    updateRowField(
                                                        entry,
                                                        "admission_quota",
                                                        event.target.value
                                                    )
                                                }
                                                onBlur={() => void flushRow(entry)}
                                            />
                                        </td>
                                        <td className="py-1.5 pr-3">
                                            <input
                                                className={rowInputClass}
                                                type="text"
                                                inputMode="text"
                                                value={edit.applicant_count}
                                                onChange={(event) =>
                                                    updateRowField(
                                                        entry,
                                                        "applicant_count",
                                                        event.target.value
                                                    )
                                                }
                                                onBlur={() => void flushRow(entry)}
                                            />
                                        </td>
                                        <td className="py-1.5 pr-3">
                                            <input
                                                className={rowInputClass}
                                                type="text"
                                                inputMode="text"
                                                value={edit.admitted_count}
                                                onChange={(event) =>
                                                    updateRowField(
                                                        entry,
                                                        "admitted_count",
                                                        event.target.value
                                                    )
                                                }
                                                onBlur={() => void flushRow(entry)}
                                            />
                                        </td>
                                        <td className="py-1.5 pr-3">
                                            <input
                                                className={rowInputClass}
                                                type="text"
                                                inputMode="text"
                                                value={edit.waitlisted_count}
                                                onChange={(event) =>
                                                    updateRowField(
                                                        entry,
                                                        "waitlisted_count",
                                                        event.target.value
                                                    )
                                                }
                                                onBlur={() => void flushRow(entry)}
                                            />
                                        </td>
                                        <td className="py-1.5 pr-3">
                                            <input
                                                className={rowInputClass}
                                                type="text"
                                                inputMode="text"
                                                value={edit.promoted_count}
                                                onChange={(event) =>
                                                    updateRowField(
                                                        entry,
                                                        "promoted_count",
                                                        event.target.value
                                                    )
                                                }
                                                onBlur={() => void flushRow(entry)}
                                            />
                                        </td>
                                        <td className="py-1.5 pr-3">
                                            <input
                                                className={`${inputClass} w-36`}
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
                                        <td className="py-1.5 pr-3 whitespace-nowrap">
                                            {programStatusLabel[entry.review_status] ??
                                                entry.review_status}
                                        </td>
                                        <td className="py-1.5 pr-3">
                                            <div className="flex items-center gap-2 whitespace-nowrap">
                                                <button
                                                    type="button"
                                                    onClick={() => void openDeleteAfterSave(entry)}
                                                    disabled={savingRows.size > 0 || deletingYear}
                                                    className="font-sans text-xs font-bold text-red-600 underline underline-offset-2 disabled:opacity-50"
                                                >
                                                    移除
                                                </button>
                                                <span
                                                    role={
                                                        rowSaveStatuses[
                                                            entry.program_identifier
                                                        ] === "error"
                                                            ? "alert"
                                                            : "status"
                                                    }
                                                    className={`text-xs ${rowSaveStatuses[entry.program_identifier] === "error" ? "text-red-700" : "text-copy-muted"}`}
                                                >
                                                    {rowSaveStatuses[entry.program_identifier] ===
                                                    "dirty"
                                                        ? "待儲存"
                                                        : rowSaveStatuses[
                                                                entry.program_identifier
                                                            ] === "saving"
                                                          ? "儲存中…"
                                                          : rowSaveStatuses[
                                                                  entry.program_identifier
                                                              ] === "error"
                                                            ? "儲存失敗，修改後重試"
                                                            : "已儲存"}
                                                </span>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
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
                    <Dialog.Content className="fixed top-1/2 left-1/2 z-[90] max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--radius-panel)] bg-surface p-6 shadow-[var(--shadow-card)]">
                        <Dialog.Title className="font-serif text-xl text-ink">
                            移除歷史招生資料
                        </Dialog.Title>
                        <Dialog.Description className="mt-2 font-sans text-sm leading-6 text-copy-muted">
                            {deleteTarget
                                ? `確定移除 ${deleteTarget.academic_year} 學年度「${deleteTarget.school_name}・${deleteTarget.admission_program_name}」(${deleteTarget.program_identifier})？此操作會刪除該年度招生資料及其考試項目、招生時程，管理紀錄仍會保留。若已有報名或放榜資料引用此校系，系統會拒絕移除。`
                                : "此操作會移除該年度招生資料。"}
                        </Dialog.Description>
                        <label className="mt-4 block font-sans text-sm font-medium text-ink">
                            移除原因（必填）
                            <textarea
                                className={`${inputClass} mt-1 min-h-20 w-full resize-y`}
                                value={deleteReason}
                                onChange={(event) => setDeleteReason(event.target.value)}
                                maxLength={2000}
                                placeholder="例如：學年度輸入錯誤，應為 116"
                                disabled={deletingYear}
                            />
                        </label>
                        {deleteError ? (
                            <p role="alert" className="mt-2 font-sans text-sm text-red-600">
                                {deleteError}
                            </p>
                        ) : null}
                        <div className="mt-5 flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setDeleteTarget(null)}
                                disabled={deletingYear}
                                className="h-10 rounded-[var(--radius-small)] border border-ink/15 px-4 font-sans text-sm font-bold text-ink disabled:opacity-50"
                            >
                                取消
                            </button>
                            <Button
                                type="button"
                                onClick={() => void removeHistoricalYear()}
                                disabled={deletingYear || !deleteReason.trim()}
                                className="h-10 bg-red-600 px-4 font-sans text-sm hover:bg-red-700 active:bg-red-800"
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

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <label className="flex min-w-0 flex-col gap-1">
            <span className="font-sans text-xs text-copy-muted">{label}</span>
            {children}
        </label>
    );
}
