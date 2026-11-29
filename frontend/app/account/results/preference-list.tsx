"use client";

import {
    closestCenter,
    DndContext,
    KeyboardSensor,
    PointerSensor,
    useSensor,
    useSensors,
    type DragEndEvent
} from "@dnd-kit/core";
import {
    arrayMove,
    SortableContext,
    sortableKeyboardCoordinates,
    useSortable,
    verticalListSortingStrategy
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { twMerge } from "tailwind-merge";
import Button from "../../components/button";
import ConfirmDialog from "../../components/confirm-dialog";
import IconButton from "../../components/icon-button";
import { Input, Textarea } from "../../components/input";
import Select from "../../components/select";
import { ErrorText, StatusText } from "../../components/status";
import {
    CANDIDATE_NAME_MAX_LENGTH,
    deleteApplication,
    getApplicationResult,
    isValidCandidateNumber,
    listApplicationCorrections,
    listApplicationInquiries,
    requestApplicationCorrection,
    setApplicationPreferences,
    setCandidateNumber,
    setWillingness,
    WILLINGNESS_VALUES,
    willingnessLabels,
    type Application,
    type ApplicationCorrection,
    type ApplicationInquiry,
    type ApplicationResult
} from "../../lib/api/applications";
import { ApiError } from "../../lib/api/types";
import { translateApplicationErrors } from "../../lib/application-errors";
import { formatDateTime } from "../../lib/format";
import { useAction, useResource } from "../../lib/use-resource";
import ResultBoardDialog from "./result-board-dialog";

const willingnessOptions = [...WILLINGNESS_VALUES].reverse().map((value) => ({
    value: String(value),
    label: `${willingnessLabels[value]}（${value}）`
}));

const rowClass =
    "flex flex-col gap-3 rounded-[var(--radius-panel)] border border-ink/10 bg-surface p-3 sm:p-4";

const pillClass =
    "shrink-0 rounded-full bg-accent-yellow px-3 py-1 font-sans text-sm font-medium text-ink";

const fieldLabelClass = "font-sans text-sm font-medium text-ink";

/** results correction reason: 1..500 characters. */
const CORRECTION_REASON_MAX_LENGTH = 500;

const nameOf = (application: Application) =>
    `${application.school_name} ${application.program_name}`;

/** 報考校系清單及志願序: applications with a candidate number are ranked
 * and can be dragged (or moved with the keyboard) into preference order;
 * the rest wait for their number. */
export default function PreferenceList({
    applications,
    onChange
}: {
    applications: Application[];
    onChange: (applications: Application[]) => void;
}) {
    // Applications with a candidate number take part in the 志願序; ones the
    // backend hasn't ranked yet go last until the next reorder saves them.
    const ranked = applications
        .filter((item) => item.candidate_number_last4)
        .sort(
            (a, b) =>
                (a.preference_rank ?? Number.MAX_SAFE_INTEGER) -
                (b.preference_rank ?? Number.MAX_SAFE_INTEGER)
        );
    const unranked = applications.filter((item) => !item.candidate_number_last4);
    const { error, run } = useAction();

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
    );

    /** Applies a new order locally right away; reverts if saving fails. */
    function reorder(next: Application[]) {
        const previous = applications;
        const ranks = new Map(next.map((item, index) => [item.id, index + 1]));
        onChange(
            applications.map((item) =>
                ranks.has(item.id) ? { ...item, preference_rank: ranks.get(item.id) } : item
            )
        );
        void run("order", async () => {
            try {
                await setApplicationPreferences(next.map((item) => item.id));
            } catch (cause) {
                onChange(previous);
                throw cause;
            }
        });
    }

    function handleDragEnd({ active, over }: DragEndEvent) {
        if (!over || active.id === over.id) return;
        const from = ranked.findIndex((item) => item.id === active.id);
        const to = ranked.findIndex((item) => item.id === over.id);
        if (from !== -1 && to !== -1) reorder(arrayMove(ranked, from, to));
    }

    function numberSaved(application: Application, last4: string) {
        const order = ranked.some((item) => item.id === application.id)
            ? ranked
            : [...ranked, application];
        const ranks = new Map(order.map((item, index) => [item.id, index + 1]));
        onChange(
            applications.map((item) =>
                item.id === application.id
                    ? {
                          ...item,
                          candidate_number_last4: last4,
                          preference_rank: ranks.get(item.id)
                      }
                    : item
            )
        );
        if (application.preference_rank === undefined) {
            // Unranked applications with a number are listed last anyway, so
            // a failed save here loses nothing; the next reorder retries.
            setApplicationPreferences(order.map((item) => item.id)).catch(() => undefined);
        }
    }

    function removed(application: Application) {
        const remainingRanked = ranked.filter((item) => item.id !== application.id);
        const ranks = new Map(remainingRanked.map((item, index) => [item.id, index + 1]));
        onChange(
            applications
                .filter((item) => item.id !== application.id)
                .map((item) =>
                    ranks.has(item.id) ? { ...item, preference_rank: ranks.get(item.id) } : item
                )
        );
        if (application.preference_rank !== undefined && remainingRanked.length > 0) {
            // Close the gap the deleted row left; ranks stay relative even if
            // this fails, so the next reorder simply retries.
            setApplicationPreferences(remainingRanked.map((item) => item.id)).catch(
                () => undefined
            );
        }
    }

    function correctionRequested(application: Application) {
        onChange(
            applications.map((item) =>
                item.id === application.id ? { ...item, pending_correction: true } : item
            )
        );
    }

    return (
        <div className="flex flex-col gap-3">
            {ranked.length > 1 && (
                <p id="preference-drag-hint" className="font-sans text-sm text-copy-muted">
                    拖曳左側把手調整志願序；使用鍵盤時，聚焦把手後按空白鍵拿起，再用方向鍵移動。
                </p>
            )}
            <ErrorText>{error}</ErrorText>
            <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
            >
                <SortableContext
                    items={ranked.map((item) => item.id)}
                    strategy={verticalListSortingStrategy}
                >
                    <ol aria-label="志願序" className="flex flex-col gap-3">
                        {ranked.map((application, index) => (
                            <RankedRow
                                key={application.id}
                                application={application}
                                rank={index + 1}
                                sortable={ranked.length > 1}
                                onCorrectionRequested={() => correctionRequested(application)}
                                onDeleted={() => removed(application)}
                            />
                        ))}
                    </ol>
                </SortableContext>
            </DndContext>
            {unranked.length > 0 && (
                <ul aria-label="尚未填寫准考證號碼" className="flex flex-col gap-3">
                    {unranked.map((application) => (
                        <UnrankedRow
                            key={application.id}
                            application={application}
                            onNumberSaved={(last4) => numberSaved(application, last4)}
                            onDeleted={() => removed(application)}
                        />
                    ))}
                </ul>
            )}
        </div>
    );
}

