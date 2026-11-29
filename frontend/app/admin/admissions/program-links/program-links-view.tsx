"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Search } from "lucide-react";
import Button from "../../../components/button";
import {
    listAdminProgramLinkReviews,
    publishAdminProgramLinkDraft,
    saveAdminProgramLinkDraft,
    unpublishAdminProgramLinks,
    type AdminProgramLinkCandidateInput,
    type AdminProgramLinkReview
} from "../../../lib/api/admissions";
import { useAdmin } from "../../admin-context";
import {
    AdminDialog,
    AdminPanel,
    badgePillClass,
    badgeToneClasses,
    describeError,
    EmptyState,
    ErrorText,
    inputClass,
    LoadingState
} from "../../admin-ui";

const pageSize = 30;
const exportPageSize = 100;
type LinkReviewAction = { item: AdminProgramLinkReview; action: "publish" | "unpublish" };
type LinkStatusFilter = "draft" | "published" | "unpublished" | "all";

const statusLabels: Record<AdminProgramLinkReview["status"] | "all", string> = {
    "": "尚無候選",
    draft: "待上架",
    published: "已上架",
    rejected: "已退回",
    all: "全部校系"
};

const linkFields = [
    {
        valueKey: "candidate_school_url",
        label: "校網"
    },
    {
        valueKey: "candidate_department_url",
        label: "系網"
    },
    {
        valueKey: "candidate_collego_url",
        label: "ColleGo"
    }
] as const;

function candidateFromReview(item: AdminProgramLinkReview): AdminProgramLinkCandidateInput {
    return {
        school_url: item.candidate_school_url,
        school_source_url: item.candidate_school_source_url,
        department_url: item.candidate_department_url,
        department_source_url: item.candidate_department_source_url,
        collego_url: item.candidate_collego_url,
        collego_source_url: item.candidate_collego_source_url
    };
}

function editableReview(item: AdminProgramLinkReview): AdminProgramLinkReview {
    return {
        ...item,
        candidate_school_url: item.candidate_school_url || item.current_school_url,
        candidate_department_url: item.candidate_department_url || item.current_department_url,
        candidate_collego_url: item.candidate_collego_url || item.current_collego_url
    };
}

function programKey(item: AdminProgramLinkReview) {
    return `${item.school_code}-${item.program_code}`;
}

function effectiveLink(candidate: string, current: string) {
    return candidate.trim() || current.trim();
}

function csvCell(value: string | number) {
    const text = String(value);
    const safeText = /^[\u0000-\u0020]*[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safeText.replaceAll('"', '""')}"`;
}

