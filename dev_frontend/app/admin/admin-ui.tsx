"use client";

// Shared building blocks for every /admin/* page — pulled out of
// admin-shell.tsx/page.tsx/admissions-view.tsx/audit-log-view.tsx/
// mail-routes-view.tsx/users-view.tsx, which had each independently
// redefined inputClass, describeError, Th, formatDate, and a Dialog frame.
// Reuses the site's own design tokens (radius-panel/radius-small,
// ink/surface/copy-muted) and, where one exists, the shared component from
// app/components — see docs/ui-standard.md.

import { AlertDialog, Dialog } from "radix-ui";
import { twMerge } from "tailwind-merge";
import { X } from "lucide-react";
import Button from "../components/button";
import PageHeader, { type PageHeaderProps } from "../components/page-header";
import {
    EmptyState as SharedEmptyState,
    LoadingState as SharedLoadingState,
    StatusBadge,
    statusBadgeClass,
    type BadgeTone as StatusBadgeTone
} from "../components/status";
import { formatDateTime } from "../lib/format";

export { describeError } from "../lib/describe-error";
export { ErrorText } from "../components/status";

/** Date + time for admin tables and records; "—" when missing. */
export function formatDate(iso?: string | null): string {
    return iso ? formatDateTime(iso) : "—";
}

/** The admin navigation groups, used as the PageHeader eyebrow. */
export type AdminGroup = "帳號審核" | "內容審核" | "招生資料" | "使用者服務" | "系統設定";

/** PageHeader with the fixed admin breadcrumb 「管理後台／{group}」 (just 「管理後台」
 * on the overview). */
export function AdminPageHeader({
    group,
    ...props
}: Omit<PageHeaderProps, "eyebrow"> & { group?: AdminGroup }) {
    return <PageHeader eyebrow={group ? `管理後台／${group}` : "管理後台"} {...props} />;
}

export const inputClass =
    "rounded-[var(--radius-small)] border border-ink/15 bg-surface px-3 py-2 font-sans text-sm text-ink outline-none focus:border-ink/40";

export const textareaClass = twMerge(inputClass, "min-h-20 w-full resize-y");

/** The card container class repeated (with slightly different borders/
 * shadows each time) across every admin page. Exported as a plain string too
 * so a non-div element (e.g. a `<form>`) can still use it directly. */
export const panelClassName = "rounded-[var(--radius-panel)] border border-ink/10 bg-surface p-5";

export function AdminPanel({
    className,
    children
}: {
    className?: string;
    children: React.ReactNode;
}) {
    return <div className={twMerge(panelClassName, className)}>{children}</div>;
}

export function Th({ children }: { children?: React.ReactNode }) {
    return (
        <th className="px-4 py-3 text-left font-sans text-xs font-bold tracking-wide text-copy-muted uppercase">
            {children}
        </th>
    );
}

export function Td({ children, className }: { children: React.ReactNode; className?: string }) {
    return (
        <td className={twMerge("px-4 py-3 font-sans text-sm text-ink", className)}>{children}</td>
    );
}

/** Wraps a `<table>` in the scroll/rounded/shadow shell every admin table
 * uses, plus the empty-state paragraph that goes under it. */
export function AdminTable({
    minWidth = 720,
    isEmpty,
    emptyLabel = "沒有符合條件的資料。",
    children
}: {
    minWidth?: number;
    isEmpty?: boolean;
    emptyLabel?: string;
    children: React.ReactNode;
}) {
    return (
        <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-ink/10 bg-surface">
            <table className="w-full font-sans text-sm" style={{ minWidth }}>
                <tbody className="[&>tr]:border-b [&>tr]:border-ink/5 [&>tr:last-child]:border-0">
                    {children}
                </tbody>
            </table>
            {isEmpty ? (
                <div className="p-4">
                    <SharedEmptyState compact title={emptyLabel} />
                </div>
            ) : null}
        </div>
    );
}

/** Admin status vocabulary, kept for existing call sites; maps onto the
 * shared StatusBadge tones. New code can pass StatusBadge tones directly. */
export type BadgeTone = "neutral" | "positive" | "warning" | "negative" | StatusBadgeTone;

const badgeToneMap: Record<BadgeTone, StatusBadgeTone> = {
    neutral: "neutral",
    positive: "success",
    warning: "pending",
    negative: "danger",
    pending: "pending",
    success: "success",
    danger: "danger"
};

/** StatusBadge size="sm" layout, for pills that must be another element. */
export const badgePillClass = statusBadgeClass({ tone: null, size: "sm" });

export const badgeToneClasses = Object.fromEntries(
    Object.entries(badgeToneMap).map(([tone, mapped]) => [
        tone,
        statusBadgeClass({ tone: mapped, size: "sm" })
    ])
) as Record<BadgeTone, string>;

