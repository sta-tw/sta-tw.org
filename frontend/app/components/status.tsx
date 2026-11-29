import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { twMerge } from "tailwind-merge";
import { describeError } from "../lib/describe-error";
import type { ResourceState } from "../lib/use-resource";
import Button from "./button";

export function LoadingState({ label = "載入中" }: { label?: string }) {
    return (
        <div role="status" className="flex items-center justify-center gap-3 py-12 text-copy-muted">
            <Loader2 aria-hidden className="size-6 animate-spin" />
            <span className="font-sans text-base">{label}…</span>
        </div>
    );
}

/** Inline alert line for a failed action; renders nothing without text. */
export function ErrorText({ children }: { children: ReactNode }) {
    if (!children) return null;
    return (
        <p role="alert" className="font-sans text-base text-danger">
            {children}
        </p>
    );
}

/** Polite live-region line for a finished action ("已儲存。"). Stays mounted
 * (hidden while empty) so screen readers announce text set later. */
export function StatusText({
    tone = "neutral",
    children
}: {
    tone?: "neutral" | "success";
    children: ReactNode;
}) {
    return (
        <p
            role="status"
            className={twMerge(
                "font-sans text-base empty:hidden",
                tone === "success" ? "font-medium text-ink" : "text-copy-muted"
            )}
        >
            {children || null}
        </p>
    );
}

/** Submit row for settings forms: the save button (or a custom one passed
 * as children, e.g. wrapped in a ConfirmDialog), the saved notice and the
 * error line. */
export function SaveBar({
    pending,
    saved,
    error,
    label = "儲存",
    pendingLabel = "儲存中…",
    savedText = "已儲存。",
    children
}: {
    pending: boolean;
    saved: boolean;
    error: string | null;
    label?: string;
    pendingLabel?: string;
    savedText?: string;
    children?: ReactNode;
}) {
    return (
        <div className="flex flex-wrap items-center gap-4">
            {children || (
                <Button type="submit" size="base" disabled={pending}>
                    {pending ? pendingLabel : label}
                </Button>
            )}
            <StatusText>{saved ? savedText : null}</StatusText>
            <ErrorText>{error}</ErrorText>
        </div>
    );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
    return (
        <div className="flex flex-col items-start gap-4 py-6">
            <ErrorText>{describeError(error)}</ErrorText>
            {onRetry && (
                <Button variant="secondary" size="base" onClick={onRetry}>
                    重新載入
                </Button>
            )}
        </div>
    );
}

export function EmptyState({
    title,
    description,
    action,
    compact = false
}: {
    title: string;
    description?: ReactNode;
    action?: ReactNode;
    /** Smaller padding and type, for empty tables and dense panels. */
    compact?: boolean;
}) {
    return (
        <div
            className={twMerge(
                "flex flex-col items-center gap-3 rounded-[var(--radius-panel)] border border-dashed border-ink/20 px-5 py-12 text-center",
                compact && "gap-2 rounded-[var(--radius-control)] px-4 py-8"
            )}
        >
            <p
                className={twMerge(
                    "font-sans text-lg font-medium text-ink",
                    compact && "text-base"
                )}
            >
                {title}
            </p>
            {description && (
                <p
                    className={twMerge(
                        "max-w-md font-sans text-base text-copy-muted",
                        compact && "text-sm"
                    )}
                >
                    {description}
                </p>
            )}
            {action && <div className="mt-2">{action}</div>}
        </div>
    );
}

/** Loading / error branches for a useResource state; renders `children`
 * with the data once ready. `renderError` handles special errors (e.g.
 * verification_required) and returns undefined to fall back to ErrorState. */
export function Resource<T>({
    state,
    reload,
    loadingLabel,
    renderError,
    children
}: {
    state: ResourceState<T>;
    reload?: () => void;
    loadingLabel?: string;
    renderError?: (error: unknown) => ReactNode | undefined;
    children: (data: T) => ReactNode;
}) {
    if (state.status === "loading") return <LoadingState label={loadingLabel} />;
    if (state.status === "error") {
        return renderError?.(state.error) ?? <ErrorState error={state.error} onRetry={reload} />;
    }
    return children(state.data);
}

export type BadgeTone = "neutral" | "pending" | "success" | "danger";
export type BadgeSize = "base" | "sm";

const badgeTones: Record<BadgeTone, string> = {
    neutral: "bg-ink/8 text-ink",
    pending: "bg-accent-yellow text-ink",
    success: "bg-accent-green text-ink",
    danger: "bg-danger/10 text-danger"
};

const badgeSizes: Record<BadgeSize, string> = {
    base: "px-3 py-1 text-sm",
    sm: "px-2.5 py-0.5 text-xs"
};

/** StatusBadge's classes, for the rare pill that must be another element
 * (e.g. a badge-shaped dialog trigger). `tone: null` returns the layout
 * only, for callers supplying their own colors. */
export function statusBadgeClass({
    tone = "neutral",
    size = "base"
}: { tone?: BadgeTone | null; size?: BadgeSize } = {}) {
    return twMerge(
        "inline-flex shrink-0 items-center rounded-full font-sans font-medium whitespace-nowrap",
        badgeSizes[size],
        tone && badgeTones[tone]
    );
}

export function StatusBadge({
    tone = "neutral",
    size = "base",
    className,
    children
}: {
    tone?: BadgeTone;
    /** "sm" for dense tables and lists. */
    size?: BadgeSize;
    className?: string;
    children: ReactNode;
}) {
    return (
        <span className={twMerge(statusBadgeClass({ tone, size }), className, "whitespace-nowrap")}>
            {children}
        </span>
    );
}