function ProgramName({ application }: { application: Application }) {
    return (
        <div className="min-w-0">
            <p className="font-sans text-sm text-copy-muted">{application.academic_year} 學年度</p>
            <p className="font-sans text-lg leading-snug font-medium break-words text-ink">
                {nameOf(application)}
            </p>
        </div>
    );
}

/** Delete action for one row: the parent shows `error` wherever it fits. */
function useDeleteApplication(application: Application, onDeleted: () => void) {
    const { pending, error, run } = useAction();
    const button = (
        <ConfirmDialog
            trigger={
                <IconButton
                    label={`刪除「${nameOf(application)}」`}
                    icon={<Trash2 className="size-4" />}
                    disabled={pending !== null}
                    className="size-9 shrink-0 text-copy-muted hover:bg-ink/5 hover:text-danger"
                />
            }
            title="刪除這個校系？"
            description="刪除後需重新新增才能參與交叉查榜。"
            confirmLabel="刪除"
            onConfirm={() =>
                void run(() =>
                    translateApplicationErrors(async () => {
                        await deleteApplication(application.id);
                        onDeleted();
                    })
                )
            }
        />
    );
    return { button, error };
}

function UnrankedRow({
    application,
    onNumberSaved,
    onDeleted
}: {
    application: Application;
    onNumberSaved: (last4: string) => void;
    onDeleted: () => void;
}) {
    const remove = useDeleteApplication(application, onDeleted);
    return (
        <li className="flex flex-col gap-4 rounded-[var(--radius-panel)] border border-dashed border-accent-yellow-deep bg-surface p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
                <ProgramName application={application} />
                <div className="flex shrink-0 items-center gap-1">
                    <span className={pillClass}>待填准考證</span>
                    {remove.button}
                </div>
            </div>
            <ErrorText>{remove.error}</ErrorText>
            <CandidateNumberForm application={application} onSaved={onNumberSaved} />
        </li>
    );
}