export default function ProgramLinksView() {
    const { mfaCode } = useAdmin();
    const [items, setItems] = useState<AdminProgramLinkReview[] | null>(null);
    const [status, setStatus] = useState<LinkStatusFilter>("all");
    const [searchInput, setSearchInput] = useState("");
    const [search, setSearch] = useState("");
    const [offset, setOffset] = useState(0);
    const [reload, setReload] = useState(0);
    const [loading, setLoading] = useState(true);
    const [busyKey, setBusyKey] = useState<string | null>(null);
    const [exporting, setExporting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [reviewAction, setReviewAction] = useState<LinkReviewAction | null>(null);
    useEffect(() => {
        let ignore = false;
        listAdminProgramLinkReviews(
            { status, q: search || undefined, limit: pageSize, offset },
            mfaCode || undefined
        )
            .then((response) => {
                if (!ignore) {
                    setError(null);
                    setItems(response.data ?? []);
                }
            })
            .catch((cause: unknown) => {
                if (!ignore) setError(describeError(cause));
            })
            .finally(() => {
                if (!ignore) setLoading(false);
            });
        return () => {
            ignore = true;
        };
    }, [mfaCode, offset, reload, search, status]);

    async function autoSaveDraft(item: AdminProgramLinkReview) {
        const response = await saveAdminProgramLinkDraft(
            item.school_code,
            item.program_code,
            candidateFromReview(item),
            mfaCode || undefined
        );
        return response.data;
    }

    async function exportMissingLinks() {
        setExporting(true);
        setError(null);
        setNotice(null);
        try {
            const allItems: AdminProgramLinkReview[] = [];
            for (let pageOffset = 0; ; pageOffset += exportPageSize) {
                const response = await listAdminProgramLinkReviews(
                    { status: "all", limit: exportPageSize, offset: pageOffset },
                    mfaCode || undefined
                );
                const page = response.data ?? [];
                allItems.push(...page);
                if (page.length < exportPageSize) break;
            }

            const rows = allItems
                .map((item) => {
                    const schoolUrl = effectiveLink(
                        item.candidate_school_url,
                        item.current_school_url
                    );
                    const departmentUrl = effectiveLink(
                        item.candidate_department_url,
                        item.current_department_url
                    );
                    const collegoUrl = effectiveLink(
                        item.candidate_collego_url,
                        item.current_collego_url
                    );
                    const missingFields = [
                        !schoolUrl && "school_url",
                        !departmentUrl && "department_url",
                        !collegoUrl && "collego_url"
                    ].filter((field): field is string => Boolean(field));
                    return { item, schoolUrl, departmentUrl, collegoUrl, missingFields };
                })
                .filter((row) => row.missingFields.length > 0);

            const columns = [
                "academic_year",
                "school_code",
                "school_name",
                "program_code",
                "program_name",
                "program_identifier",
                "school_url",
                "department_url",
                "collego_url",
                "collego_match_status",
                "school_source_url",
                "department_source_url",
                "collego_source_url",
                "missing_fields"
            ];
            const csvRows = rows.map(
                ({ item, schoolUrl, departmentUrl, collegoUrl, missingFields }) => [
                    item.academic_year,
                    item.school_code,
                    item.school_name,
                    item.program_code,
                    item.program_name,
                    item.program_identifier,
                    schoolUrl,
                    departmentUrl,
                    collegoUrl,
                    item.collego_match_status,
                    item.candidate_school_source_url,
                    item.candidate_department_source_url,
                    item.candidate_collego_source_url,
                    missingFields.join("|")
                ]
            );
            const content = [columns, ...csvRows]
                .map((row) => row.map(csvCell).join(","))
                .join("\r\n");
            const blob = new Blob([`\uFEFF${content}\r\n`], {
                type: "text/csv;charset=utf-8"
            });
            const objectUrl = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = objectUrl;
            anchor.download = `校系連結缺漏-${new Date().toISOString().slice(0, 10)}.csv`;
            anchor.click();
            window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
            setNotice(`已匯出 ${rows.length} 筆缺漏連結資料（共整理 ${allItems.length} 個科系）。`);
        } catch (cause) {
            setError(describeError(cause));
        } finally {
            setExporting(false);
        }
    }

    function prepareReview(item: AdminProgramLinkReview, action: LinkReviewAction["action"]) {
        const hasCandidateOrHiddenCurrent = Boolean(
            item.candidate_school_url.trim() ||
            item.candidate_department_url.trim() ||
            item.candidate_collego_url.trim() ||
            (item.unpublished &&
                (item.current_school_url.trim() ||
                    item.current_department_url.trim() ||
                    item.current_collego_url.trim()))
        );
        if (action === "publish" && !hasCandidateOrHiddenCurrent) {
            setError("請先填入至少一個候選連結，再確認上架。");
            return;
        }
        setError(null);
        setNotice(null);
        setReviewAction({ item, action });
    }

    async function confirmReview() {
        if (!reviewAction) return;
        const { item, action } = reviewAction;
        const key = programKey(item);
        setBusyKey(key);
        setError(null);
        setNotice(null);
        try {
            if (action === "publish") {
                await publishAdminProgramLinkDraft(
                    item.school_code,
                    item.program_code,
                    "",
                    mfaCode || undefined
                );
                setNotice(`${item.school_name}｜${item.program_name} 的連結已上架至「關於學系」。`);
            } else {
                await unpublishAdminProgramLinks(
                    item.school_code,
                    item.program_code,
                    mfaCode || undefined
                );
                setNotice(`${item.school_name}｜${item.program_name} 的校系連結已下架。`);
            }
            setReviewAction(null);
            setReload((value) => value + 1);
        } catch (cause) {
            setError(describeError(cause));
        } finally {
            setBusyKey(null);
        }
    }

    const schoolGroups = Array.from(
        (items ?? [])
            .reduce((groups, item) => {
                const key = item.school_code || item.school_name;
                const group = groups.get(key) ?? {
                    school_code: item.school_code,
                    school_name: item.school_name,
                    items: [] as AdminProgramLinkReview[]
                };
                group.items.push(item);
                groups.set(key, group);
                return groups;
            }, new Map<string, { school_code: string; school_name: string; items: AdminProgramLinkReview[] }>())
            .values()
    );

    return (
        <div className="space-y-6">
            <header className="flex flex-col gap-4 border-b border-ink/15 pb-5 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <p className="font-sans text-sm font-semibold text-copy-muted">招生資料管理</p>
                    <h1 className="mt-1 font-serif text-3xl text-ink">校系網站連結</h1>
                    <p className="mt-2 max-w-3xl font-sans text-sm leading-6 text-copy-muted">
                        依學校整理科系；三種連結會自動儲存，確認後再上架至「關於學系」。
                    </p>
                </div>
                <Button
                    type="button"
                    variant="secondary"
                    className="h-10 shrink-0 gap-2 px-4 text-sm"
                    disabled={exporting || loading}
                    onClick={() => void exportMissingLinks()}
                >
                    <Download aria-hidden className="h-4 w-4" />
                    {exporting ? "匯出中…" : "匯出缺漏連結 CSV"}
                </Button>
            </header>

            <AdminPanel>
                <form
                    className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,auto)_auto] sm:items-end"
                    onSubmit={(event) => {
                        event.preventDefault();
                        setOffset(0);
                        setSearch(searchInput.trim());
                    }}
                >
                    <label className="flex flex-1 flex-col gap-1 font-sans text-xs font-semibold text-copy-muted">
                        搜尋校名、科系或代碼
                        <input
                            className={inputClass}
                            value={searchInput}
                            onChange={(event) => setSearchInput(event.target.value)}
                            placeholder="例如：臺灣大學、心理學系、001"
                        />
                    </label>
                    <label className="flex flex-col gap-1 font-sans text-xs font-semibold text-copy-muted">
                        連結狀態
                        <select
                            className={inputClass}
                            value={status}
                            onChange={(event) => {
                                setOffset(0);
                                setStatus(event.target.value as LinkStatusFilter);
                            }}
                        >
                            <option value="all">全部校系</option>
                            <option value="draft">待上架</option>
                            <option value="published">已上架</option>
                            <option value="unpublished">已下架</option>
                        </select>
                    </label>
                    <Button type="submit" className="h-10 gap-2 px-4 text-sm">
                        <Search aria-hidden className="h-4 w-4" />
                        搜尋
                    </Button>
                </form>
                <p className="mt-3 font-sans text-xs leading-5 text-copy-muted">
                    CSV 會掃描全部校系，只匯出至少缺一種連結的資料；欄位留白代表尚待補齊。
                </p>
            </AdminPanel>

            {error ? <ErrorText>{error}</ErrorText> : null}
            {notice ? (
                <p role="status" className="font-sans text-sm text-green-700">
                    {notice}
                </p>
            ) : null}

            {loading ? (
                <AdminPanel>
                    <LoadingState label="讀取校系連結…" />
                </AdminPanel>
            ) : items && items.length > 0 ? (
                <div className="space-y-4">
                    {schoolGroups.map((group) => (
                        <section
                            key={group.school_code || group.school_name}
                            className="overflow-hidden rounded-[var(--radius-medium)] border border-ink/15 bg-surface"
                        >
                            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 bg-ink/[0.035] px-4 py-3">
                                <h2 className="min-w-0 font-sans text-base font-bold text-ink">
                                    {group.school_name}
                                </h2>
                                <p className="font-sans text-xs text-copy-muted">
                                    {group.school_code} · 本頁 {group.items.length} 個科系
                                </p>
                            </header>
                            <div className="divide-y divide-ink/10">
                                {group.items.map((item) => (
                                    <ProgramLinkRow
                                        key={programKey(item)}
                                        item={item}
                                        busy={
                                            busyKey === programKey(item) ||
                                            (reviewAction !== null &&
                                                programKey(reviewAction.item) === programKey(item))
                                        }
                                        onAutoSave={autoSaveDraft}
                                        onReview={(latest, action) =>
                                            void prepareReview(latest, action)
                                        }
                                    />
                                ))}
                            </div>
                        </section>
                    ))}
                    <nav
                        aria-label="校系連結分頁"
                        className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                        <p className="font-sans text-xs text-copy-muted">
                            顯示第 {offset + 1}–{offset + items.length} 筆
                        </p>
                        <div className="flex gap-2">
                            <Button
                                type="button"
                                variant="secondary"
                                className="h-9 px-3 text-sm"
                                disabled={offset === 0}
                                onClick={() => setOffset((value) => Math.max(0, value - pageSize))}
                            >
                                上一頁
                            </Button>
                            <Button
                                type="button"
                                variant="secondary"
                                className="h-9 px-3 text-sm"
                                disabled={items.length < pageSize}
                                onClick={() => setOffset((value) => value + pageSize)}
                            >
                                下一頁
                            </Button>
                        </div>
                    </nav>
                </div>
            ) : (
                <AdminPanel>
                    <EmptyState
                        label={
                            status === "draft"
                                ? "目前沒有待確認候選。可切換「全部校系」手動新增或修改連結。"
                                : "沒有符合條件的校系連結。"
                        }
                    />
                </AdminPanel>
            )}

            <AdminDialog
                open={reviewAction !== null}
                onOpenChange={(open) => {
                    if (!open) setReviewAction(null);
                }}
                title={reviewAction?.action === "publish" ? "確認上架校系連結" : "確認下架校系連結"}
                description={
                    reviewAction?.action === "publish"
                        ? "上架後，校網、系網與 ColleGo 連結會顯示於公開頁「關於學系」。"
                        : "下架後，這個科系的校網、系網與 ColleGo 連結會從公開頁隱藏。"
                }
            >
                {reviewAction ? (
                    <>
                        <p className="font-sans text-sm text-ink">
                            {reviewAction.item.school_name}｜{reviewAction.item.program_name}
                        </p>
                        <div className="flex justify-end gap-2 pt-2">
                            <Button
                                type="button"
                                variant="secondary"
                                className="h-10 px-4 text-sm"
                                disabled={busyKey !== null}
                                onClick={() => setReviewAction(null)}
                            >
                                取消
                            </Button>
                            <Button
                                type="button"
                                variant={reviewAction.action === "unpublish" ? "danger" : "primary"}
                                className="h-10 px-4 text-sm"
                                disabled={busyKey !== null}
                                onClick={() => void confirmReview()}
                            >
                                {busyKey
                                    ? "處理中…"
                                    : reviewAction.action === "publish"
                                      ? "確認上架"
                                      : "確認下架"}
                            </Button>
                        </div>
                    </>
                ) : null}
            </AdminDialog>
        </div>
    );
}

