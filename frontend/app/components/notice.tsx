import { AlertCircle, AlertTriangle, CheckCircle2, Info, type LucideIcon } from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { twMerge } from "tailwind-merge";

export type NoticeTone = "info" | "warning" | "danger" | "success";

const toneClasses: Record<NoticeTone, { box: string; icon: string }> = {
    info: { box: "border-ink/10 bg-ink/[0.03]", icon: "text-copy-muted" },
    warning: { box: "border-accent-yellow-deep bg-accent-yellow-light", icon: "text-ink" },
    danger: { box: "border-danger/30 bg-danger/5", icon: "text-danger" },
    success: { box: "border-accent-green-strong bg-accent-green/60", icon: "text-ink" }
};

const toneIcons: Record<NoticeTone, LucideIcon> = {
    info: Info,
    warning: AlertTriangle,
    danger: AlertCircle,
    success: CheckCircle2
};

type NoticeProps = Omit<ComponentPropsWithoutRef<"div">, "title"> & {
    tone?: NoticeTone;
    title?: ReactNode;
    /** Replaces the tone's default icon; `false` hides it. */
    icon?: ReactNode | false;
    /** Shown after the text, e.g. a 「前往驗證」 button. */
    actions?: ReactNode;
};

/** Inline callout for page-level hints and warnings (verification needed,
 * submission rules, failed loads). Static by default — pass role="alert"
 * or role="status" when it appears in response to an action. */
export default function Notice({
    tone = "info",
    title,
    icon,
    actions,
    className,
    children,
    ...props
}: NoticeProps) {
    const DefaultIcon = toneIcons[tone];
    const tones = toneClasses[tone];
    return (
        <div
            className={twMerge(
                "flex gap-3 rounded-[var(--radius-control)] border p-4 font-sans text-sm text-ink",
                tones.box,
                className
            )}
            {...props}
        >
            {icon !== false && (
                <span aria-hidden className={twMerge("mt-px shrink-0 [&>svg]:size-5", tones.icon)}>
                    {icon ?? <DefaultIcon />}
                </span>
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
                {title && <p className="text-base font-medium text-ink">{title}</p>}
                {children && <div className="leading-relaxed">{children}</div>}
                {actions && <div className="mt-2 flex flex-wrap gap-3">{actions}</div>}
            </div>
        </div>
    );
}