function RankedRow({
    application,
    rank,
    sortable,
    onCorrectionRequested,
    onDeleted
}: {
    application: Application;
    rank: number;
    sortable: boolean;
    onCorrectionRequested: () => void;
    onDeleted: () => void;
}) {
    const {
        attributes,
        listeners,
        setNodeRef,
        setActivatorNodeRef,
        transform,
        transition,
        isDragging
    } = useSortable({ id: application.id, disabled: !sortable });
    const [correcting, setCorrecting] = useState(false);
    const [history, setHistory] = useState<ApplicationCorrection[] | null>(null);
    const remove = useDeleteApplication(application, onDeleted);
    const outcome = useOutcome(application.id);
    const result = outcome.state.status === "ready" ? outcome.state.data.result : null;
    const pendingCorrection = application.pending_correction === true;
    const needsHistory = correcting || pendingCorrection;

    useEffect(() => {
        if (!needsHistory || history) return;
        const controller = new AbortController();
        listApplicationCorrections(application.id, { signal: controller.signal }).then(
            ({ data }) => setHistory(data),
            // The history only adds context; the row works without it.
            () => undefined
        );
        return () => controller.abort();
    }, [application.id, history, needsHistory]);

    const latest = history?.[0];
    const rejected =
        !pendingCorrection && latest?.status === "rejected" && latest.review_reason ? latest : null;

    return (
        <li
            ref={setNodeRef}
            style={{ transform: CSS.Transform.toString(transform), transition }}
            className={twMerge(rowClass, isDragging && "relative z-10 shadow-[var(--shadow-card)]")}
        >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-3 sm:flex-nowrap sm:gap-x-4">
                <div className="flex min-w-0 flex-1 basis-full items-center gap-3 sm:basis-auto sm:gap-4">
                    {sortable && (
                        <button
                            ref={setActivatorNodeRef}
                            type="button"
                            {...attributes}
                            {...listeners}
                            aria-label={`調整「${nameOf(application)}」的志願序，目前第 ${rank} 志願`}
                            aria-describedby="preference-drag-hint"
                            className="-mx-1 flex h-10 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-[var(--radius-small)] text-copy-muted focus-ring hover:text-ink active:cursor-grabbing"
                        >
                            <GripVertical aria-hidden className="size-5" />
                        </button>
                    )}
                    <span
                        aria-label={`第 ${rank} 志願`}
                        className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent-green font-sans text-lg font-medium text-ink"
                    >
                        {rank}
                    </span>
                    <div className="min-w-0 flex-1">
                        <ProgramName application={application} />
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-sans text-sm text-copy-muted">
                            <span>准考證末四碼 {application.candidate_number_last4}</span>
                            {result && (
                                <>
                                    <span aria-hidden>·</span>
                                    <ResultBoardDialog application={application} />
                                </>
                            )}
                            {pendingCorrection && (
                                <span className={twMerge(pillClass, "py-0.5 text-xs")}>
                                    更正申請審核中
                                </span>
                            )}
                        </div>
                        {pendingCorrection && latest?.status === "pending" && (
                            <p className="mt-1 font-sans text-xs text-copy-muted">
                                {formatDateTime(latest.created_at)} 送出，新號碼末四碼{" "}
                                {latest.candidate_number_last4}
                            </p>
                        )}
                        {rejected && (
                            <p className="mt-1 font-sans text-sm break-words text-danger">
                                上次更正申請已退回：{rejected.review_reason}
                            </p>
                        )}
                    </div>
                </div>
                <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:shrink-0 sm:flex-nowrap">
                    {result && <ResultSummary result={result} />}
                    <WillingnessControl
                        applicationID={application.id}
                        state={outcome.state}
                        setData={outcome.setData}
                    />
                    {!pendingCorrection && (
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="h-9 shrink-0 px-3"
                            aria-expanded={correcting}
                            onClick={() => setCorrecting((value) => !value)}
                        >
                            {correcting ? "取消更正" : "申請更正"}
                        </Button>
                    )}
                    {remove.button}
                </div>
            </div>
            <ErrorText>{remove.error}</ErrorText>
            {correcting && !pendingCorrection && (
                <CorrectionForm
                    application={application}
                    onCancel={() => setCorrecting(false)}
                    onSubmitted={(correction) => {
                        setHistory((items) => [correction, ...(items ?? [])]);
                        setCorrecting(false);
                        onCorrectionRequested();
                    }}
                />
            )}
        </li>
    );
}

