import { useId, type ReactNode } from "react";
import { twMerge } from "tailwind-merge";

export interface PageHeaderProps {
    title: ReactNode;
    /** Small line above the title, e.g. the admin breadcrumb 「管理後台／帳號審核」. */
    eyebrow?: ReactNode;
    description?: ReactNode;
    /** The page's primary actions (新增、匯出、重新整理). */
    actions?: ReactNode;
    /** id for the h1; generated when omitted. */
    titleId?: string;
    className?: string;
    /** Page content. When given, header and content are wrapped in a
     * section labelled by the title, with the standard header gap. */
    children?: ReactNode;
}

/** Heading block for tool pages (account, admin): sans h1 with optional
 * eyebrow, description and actions. Actions sit beside the title on ≥sm
 * and drop below it on mobile. */
export default function PageHeader({
    title,
    eyebrow,
    description,
    actions,
    titleId,
    className,
    children
}: PageHeaderProps) {
    const generatedId = useId();
    const id = titleId ?? generatedId;
    const header = (
        <header
            className={twMerge(
                "flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between",
                !children && className
            )}
        >
            <div className="min-w-0">
                {eyebrow && <p className="mb-2 font-sans text-sm text-copy-muted">{eyebrow}</p>}
                <h1
                    id={id}
                    className="font-sans text-3xl leading-tight font-medium tracking-[-0.02em] break-words text-ink sm:text-4xl"
                >
                    {title}
                </h1>
                {description && (
                    <p className="mt-2 font-sans text-base leading-relaxed text-copy-muted">
                        {description}
                    </p>
                )}
            </div>
            {actions && <div className="flex shrink-0 flex-wrap items-center gap-3">{actions}</div>}
        </header>
    );

    if (!children) return header;
    return (
        <section
            aria-labelledby={id}
            className={twMerge("flex flex-col gap-6 sm:gap-8", className)}
        >
            {header}
            {children}
        </section>
    );
}