/** Thin wrapper over StatusBadge (size="sm") using the admin tone names. */
export function Badge({
    tone = "neutral",
    className,
    children
}: {
    tone?: BadgeTone;
    className?: string;
    children: React.ReactNode;
}) {
    return (
        <StatusBadge tone={badgeToneMap[tone]} size="sm" className={className}>
            {children}
        </StatusBadge>
    );
}

/** Shared LoadingState; accepts labels that already end in 「…」. */
export function LoadingState({ label }: { label?: string }) {
    return <SharedLoadingState label={label?.replace(/…$/, "")} />;
}

type SharedEmptyStateProps = React.ComponentProps<typeof SharedEmptyState>;

/** Shared EmptyState, compact by default. `label` is the legacy single-line
 * form and becomes the title. */
export function EmptyState(
    props:
        | ({ label: string; title?: never } & Omit<SharedEmptyStateProps, "title">)
        | ({ label?: never } & SharedEmptyStateProps)
) {
    const { label, title, compact = true, ...rest } = props;
    return <SharedEmptyState title={label ?? title ?? ""} compact={compact} {...rest} />;
}

/** The Radix Dialog "frame" (overlay + centered card + title row + close
 * button) that users-view.tsx and admissions-view.tsx each copy-pasted
 * verbatim per dialog. Callers supply the body via children. */
export function AdminDialog({
    open,
    onOpenChange,
    title,
    description,
    maxWidth = "max-w-md",
    children
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: React.ReactNode;
    description?: React.ReactNode;
    maxWidth?: string;
    children: React.ReactNode;
}) {
    return (
        <Dialog.Root open={open} onOpenChange={onOpenChange}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[80] bg-ink/40" />
                <Dialog.Content
                    className={twMerge(
                        "fixed top-1/2 left-1/2 z-[90] flex max-h-[calc(100dvh-2.5rem)] w-[calc(100vw-2.5rem)] flex-col -translate-x-1/2 -translate-y-1/2 rounded-[var(--radius-panel)] bg-surface p-6 shadow-[var(--shadow-card)]",
                        maxWidth
                    )}
                >
                    <div className="flex shrink-0 items-start justify-between gap-4">
                        <div className="min-w-0 [overflow-wrap:anywhere]">
                            <Dialog.Title className="font-sans text-xl font-medium text-ink">
                                {title}
                            </Dialog.Title>
                            {description ? (
                                <p className="mt-1 font-sans text-sm text-copy-muted">
                                    {description}
                                </p>
                            ) : null}
                        </div>
                        <Dialog.Close asChild>
                            <button
                                type="button"
                                aria-label="關閉"
                                className="rounded-[var(--radius-small)] p-1.5 text-copy-muted hover:bg-ink/5 hover:text-ink"
                            >
                                <X aria-hidden className="h-5 w-5" />
                            </button>
                        </Dialog.Close>
                    </div>
                    <div className="mt-5 min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:none]">
                        <div className="flex min-w-0 flex-col gap-3">{children}</div>
                    </div>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}

/** Controlled counterpart of components/confirm-dialog.tsx (same look) for
 * admin flows that open the dialog from state and keep it open while the
 * action is pending; the caller closes it via onOpenChange. */
export function ConfirmDialog({
    open,
    onOpenChange,
    title,
    description,
    confirmLabel = "確認",
    cancelLabel = "取消",
    tone = "danger",
    pending = false,
    onConfirm
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: React.ReactNode;
    description?: React.ReactNode;
    confirmLabel?: string;
    cancelLabel?: string;
    tone?: "danger" | "primary";
    pending?: boolean;
    onConfirm: () => void;
}) {
    return (
        <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
            <AlertDialog.Portal>
                <AlertDialog.Overlay className="fixed inset-0 z-[80] bg-ink/40" />
                <AlertDialog.Content
                    {...(description ? {} : { "aria-describedby": undefined })}
                    className="fixed top-1/2 left-1/2 z-[90] flex max-h-[calc(100svh-2.5rem)] w-[calc(100vw-2.5rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-3 overflow-y-auto rounded-[var(--radius-panel)] bg-surface p-6 shadow-[var(--shadow-card)] sm:p-7"
                >
                    <AlertDialog.Title className="font-sans text-xl font-medium text-ink">
                        {title}
                    </AlertDialog.Title>
                    {description ? (
                        <AlertDialog.Description asChild>
                            <div className="font-sans text-base leading-relaxed text-copy-muted">
                                {description}
                            </div>
                        </AlertDialog.Description>
                    ) : null}
                    <div className="mt-3 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                        <AlertDialog.Cancel asChild>
                            <Button type="button" variant="secondary" size="base">
                                {cancelLabel}
                            </Button>
                        </AlertDialog.Cancel>
                        <Button
                            type="button"
                            variant={tone}
                            size="base"
                            disabled={pending}
                            onClick={onConfirm}
                        >
                            {pending ? "處理中…" : confirmLabel}
                        </Button>
                    </div>
                </AlertDialog.Content>
            </AlertDialog.Portal>
        </AlertDialog.Root>
    );
}