/** 准考證更正申請: the number is locked, so changes go to an admin. */
function CorrectionForm({
    application,
    onCancel,
    onSubmitted
}: {
    application: Application;
    onCancel: () => void;
    onSubmitted: (correction: ApplicationCorrection) => void;
}) {
    const [number, setNumber] = useState("");
    const [candidateName, setCandidateName] = useState("");
    const [reason, setReason] = useState("");
    const { pending, error, run } = useAction();
    const numberInvalid = number.trim() !== "" && !isValidCandidateNumber(number);
    const trimmedReason = reason.trim();
    const valid =
        isValidCandidateNumber(number) &&
        candidateName.trim().length <= CANDIDATE_NAME_MAX_LENGTH &&
        trimmedReason.length > 0 &&
        trimmedReason.length <= CORRECTION_REASON_MAX_LENGTH;

    function submit(event: React.FormEvent) {
        event.preventDefault();
        void run(() =>
            translateApplicationErrors(async () => {
                const { data } = await requestApplicationCorrection(application.id, {
                    candidate_number: number,
                    candidate_name: candidateName,
                    reason
                });
                onSubmitted(data);
            })
        );
    }

    return (
        <form
            onSubmit={submit}
            aria-label={`「${nameOf(application)}」准考證更正申請`}
            className="flex flex-col gap-3 border-t border-ink/10 pt-3"
        >
            <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                    <label className={fieldLabelClass} htmlFor={`correction-${application.id}`}>
                        新的准考證號碼
                    </label>
                    <Input
                        id={`correction-${application.id}`}
                        value={number}
                        placeholder="輸入正確的准考證號碼"
                        autoComplete="off"
                        required
                        maxLength={64}
                        aria-invalid={numberInvalid || undefined}
                        onChange={(event) => setNumber(event.target.value)}
                    />
                </div>
                <div className="flex flex-col gap-1.5">
                    <label
                        className={fieldLabelClass}
                        htmlFor={`correction-name-${application.id}`}
                    >
                        考生姓名
                        <span className="ml-1 font-normal text-copy-muted">（選填）</span>
                    </label>
                    <Input
                        id={`correction-name-${application.id}`}
                        value={candidateName}
                        placeholder="輸入准考證上的姓名"
                        autoComplete="name"
                        maxLength={CANDIDATE_NAME_MAX_LENGTH}
                        onChange={(event) => setCandidateName(event.target.value)}
                    />
                </div>
            </div>
            <div className="flex flex-col gap-1.5">
                <label className={fieldLabelClass} htmlFor={`correction-reason-${application.id}`}>
                    更正原因
                </label>
                <Textarea
                    id={`correction-reason-${application.id}`}
                    value={reason}
                    placeholder="例如：填寫時打錯一碼"
                    required
                    maxLength={CORRECTION_REASON_MAX_LENGTH}
                    className="min-h-24"
                    onChange={(event) => setReason(event.target.value)}
                />
            </div>
            <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" size="sm" disabled={pending !== null || !valid}>
                    {pending ? "送出中…" : "送出更正申請"}
                </Button>
                <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={pending !== null}
                    onClick={onCancel}
                >
                    取消
                </Button>
            </div>
            <ErrorText>{error}</ErrorText>
        </form>
    );
}

