"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import Button from "../../components/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/tabs";
import {
    listApplicationCorrections,
    listApplicationServiceTickets,
    reviewApplicationCorrection,
    reviewApplicationServiceTicket,
    type AdminApplicationCorrection,
    type ApplicationServiceTicket
} from "../../lib/api/admin";
import { describeApplicationError } from "../../lib/application-errors";
import { useAdmin } from "../admin-context";
import {
    AdminDialog,
    AdminPanel,
    EmptyState,
    ErrorText,
    formatDate,
    LoadingState,
    textareaClass
} from "../admin-ui";

const REVIEW_REASON_MAX_LENGTH = 2000;

type ListState<T> =
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "ready"; items: T[] };

interface ReviewTarget {
    kind: "correction" | "ticket";
    id: string;
    approved: boolean;
    summary: string;
}

const correctionProgram = (item: AdminApplicationCorrection) =>
    `${item.academic_year} 學年度 ${item.school_name} ${item.program_name}`;

const ticketProgram = (item: ApplicationServiceTicket) =>
    item.school_name && item.program_name
        ? `${item.academic_year ? `${item.academic_year} 學年度 ` : ""}${item.school_name} ${item.program_name}`
        : item.program_identifier;

const countOf = (state: ListState<unknown>) =>
    state.status === "ready" ? ` (${state.items.length})` : "";

