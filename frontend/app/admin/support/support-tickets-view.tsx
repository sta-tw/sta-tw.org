"use client";

import { useEffect, useRef, useState } from "react";
import { twMerge } from "tailwind-merge";
import { Loader2, Lock, Paperclip, RefreshCw, Send } from "lucide-react";
import Button from "../../components/button";
import Field from "../../components/field";
import { Textarea } from "../../components/input";
import Notice from "../../components/notice";
import Select from "../../components/select";
import { StatusBadge, type BadgeTone } from "../../components/status";
import {
    adminCloseSupportTicket,
    adminGetSupportAttachmentDownload,
    adminGetSupportTicket,
    adminListSupportTickets,
    adminReplySupportTicket,
    SUPPORT_MESSAGE_MAX_LENGTH,
    type SupportAttachment,
    type SupportMessage,
    type SupportTicket,
    type SupportTicketDetail,
    type SupportTicketStatus
} from "../../lib/api/admin";
import { formatBytes } from "../../lib/format";
import { useAdmin } from "../admin-context";
import {
    AdminPageHeader,
    AdminPanel,
    ConfirmDialog,
    describeError,
    EmptyState,
    ErrorText,
    formatDate,
    LoadingState
} from "../admin-ui";

const PAGE_SIZE = 50;

type StatusFilter = "all" | SupportTicketStatus;

const statusLabel: Record<SupportTicketStatus, string> = {
    open: "新客服單",
    waiting_staff: "等待客服回覆",
    waiting_user: "等待使用者回覆",
    closed: "已結案",
    spam: "垃圾訊息"
};

const statusTone: Record<SupportTicketStatus, BadgeTone> = {
    open: "pending",
    waiting_staff: "pending",
    waiting_user: "neutral",
    closed: "success",
    spam: "danger"
};

const filterOptions: { value: StatusFilter; label: string }[] = [
    { value: "all", label: "全部" },
    { value: "open", label: statusLabel.open },
    { value: "waiting_staff", label: statusLabel.waiting_staff },
    { value: "waiting_user", label: statusLabel.waiting_user },
    { value: "closed", label: statusLabel.closed },
    { value: "spam", label: statusLabel.spam }
];

const categoryLabel: Record<string, string> = {
    account: "帳號",
    admissions: "招生資訊",
    brochure: "簡章",
    results: "榜單",
    candidate_number: "准考證號碼",
    willingness: "意願調查",
    technical: "技術問題",
    other: "其他"
};

const authorLabel: Record<SupportMessage["author_type"], string> = {
    user: "使用者",
    admin: "客服",
    system: "系統"
};

const sourceLabel: Record<string, string> = {
    website: "網站",
    discord: "Discord",
    email: "電子郵件",
    system: "系統"
};

const isFinished = (status: SupportTicketStatus) => status === "closed" || status === "spam";

const requesterOf = (ticket: SupportTicket) =>
    ticket.requester?.username
        ? `@${ticket.requester.username}`
        : ticket.requester?.email || "未登入使用者";