function CandidateNumberForm({
    application,
    onSaved
}: {
    application: Application;
    onSaved: (last4: string) => void;
}) {
    const [value, setValue] = useState("");
    const [candidateName, setCandidateName] = useState("");
    const [submitted, setSubmitted] = useState(false);
    const { pending, error, run } = useAction();
    const trimmed = value.trim();
    const trimmedName = candidateName.trim();

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        setSubmitted(false);
        const saved = await run(() =>
            translateApplicationErrors(() =>
                setCandidateNumber(application.id, trimmed, trimmedName)
            )
        );
        if (saved) {
            setValue("");
            setCandidateName("");
            setSubmitted(true);
            onSaved(trimmed.slice(-4));
        }
    }

    return (
        <form onSubmit={submit} className="flex flex-col gap-2">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
                <div className="flex flex-col gap-1.5">
                    <label
                        className="font-sans text-sm font-medium text-ink"
                        htmlFor={`candidate-${application.id}`}
                    >
                        准考證號碼
                    </label>
                    <Input
                        id={`candidate-${application.id}`}
                        value={value}
                        placeholder="輸入准考證號碼"
                        autoComplete="off"
                        required
                        maxLength={64}
                        aria-invalid={
                            (trimmed !== "" && !isValidCandidateNumber(trimmed)) || undefined
                        }
                        onChange={(event) => {
                            setValue(event.target.value);
                            setSubmitted(false);
                        }}
                    />
                </div>
                <div className="flex flex-col gap-1.5">
                    <label
                        className="font-sans text-sm font-medium text-ink"
                        htmlFor={`candidate-name-${application.id}`}
                    >
                        考生姓名
                        <span className="ml-1 font-normal text-copy-muted">（選填）</span>
                    </label>
                    <Input
                        id={`candidate-name-${application.id}`}
                        value={candidateName}
                        placeholder="輸入准考證上的姓名"
                        autoComplete="name"
                        maxLength={CANDIDATE_NAME_MAX_LENGTH}
                        onChange={(event) => {
                            setCandidateName(event.target.value);
                            setSubmitted(false);
                        }}
                    />
                </div>
                <Button
                    type="submit"
                    size="base"
                    className="w-full px-6 sm:w-auto"
                    disabled={
                        pending !== null ||
                        !isValidCandidateNumber(trimmed) ||
                        trimmedName.length > CANDIDATE_NAME_MAX_LENGTH
                    }
                >
                    {pending ? "送出中…" : "送出"}
                </Button>
            </div>
            <StatusText tone="success">{submitted ? "准考證號碼已送出。" : null}</StatusText>
            <ErrorText>{error}</ErrorText>
        </form>
    );
}

/** 404 means "not available yet" for both the result and the inquiries. */
const notFoundAs =
    <T,>(fallback: T) =>
    (cause: unknown): T => {
        if (cause instanceof ApiError && cause.status === 404) return fallback;
        throw cause;
    };

type Outcome = {
    result: ApplicationResult | null;
    inquiries: ApplicationInquiry[];
};

/** The published result and willingness inquiries of one application;
 * both are 404 until the official list is out. */