export default function ApplicationsView() {
    const { mfaCode } = useAdmin();
    const [corrections, setCorrections] = useState<ListState<AdminApplicationCorrection>>({
        status: "loading"
    });
    const [tickets, setTickets] = useState<ListState<ApplicationServiceTicket>>({
        status: "loading"
    });
    const [target, setTarget] = useState<ReviewTarget | null>(null);

    async function load() {
        setCorrections({ status: "loading" });
        setTickets({ status: "loading" });
        const code = mfaCode || undefined;
        await Promise.all([
            listApplicationCorrections({ status: "pending" }, code).then(
                ({ data }) => setCorrections({ status: "ready", items: data }),
                (cause: unknown) =>
                    setCorrections({ status: "error", message: describeApplicationError(cause) })
            ),
            listApplicationServiceTickets(code).then(
                ({ data }) => setTickets({ status: "ready", items: data }),
                (cause: unknown) =>
                    setTickets({ status: "error", message: describeApplicationError(cause) })
            )
        ]);
    }

    useEffect(() => {
        // Same pattern as users-view.tsx: reload once the MFA grant is live.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mfaCode]);

    function reviewed(review: ReviewTarget) {
        if (review.kind === "correction") {
            setCorrections((state) =>
                state.status === "ready"
                    ? { ...state, items: state.items.filter((item) => item.id !== review.id) }
                    : state
            );
        } else {
            setTickets((state) =>
                state.status === "ready"
                    ? { ...state, items: state.items.filter((item) => item.id !== review.id) }
                    : state
            );
        }
        setTarget(null);
    }

    const loading = corrections.status === "loading" || tickets.status === "loading";

    return (
        <div className="flex flex-col gap-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <h1 className="font-serif text-hero-subtitle text-ink">交叉查榜</h1>
                    <p className="mt-1 font-sans text-sm text-copy-muted">
                        審核學生送出的准考證更正申請與追加校系客服單。
                    </p>
                </div>
                <Button
                    type="button"
                    variant="secondary"
                    disabled={loading}
                    onClick={() => void load()}
                    className="h-10 gap-2 px-5 text-sm"
                >
                    <RefreshCw aria-hidden className="h-4 w-4" />
                    重新整理
                </Button>
            </div>

            <Tabs defaultValue="corrections" className="flex flex-col gap-4">
                <TabsList aria-label="審核項目">
                    <TabsTrigger value="corrections">准考證更正{countOf(corrections)}</TabsTrigger>
                    <TabsTrigger value="tickets">追加校系{countOf(tickets)}</TabsTrigger>
                </TabsList>
                <TabsContent value="corrections">
                    <ListBody state={corrections} emptyLabel="目前沒有待審核的准考證更正申請。">
                        {(item: AdminApplicationCorrection) => (
                            <CorrectionCard
                                key={item.id}
                                item={item}
                                onReview={(approved) =>
                                    setTarget({
                                        kind: "correction",
                                        id: item.id,
                                        approved,
                                        summary: `${item.username}・${correctionProgram(item)}`
                                    })
                                }
                            />
                        )}
                    </ListBody>
                </TabsContent>
                <TabsContent value="tickets">
                    <ListBody state={tickets} emptyLabel="目前沒有待處理的追加校系客服單。">
                        {(item: ApplicationServiceTicket) => (
                            <TicketCard
                                key={item.id}
                                item={item}
                                onReview={(approved) =>
                                    setTarget({
                                        kind: "ticket",
                                        id: item.id,
                                        approved,
                                        summary: `${item.username ?? "未知帳號"}・${ticketProgram(item)}`
                                    })
                                }
                            />
                        )}
                    </ListBody>
                </TabsContent>
            </Tabs>

            <ReviewDialog
                key={target ? `${target.kind}-${target.id}-${target.approved}` : "none"}
                target={target}
                mfaCode={mfaCode}
                onClose={() => setTarget(null)}
                onReviewed={reviewed}
            />
        </div>
    );
}

function ListBody<T>({
    state,
    emptyLabel,
    children
}: {
    state: ListState<T>;
    emptyLabel: string;
    children: (item: T) => React.ReactNode;
}) {
    if (state.status === "loading") return <LoadingState />;
    if (state.status === "error") return <ErrorText>{state.message}</ErrorText>;
    if (state.items.length === 0) {
        return (
            <AdminPanel>
                <EmptyState label={emptyLabel} />
            </AdminPanel>
        );
    }
    return <ul className="flex flex-col gap-3">{state.items.map(children)}</ul>;
}

function ReviewActions({ onReview }: { onReview: (approved: boolean) => void }) {
    return (
        <div className="flex flex-wrap gap-2">
            <Button
                type="button"
                size="sm"
                className="h-9 px-4 text-sm"
                onClick={() => onReview(true)}
            >
                核准
            </Button>
            <Button
                type="button"
                variant="secondary"
                className="h-9 px-4 text-sm"
                onClick={() => onReview(false)}
            >
                退回
            </Button>
        </div>
    );
}

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="min-w-0">
            <dt className="font-sans text-xs text-copy-muted">{label}</dt>
            <dd className="mt-0.5 font-sans text-sm break-words text-ink">{children}</dd>
        </div>
    );
}

function CorrectionCard({
    item,
    onReview
}: {
    item: AdminApplicationCorrection;
    onReview: (approved: boolean) => void;
}) {
    const nameChanged =
        item.requested_candidate_name !== undefined &&
        item.requested_candidate_name !== "" &&
        item.requested_candidate_name !== item.current_candidate_name;
    return (
        <li>
            <AdminPanel className="flex flex-col gap-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                        <p className="font-sans text-sm text-copy-muted">
                            {item.username}・{formatDate(item.created_at)}
                        </p>
                        <p className="font-sans text-base font-medium break-words text-ink">
                            {correctionProgram(item)}
                        </p>
                    </div>
                    <ReviewActions onReview={onReview} />
                </div>
                <dl className="grid gap-3 rounded-[var(--radius-small)] bg-ink/[0.03] p-3 sm:grid-cols-2">
                    <Meta label="目前准考證號碼">
                        <span className="font-mono">{item.current_candidate_number}</span>
                    </Meta>
                    <Meta label="申請改為">
                        <span className="font-mono font-bold">
                            {item.requested_candidate_number}
                        </span>
                    </Meta>
                    <Meta label="目前考生姓名">{item.current_candidate_name || "未填"}</Meta>
                    <Meta label="申請姓名">
                        {item.requested_candidate_name ? (
                            <span className={nameChanged ? "font-bold" : undefined}>
                                {item.requested_candidate_name}
                            </span>
                        ) : (
                            <span className="text-copy-muted">不變更</span>
                        )}
                    </Meta>
                </dl>
                <dl>
                    <Meta label="更正原因">
                        <span className="whitespace-pre-wrap">{item.reason}</span>
                    </Meta>
                </dl>
            </AdminPanel>
        </li>
    );
}