export default function SupportTicketsView() {
    const { mfaCode } = useAdmin();
    const [filter, setFilter] = useState<StatusFilter>("all");
    const [tickets, setTickets] = useState<SupportTicket[]>([]);
    const [hasMore, setHasMore] = useState(false);
    const [listLoading, setListLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [listError, setListError] = useState<string | null>(null);
    const [reloadKey, setReloadKey] = useState(0);
    const [selectedID, setSelectedID] = useState<string | null>(null);
    const detailRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        let active = true;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setListLoading(true);
        setListError(null);
        adminListSupportTickets(
            { status: filter === "all" ? undefined : filter, limit: PAGE_SIZE },
            mfaCode || undefined
        )
            .then(({ data }) => {
                if (!active) return;
                setTickets(data);
                setHasMore(data.length === PAGE_SIZE);
            })
            .catch((cause) => {
                if (active) setListError(describeError(cause));
            })
            .finally(() => {
                if (active) setListLoading(false);
            });
        return () => {
            active = false;
        };
    }, [filter, mfaCode, reloadKey]);

    async function loadMore() {
        if (loadingMore) return;
        setLoadingMore(true);
        setListError(null);
        try {
            const { data } = await adminListSupportTickets(
                {
                    status: filter === "all" ? undefined : filter,
                    limit: PAGE_SIZE,
                    offset: tickets.length
                },
                mfaCode || undefined
            );
            setTickets((current) => [...current, ...data]);
            setHasMore(data.length === PAGE_SIZE);
        } catch (cause) {
            setListError(describeError(cause));
        } finally {
            setLoadingMore(false);
        }
    }

    function select(ticketID: string) {
        setSelectedID(ticketID);
        if (window.matchMedia("(max-width: 1023px)").matches) {
            requestAnimationFrame(() =>
                detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
            );
        }
    }

    function updateTicket(ticket: SupportTicket) {
        setTickets((current) =>
            current.map((item) => (item.id === ticket.id ? { ...item, ...ticket } : item))
        );
    }

    return (
        <AdminPageHeader
            group="使用者服務"
            title="客服單"
            description="回覆使用者提出的問題；回覆後狀態會改為「等待使用者回覆」，處理完成再結案。"
            actions={
                <>
                    <Select
                        compact
                        aria-label="狀態篩選"
                        wrapperClassName="w-44"
                        options={filterOptions}
                        value={filter}
                        onChange={(event) => {
                            setTickets([]);
                            setSelectedID(null);
                            setFilter(event.target.value as StatusFilter);
                        }}
                    />
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="gap-2"
                        disabled={listLoading}
                        onClick={() => setReloadKey((key) => key + 1)}
                    >
                        {listLoading ? (
                            <Loader2 aria-hidden className="size-4 animate-spin" />
                        ) : (
                            <RefreshCw aria-hidden className="size-4" />
                        )}
                        重新整理
                    </Button>
                </>
            }
        >
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(17rem,0.8fr)_minmax(0,1.6fr)]">
                <AdminPanel className="overflow-hidden p-0">
                    <div className="flex items-center justify-between gap-3 border-b border-ink/10 px-4 py-4 sm:px-5">
                        <h2 className="font-sans text-xl font-medium text-ink">客服單列表</h2>
                        <span className="font-sans text-sm whitespace-nowrap text-copy-muted">
                            {tickets.length}
                            {hasMore ? "+" : ""} 件
                        </span>
                    </div>
                    {listError ? (
                        <div className="p-5">
                            <ErrorText>{listError}</ErrorText>
                        </div>
                    ) : null}
                    {listLoading ? (
                        <LoadingState label="載入客服單…" />
                    ) : tickets.length === 0 && !listError ? (
                        <div className="p-4 sm:p-5">
                            <EmptyState label="目前沒有符合條件的客服單。" />
                        </div>
                    ) : (
                        <ul className="divide-y divide-ink/10">
                            {tickets.map((ticket) => (
                                <li key={ticket.id}>
                                    <button
                                        type="button"
                                        aria-pressed={selectedID === ticket.id}
                                        onClick={() => select(ticket.id)}
                                        className={twMerge(
                                            "w-full border-l-4 px-4 py-4 text-left transition sm:px-5",
                                            selectedID === ticket.id
                                                ? "border-accent-yellow-deep bg-accent-yellow-light"
                                                : "border-transparent hover:bg-ink/[0.025]"
                                        )}
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <span className="font-sans text-xs text-copy-muted">
                                                #{ticket.ticket_number}・
                                                {categoryLabel[ticket.category] ?? ticket.category}
                                            </span>
                                            <StatusBadge size="sm" tone={statusTone[ticket.status]}>
                                                {statusLabel[ticket.status]}
                                            </StatusBadge>
                                        </div>
                                        <p className="mt-2 line-clamp-2 font-sans text-base font-medium break-words text-ink">
                                            {ticket.subject}
                                        </p>
                                        <p className="mt-1 font-sans text-sm break-all text-copy-muted">
                                            {requesterOf(ticket)}・{formatDate(ticket.updated_at)}
                                        </p>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    {!listLoading && hasMore ? (
                        <div className="flex justify-center border-t border-ink/10 p-3">
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={loadingMore}
                                onClick={() => void loadMore()}
                            >
                                {loadingMore ? "載入中…" : "載入更多"}
                            </Button>
                        </div>
                    ) : null}
                </AdminPanel>

                <div ref={detailRef} className="min-w-0 scroll-mt-32">
                    {selectedID ? (
                        <TicketDetail
                            key={selectedID}
                            ticketID={selectedID}
                            mfaCode={mfaCode}
                            onTicketChange={updateTicket}
                        />
                    ) : (
                        <EmptyState label="從列表選取一張客服單以檢視對話。" />
                    )}
                </div>
            </div>
        </AdminPageHeader>
    );
}

function TicketDetail({
    ticketID,
    mfaCode,
    onTicketChange
}: {
    ticketID: string;
    mfaCode: string;
    onTicketChange: (ticket: SupportTicket) => void;
}) {
    const [detail, setDetail] = useState<SupportTicketDetail | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [reply, setReply] = useState("");
    const [replying, setReplying] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);
    const [confirmClose, setConfirmClose] = useState(false);
    const [closing, setClosing] = useState(false);
    const [downloadingID, setDownloadingID] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        adminGetSupportTicket(ticketID, mfaCode || undefined)
            .then(({ data }) => {
                if (active) setDetail(data);
            })
            .catch((cause) => {
                if (active) setLoadError(describeError(cause));
            });
        return () => {
            active = false;
        };
    }, [ticketID, mfaCode]);

    async function sendReply(event: React.FormEvent) {
        event.preventDefault();
        const body = reply.trim();
        if (!detail || !body || replying) return;
        setReplying(true);
        setActionError(null);
        try {
            const { data: message } = await adminReplySupportTicket(
                ticketID,
                body,
                mfaCode || undefined
            );
            const ticket: SupportTicket = {
                ...detail.ticket,
                status: "waiting_user",
                updated_at: message.created_at
            };
            setDetail({ ticket, messages: [...detail.messages, message] });
            onTicketChange(ticket);
            setReply("");
        } catch (cause) {
            setActionError(describeError(cause));
        } finally {
            setReplying(false);
        }
    }

    async function closeTicket() {
        if (!detail || closing) return;
        setClosing(true);
        setActionError(null);
        try {
            const { data: ticket } = await adminCloseSupportTicket(ticketID, mfaCode || undefined);
            setDetail({ ...detail, ticket: { ...detail.ticket, ...ticket } });
            onTicketChange(ticket);
            setConfirmClose(false);
        } catch (cause) {
            setActionError(describeError(cause));
            setConfirmClose(false);
        } finally {
            setClosing(false);
        }
    }

    async function openAttachment(attachment: SupportAttachment) {
        if (downloadingID) return;
        setDownloadingID(attachment.id);
        setActionError(null);
        // Opened during the click so popup blockers allow the new tab.
        const tab = window.open("", "_blank");
        try {
            const { url } = await adminGetSupportAttachmentDownload(
                ticketID,
                attachment.id,
                mfaCode || undefined
            );
            if (tab) {
                tab.opener = null;
                tab.location.href = url;
            } else {
                window.location.assign(url);
            }
        } catch (cause) {
            tab?.close();
            setActionError(describeError(cause));
        } finally {
            setDownloadingID(null);
        }
    }

    if (loadError) {
        return (
            <AdminPanel>
                <ErrorText>{loadError}</ErrorText>
            </AdminPanel>
        );
    }
    if (!detail) {
        return (
            <AdminPanel>
                <LoadingState label="載入客服單內容…" />
            </AdminPanel>
        );
    }

    const { ticket, messages } = detail;
    const finished = isFinished(ticket.status);

    return (
        <AdminPanel className="sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-ink/10 pb-4">
                <div className="min-w-0">
                    <p className="font-sans text-xs text-copy-muted">
                        #{ticket.ticket_number}・{categoryLabel[ticket.category] ?? ticket.category}
                    </p>
                    <h2 className="mt-1 font-sans text-xl font-medium break-words text-ink sm:text-2xl">
                        {ticket.subject}
                    </h2>
                    <p className="mt-1 font-sans text-sm break-all text-copy-muted">
                        {requesterOf(ticket)}
                        {ticket.requester?.username && ticket.requester.email
                            ? `・${ticket.requester.email}`
                            : ""}
                    </p>
                    <p className="mt-1 font-sans text-xs text-copy-muted">
                        建立於 {formatDate(ticket.created_at)}・最後更新{" "}
                        {formatDate(ticket.updated_at)}
                        {ticket.closed_at ? `・結案於 ${formatDate(ticket.closed_at)}` : ""}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <StatusBadge tone={statusTone[ticket.status]}>
                        {statusLabel[ticket.status]}
                    </StatusBadge>
                    {!finished ? (
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="gap-2"
                            onClick={() => setConfirmClose(true)}
                        >
                            <Lock aria-hidden className="size-4" />
                            結案
                        </Button>
                    ) : null}
                </div>
            </div>

            <ol className="mt-4 flex flex-col gap-3" aria-label="對話紀錄">
                {messages.length === 0 ? (
                    <li className="font-sans text-sm text-copy-muted">沒有訊息。</li>
                ) : null}
                {messages.map((message) => {
                    const fromStaff = message.author_type === "admin";
                    return (
                        <li
                            key={message.id}
                            className={twMerge(
                                "flex flex-col gap-1",
                                fromStaff ? "items-end" : "items-start"
                            )}
                        >
                            <p className="font-sans text-xs text-copy-muted">
                                {authorLabel[message.author_type] ?? message.author_type}・
                                {sourceLabel[message.source_platform] ?? message.source_platform}・
                                {formatDate(message.created_at)}
                                {message.edited_at ? "（已編輯）" : ""}
                            </p>
                            <div
                                className={twMerge(
                                    "max-w-[min(100%,36rem)] rounded-[var(--radius-control)] px-4 py-3",
                                    fromStaff
                                        ? "bg-accent-green-strong/50"
                                        : message.author_type === "system"
                                          ? "bg-accent-yellow-light"
                                          : "bg-ink/[0.05]"
                                )}
                            >
                                <p className="font-sans text-sm leading-6 break-words whitespace-pre-wrap text-ink">
                                    {message.status === "deleted" ? (
                                        <span className="text-copy-muted">（訊息已刪除）</span>
                                    ) : (
                                        message.body
                                    )}
                                </p>
                                {message.attachments?.length ? (
                                    <ul className="mt-2 flex flex-col gap-1.5">
                                        {message.attachments.map((attachment) => (
                                            <li key={attachment.id}>
                                                <button
                                                    type="button"
                                                    disabled={downloadingID !== null}
                                                    onClick={() => void openAttachment(attachment)}
                                                    className="inline-flex max-w-full items-start gap-1.5 text-left font-sans text-sm text-ink underline underline-offset-4 disabled:opacity-60"
                                                >
                                                    {downloadingID === attachment.id ? (
                                                        <Loader2
                                                            aria-hidden
                                                            className="mt-0.5 size-4 shrink-0 animate-spin"
                                                        />
                                                    ) : (
                                                        <Paperclip
                                                            aria-hidden
                                                            className="mt-0.5 size-4 shrink-0"
                                                        />
                                                    )}
                                                    <span className="min-w-0 break-all">
                                                        {attachment.original_name}（
                                                        {formatBytes(attachment.file_size_bytes)}）
                                                    </span>
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                ) : null}
                            </div>
                        </li>
                    );
                })}
            </ol>

            {actionError ? (
                <div className="mt-4">
                    <ErrorText>{actionError}</ErrorText>
                </div>
            ) : null}

            {finished ? (
                <Notice className="mt-5">
                    這張客服單已{statusLabel[ticket.status]}，無法再回覆。
                </Notice>
            ) : (
                <form
                    onSubmit={sendReply}
                    className="mt-5 flex flex-col gap-3 border-t border-ink/10 pt-5"
                >
                    <Field label="回覆使用者" hint="送出後使用者會收到通知。">
                        <Textarea
                            className="min-h-28 text-sm"
                            value={reply}
                            maxLength={SUPPORT_MESSAGE_MAX_LENGTH}
                            onChange={(event) => setReply(event.target.value)}
                        />
                    </Field>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <span className="font-sans text-sm text-copy-muted">
                            {reply.length.toLocaleString("zh-TW")} /{" "}
                            {SUPPORT_MESSAGE_MAX_LENGTH.toLocaleString("zh-TW")}
                        </span>
                        <Button
                            type="submit"
                            size="sm"
                            className="gap-2"
                            disabled={replying || !reply.trim()}
                        >
                            {replying ? (
                                <Loader2 aria-hidden className="size-4 animate-spin" />
                            ) : (
                                <Send aria-hidden className="size-4" />
                            )}
                            {replying ? "送出中…" : "送出回覆"}
                        </Button>
                    </div>
                </form>
            )}

            <ConfirmDialog
                open={confirmClose}
                onOpenChange={(open) => !closing && setConfirmClose(open)}
                title="結案這張客服單？"
                description="結案後無法再回覆；使用者若仍有問題可重新開啟。"
                confirmLabel="確認結案"
                pending={closing}
                onConfirm={() => void closeTicket()}
            />
        </AdminPanel>
    );
}