function useOutcome(applicationID: string) {
    const load = useCallback(
        async (signal: AbortSignal): Promise<Outcome> => {
            const [result, inquiries] = await Promise.all([
                getApplicationResult(applicationID, { signal }).then(
                    ({ data }) => data,
                    notFoundAs<ApplicationResult | null>(null)
                ),
                listApplicationInquiries(applicationID, { signal }).then(
                    ({ data }) => data,
                    notFoundAs<ApplicationInquiry[]>([])
                )
            ]);
            return { result, inquiries };
        },
        [applicationID]
    );
    return useResource(load);
}

/** 正取／備取 N with the reference probability below it (not for 正取). */
function ResultSummary({ result }: { result: ApplicationResult }) {
    const rank = result.official_rank;
    const label =
        result.result_status === "admitted"
            ? `正取${rank !== undefined ? ` ${rank}` : ""}`
            : result.result_status === "waitlisted"
              ? `備取${rank !== undefined ? ` ${rank}` : ""}`
              : result.result_status === "rejected"
                ? "未錄取"
                : "結果未明";
    const tone =
        result.result_status === "admitted"
            ? "bg-accent-green"
            : result.result_status === "waitlisted"
              ? "bg-accent-yellow"
              : "bg-ink/5";
    return (
        <div className="mr-auto flex shrink-0 flex-col items-start gap-1 sm:mr-0 sm:items-end">
            <span
                className={twMerge(
                    "inline-flex h-8 items-center rounded-full px-3 font-sans text-sm font-medium text-ink",
                    tone
                )}
            >
                {label}
            </span>
            {result.result_status === "waitlisted" &&
                result.reference_probability !== undefined && (
                    <span className="font-sans text-xs text-copy-muted">
                        上岸機率 {result.reference_probability.toFixed(1)}%
                    </span>
                )}
        </div>
    );
}

/** 報到意願 for one application; it can only be given once the official
 * list is out and the student is admitted or waitlisted. */
function WillingnessControl({
    applicationID,
    state,
    setData
}: {
    applicationID: string;
    state: ReturnType<typeof useOutcome>["state"];
    setData: ReturnType<typeof useOutcome>["setData"];
}) {
    const { pending, error, run } = useAction();
    const [saved, setSaved] = useState(false);

    const ready = state.status === "ready" ? state.data : null;
    const canRespond =
        ready?.result?.result_status === "admitted" ||
        ready?.result?.result_status === "waitlisted";
    const openInquiry = ready?.inquiries
        .filter((inquiry) => !inquiry.responded)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

    function change(next: string) {
        if (!ready?.result || next === "") return;
        const value = Number(next) as (typeof WILLINGNESS_VALUES)[number];
        setSaved(false);
        void run(async () => {
            await setWillingness(applicationID, { value, inquiry_id: openInquiry?.id });
            setData((data) => ({
                ...data,
                result: data.result && { ...data.result, current_willingness: value }
            }));
            setSaved(true);
        });
    }

    const current = ready?.result?.current_willingness;

    if (!canRespond) {
        return (
            <span className="mr-auto inline-flex h-9 shrink-0 items-center rounded-full bg-ink/5 px-3 font-sans text-sm text-copy-muted sm:mr-0">
                {state.status === "loading" ? "載入中…" : "放榜後填寫報到意願"}
            </span>
        );
    }

    return (
        <div className="order-last flex w-full flex-col gap-1 sm:order-none sm:w-52 sm:flex-none">
            <Select
                aria-label="報到意願"
                value={current === undefined ? "" : String(current)}
                placeholder="請選擇報到意願"
                options={willingnessOptions}
                disabled={pending !== null}
                onChange={(event) => change(event.target.value)}
                className={twMerge("h-10", current === undefined && "border-accent-yellow-deep")}
            />
            {openInquiry?.response_deadline && (
                <p className="font-sans text-xs text-copy-muted">
                    請於 {formatDateTime(openInquiry.response_deadline)} 前回覆
                </p>
            )}
            <StatusText>{saved ? "已更新報到意願。" : null}</StatusText>
            <ErrorText>{error}</ErrorText>
        </div>
    );
}