function TicketCard({
    item,
    onReview
}: {
    item: ApplicationServiceTicket;
    onReview: (approved: boolean) => void;
}) {
    return (
        <li>
            <AdminPanel className="flex flex-col gap-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                        <p className="font-sans text-sm text-copy-muted">
                            {item.username ?? "未知帳號"}・{formatDate(item.created_at)}
                        </p>
                        <p className="font-sans text-base font-medium break-words text-ink">
                            {ticketProgram(item)}
                        </p>
                        {item.school_name && (
                            <p className="font-mono text-xs text-copy-muted">
                                {item.program_identifier}
                            </p>
                        )}
                    </div>
                    <ReviewActions onReview={onReview} />
                </div>
                <dl>
                    <Meta label="申請原因">
                        <span className="whitespace-pre-wrap">{item.reason}</span>
                    </Meta>
                </dl>
            </AdminPanel>
        </li>
    );
}

function ReviewDialog({
    target,
    mfaCode,
    onClose,
    onReviewed
}: {
    target: ReviewTarget | null;
    mfaCode: string;
    onClose: () => void;
    onReviewed: (target: ReviewTarget) => void;
}) {
    const [reason, setReason] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const trimmed = reason.trim();
    const reasonMissing = target !== null && !target.approved && trimmed === "";

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        if (!target || reasonMissing) return;
        setPending(true);
        setError(null);
        const input = { approved: target.approved, reason: trimmed };
        try {
            if (target.kind === "correction") {
                await reviewApplicationCorrection(target.id, input, mfaCode || undefined);
            } else {
                await reviewApplicationServiceTicket(target.id, input, mfaCode || undefined);
            }
            onReviewed(target);
        } catch (cause) {
            setError(describeApplicationError(cause));
        } finally {
            setPending(false);
        }
    }

    const noun = target?.kind === "ticket" ? "追加校系申請" : "准考證更正申請";
    const action = target?.approved ? "核准" : "退回";

    return (
        <AdminDialog
            open={target !== null}
            onOpenChange={(open) => {
                if (!open) onClose();
            }}
            title={`${action}${noun}`}
            description={target?.summary}
        >
            <form onSubmit={submit} className="flex flex-col gap-3">
                <label className="flex flex-col gap-1">
                    <span className="font-sans text-xs text-copy-muted">
                        {target?.approved ? "備註（選填）" : "退回理由（必填，會顯示給學生）"}
                    </span>
                    <textarea
                        className={textareaClass}
                        value={reason}
                        required={!target?.approved}
                        maxLength={REVIEW_REASON_MAX_LENGTH}
                        onChange={(e) => setReason(e.target.value)}
                    />
                </label>
                {target?.approved && target.kind === "correction" ? (
                    <p className="font-sans text-sm text-copy-muted">
                        核准後會立即套用新的准考證號碼並重新配對放榜資料。
                    </p>
                ) : null}
                {error ? <ErrorText>{error}</ErrorText> : null}
                <div className="flex justify-end gap-2 pt-2">
                    <Button
                        type="button"
                        variant="secondary"
                        className="h-10 px-4 text-sm"
                        onClick={onClose}
                    >
                        取消
                    </Button>
                    <Button
                        type="submit"
                        variant={target?.approved ? "primary" : "danger"}
                        size="sm"
                        disabled={pending || reasonMissing}
                    >
                        {pending ? "處理中…" : `確認${action}`}
                    </Button>
                </div>
            </form>
        </AdminDialog>
    );
}