function ProgramLinkRow({
    item,
    busy,
    onAutoSave,
    onReview
}: {
    item: AdminProgramLinkReview;
    busy: boolean;
    onAutoSave: (item: AdminProgramLinkReview) => Promise<AdminProgramLinkReview>;
    onReview: (item: AdminProgramLinkReview, action: "publish" | "unpublish") => void;
}) {
    const [draft, setDraft] = useState(() => editableReview(item));
    const [saveStatus, setSaveStatus] = useState<"saved" | "dirty" | "saving" | "error">("saved");
    const [saveError, setSaveError] = useState<string | null>(null);
    const draftRef = useRef(editableReview(item));
    const versionRef = useRef(0);
    const savedVersionRef = useRef(0);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const savePromiseRef = useRef<Promise<boolean> | null>(null);
    const onAutoSaveRef = useRef(onAutoSave);
    const flushDraftRef = useRef<() => Promise<boolean>>(async () => true);
    // eslint-disable-next-line react-hooks/refs
    onAutoSaveRef.current = onAutoSave;

    useEffect(() => {
        if (savedVersionRef.current < versionRef.current) return;
        const incoming = editableReview(item);
        draftRef.current = incoming;
        setDraft(incoming);
    }, [item]);

    async function flushDraft() {
        if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
        if (savePromiseRef.current) return savePromiseRef.current;

        const operation = (async () => {
            while (savedVersionRef.current < versionRef.current) {
                const version = versionRef.current;
                const snapshot = draftRef.current;
                setSaveStatus("saving");
                try {
                    const saved = await onAutoSaveRef.current(snapshot);
                    savedVersionRef.current = version;
                    if (version === versionRef.current) {
                        draftRef.current = saved;
                        setDraft(saved);
                        setSaveError(null);
                        setSaveStatus("saved");
                        return true;
                    }
                } catch (cause) {
                    if (version !== versionRef.current) continue;
                    setSaveError(describeError(cause));
                    setSaveStatus("error");
                    return false;
                }
            }
            return true;
        })();
        savePromiseRef.current = operation;
        try {
            return await operation;
        } finally {
            if (savePromiseRef.current === operation) savePromiseRef.current = null;
        }
    }
    // eslint-disable-next-line react-hooks/refs
    flushDraftRef.current = flushDraft;

    useEffect(
        () => () => {
            if (timerRef.current) clearTimeout(timerRef.current);
            if (savedVersionRef.current < versionRef.current) {
                void flushDraftRef.current();
            }
        },
        []
    );

    function updateCandidate(update: Partial<AdminProgramLinkReview>) {
        const next = { ...draftRef.current, ...update };
        draftRef.current = next;
        setDraft(next);
        versionRef.current += 1;
        setSaveError(null);
        setSaveStatus("dirty");
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
            timerRef.current = null;
            void flushDraft();
        }, 700);
    }

    async function requestReview(action: "publish" | "unpublish") {
        if (!(await flushDraft())) return;
        onReview(draftRef.current, action);
    }

    const hasCurrentLinks = Boolean(
        draft.current_school_url.trim() ||
        draft.current_department_url.trim() ||
        draft.current_collego_url.trim()
    );
    const isPublic = hasCurrentLinks && !draft.unpublished;
    const hasPublishableLinks = Boolean(
        draft.candidate_school_url.trim() ||
        draft.candidate_department_url.trim() ||
        draft.candidate_collego_url.trim() ||
        (draft.unpublished &&
            (draft.current_school_url.trim() ||
                draft.current_department_url.trim() ||
                draft.current_collego_url.trim()))
    );
    const tone = isPublic ? "positive" : draft.status === "rejected" ? "negative" : "warning";
    const statusLabel = draft.unpublished
        ? "已下架"
        : isPublic
          ? draft.status === "draft"
              ? "已上架（修改待上架）"
              : "已上架"
          : statusLabels[draft.status];
    const saveStatusLabel = {
        dirty: "待儲存…",
        saving: "儲存中…",
        error: "自動儲存失敗"
    };
    return (
        <article className="grid min-w-0 gap-4 px-4 py-4 xl:grid-cols-[minmax(11rem,0.9fr)_repeat(3,minmax(0,1fr))_minmax(10rem,0.8fr)] xl:items-center xl:gap-3">
            <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                    <span className={`${badgePillClass} ${badgeToneClasses[tone]}`}>
                        {statusLabel}
                    </span>
                    <span className="font-sans text-xs text-copy-muted">
                        {draft.school_code}-{draft.program_code}
                    </span>
                </div>
                <h3 className="mt-1 font-sans text-sm leading-5 font-semibold break-words text-ink">
                    {draft.program_name}
                </h3>
                <p className="mt-1 font-sans text-xs text-copy-muted">
                    {draft.academic_year} 學年度
                </p>
            </div>

            {linkFields.map(({ valueKey, label }) => (
                <label key={valueKey} className="flex min-w-0 flex-col gap-1">
                    <span className="font-sans text-xs font-semibold text-copy-muted">{label}</span>
                    <input
                        className={`${inputClass} w-full min-w-0 text-sm`}
                        type="url"
                        inputMode="url"
                        aria-label={`${label}：${draft.program_name}`}
                        placeholder="https://…"
                        value={draft[valueKey]}
                        onChange={(event) =>
                            updateCandidate({
                                [valueKey]: event.target.value
                            } as Partial<AdminProgramLinkReview>)
                        }
                        onBlur={() => void flushDraft()}
                        disabled={busy}
                    />
                </label>
            ))}

            <div className="flex min-w-0 flex-col items-start gap-2 xl:items-end">
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="button"
                        className="h-9 px-3 text-xs"
                        disabled={busy || !hasPublishableLinks}
                        onClick={() => void requestReview("publish")}
                    >
                        {isPublic ? "更新上架" : "上架"}
                    </Button>
                    {isPublic ? (
                        <Button
                            type="button"
                            variant="secondary"
                            className="h-9 px-3 text-xs"
                            disabled={busy}
                            onClick={() => void requestReview("unpublish")}
                        >
                            下架
                        </Button>
                    ) : null}
                </div>
                {saveStatus !== "saved" ? (
                    <p
                        role={saveStatus === "error" ? "alert" : "status"}
                        className={`min-w-0 font-sans text-xs break-words xl:text-right ${saveStatus === "error" ? "text-red-700" : "text-copy-muted"}`}
                    >
                        {saveError ?? saveStatusLabel[saveStatus]}
                    </p>
                ) : null}
            </div>
        </article>
    );
}
