import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkMath from "remark-math";
import remarkBreaks from "remark-breaks";
import remarkDirective from "remark-directive";
import remarkGfm from "remark-gfm";
import { visit } from "unist-util-visit";

type DirectiveData = {
    directiveLabel?: boolean | null;
    hName?: string;
    hProperties?: Record<string, unknown>;
};

type DirectiveChild = {
    type: string;
    data?: DirectiveData;
    children?: DirectiveChild[];
    value?: string;
};

type DirectiveNode = {
    type: "containerDirective";
    name: string;
    children: DirectiveChild[];
    data?: DirectiveData;
};

const directiveLabelNames = new Set([
    "spoiler",
    "warning",
    "note",
    "tip",
    "important",
    "caution",
    "danger"
]);

/** Normalize HackMD image sizes and callout labels outside fenced code. */
function normalizeMarkdown(markdown: string): string {
    const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
    const output: string[] = [];
    let fence: { marker: "`" | "~"; length: number } | null = null;

    for (const line of lines) {
        const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
        if (fence) {
            output.push(line);
            if (
                fenceMatch &&
                fenceMatch[1][0] === fence.marker &&
                fenceMatch[1].length >= fence.length &&
                !fenceMatch[2].trim()
            ) {
                fence = null;
            }
            continue;
        }

        if (fenceMatch) {
            fence = { marker: fenceMatch[1][0] as "`" | "~", length: fenceMatch[1].length };
            output.push(line);
            continue;
        }

        const directive = line.match(
            /^([ \t]{0,3})(:{3,})[ \t]*(spoiler|warning|note|tip|important|caution|danger)(?:[ \t]+(.*?))?[ \t]*$/i
        );
        if (!directive) {
            output.push(
                line.replace(
                    /^( {0,3}!\[[^\]\n]*\]\(https?:\/\/[^\s<>()]+)[ \t]+=(100|[1-9][0-9]?)%x\)[ \t]*$/i,
                    '$1 "sta-image-width:$2%")'
                )
            );
            continue;
        }

        const label = directive[4]?.trim();
        if (!label || label.startsWith("[") || label.startsWith("{")) {
            output.push(line.replace(/^( {0,3}:{3,})[ \t]+/, "$1"));
            continue;
        }

        const escapedLabel = label.replace(/\\/g, "\\\\").replace(/\]/g, "\\]");
        output.push(`${directive[1]}${directive[2]}${directive[3]}[${escapedLabel}]`);
    }

    return output.join("\n");
}

const calloutClasses: Record<string, string> = {
    warning: "border-callout-warning bg-callout-warning/10",
    note: "border-callout-note bg-callout-note/10",
    tip: "border-callout-tip bg-callout-tip/10",
    important: "border-callout-important bg-callout-important/10",
    caution: "border-callout-caution bg-callout-caution/10",
    danger: "border-callout-danger bg-callout-danger/10"
};

function remarkCallouts() {
    return (tree: Parameters<typeof visit>[0]) => {
        visit(tree, "containerDirective", (matchedNode) => {
            const node = matchedNode as unknown as DirectiveNode;
            const data = (node.data ??= {});
            if (node.name.toLowerCase() === "spoiler") {
                data.hName = "details";
                data.hProperties = {
                    className: [
                        "rounded-[var(--radius-control)] border border-ink/10 bg-ink/[0.03] px-4 py-3 text-ink"
                    ]
                };

                const label = node.children.find(
                    (child) => child.type === "paragraph" && child.data?.directiveLabel
                );
                if (label) {
                    label.data = { ...label.data, hName: "summary" };
                } else {
                    node.children.unshift({
                        type: "paragraph",
                        data: { hName: "summary" },
                        children: [{ type: "text", value: "展開內容" }]
                    });
                }
                return;
            }

            const name = node.name.toLowerCase();
            const theme = calloutClasses[name] ?? "border-ink/20 bg-ink/[0.03]";
            data.hName = "aside";
            data.hProperties = {
                className: [
                    `rounded-[var(--radius-control)] border-l-4 px-4 py-3 text-ink ${theme}`
                ]
            };

            const label = node.children.find(
                (child) => child.type === "paragraph" && child.data?.directiveLabel
            );
            if (label) {
                label.data = { ...label.data, hName: "strong" };
            } else if (!directiveLabelNames.has(name) && node.children.length === 0) {
                node.children.push({
                    type: "paragraph",
                    children: [{ type: "text", value: name }]
                });
            }
        });
    };
}

/** Convert legacy color markup with plain text content to a styled span. */
function remarkLegacyColors() {
    return (tree: Parameters<typeof visit>[0]) => {
        visit(tree, "html", (matchedNode, index, parent: { children: DirectiveChild[] } | undefined) => {
            if (index === undefined || !parent) return;
            const nodes = parent.children;
            const opening = matchedNode as DirectiveChild;
            const color = opening.value?.match(
                /^<font[ \t]+color=(["'])[ \t]*(#[\da-f]{6})[ \t]*\1[ \t]*>$/i
            )?.[2];
            const content = nodes[index + 1];
            const closing = nodes[index + 2];
            if (
                !color ||
                content?.type !== "text" ||
                closing?.type !== "html" ||
                closing.value?.toLowerCase() !== "</font>"
            ) return;

            nodes.splice(index, 3, {
                type: "legacyColor",
                data: { hName: "span", hProperties: { style: `color:${color}` } },
                children: [content]
            });
            return index + 1;
        });
    };
}

function createComponents(article: boolean): Components {
    return {
        h1: ({ children }) => (
            <h1 className={`mt-5 font-semibold leading-tight ${article ? "text-3xl" : "text-2xl"}`}>
                {children}
            </h1>
        ),
        h2: ({ children }) => (
            <h2 className={`mt-5 font-semibold leading-tight ${article ? "text-2xl" : "text-xl"}`}>
                {children}
            </h2>
        ),
        h3: ({ children }) => (
            <h3 className={`mt-4 font-semibold leading-snug ${article ? "text-xl" : "text-lg"}`}>
                {children}
            </h3>
        ),
        h4: ({ children }) => <h4 className="mt-3 text-lg font-semibold leading-snug">{children}</h4>,
        h5: ({ children }) => <h5 className="mt-3 text-base font-semibold leading-snug">{children}</h5>,
        h6: ({ children }) => (
            <h6 className="mt-2 text-sm font-semibold uppercase tracking-wide text-copy-muted">
                {children}
            </h6>
        ),
        a: ({ href, children }) => (
            <a
                href={href}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="underline decoration-ink/30 underline-offset-4 hover:decoration-ink"
            >
                {children}
            </a>
        ),
        blockquote: ({ children }) => (
            <blockquote className="border-l-4 border-accent-green-strong pl-4 text-copy-muted">
                {children}
            </blockquote>
        ),
        ul: ({ children }) => (
            <ul className="list-disc space-y-1 pl-6 marker:text-copy-muted">{children}</ul>
        ),
        ol: ({ children }) => (
            <ol className="list-decimal space-y-1 pl-6 marker:text-copy-muted">{children}</ol>
        ),
        details: ({ children, className }) => (
            <details className={className}>{children}</details>
        ),
        summary: ({ children }) => (
            <summary className="cursor-pointer font-medium marker:text-copy-muted">{children}</summary>
        ),
        aside: ({ children, className }) => <aside className={className}>{children}</aside>,
        code: ({ children, className }) =>
            className ? (
                <code className={`block bg-transparent p-0 text-inherit ${className}`}>
                    {children}
                </code>
            ) : (
                <code className="rounded bg-ink/5 px-1.5 py-0.5 text-[0.9em]">{children}</code>
            ),
        pre: ({ children }) => (
            <pre className="max-w-full overflow-x-auto rounded-lg bg-ink/5 p-4 text-sm leading-6">
                {children}
            </pre>
        ),
        img: ({ src, alt, title }) => {
            const width = title?.match(/^sta-image-width:(100|[1-9][0-9]?)%$/)?.[1];
            if (!src) return null;
            return (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                    src={src}
                    alt={alt ?? ""}
                    title={width ? undefined : title}
                    style={width ? { width: `${width}%` } : undefined}
                    loading="lazy"
                    className="mx-auto h-auto max-w-full rounded-lg"
                />
            );
        },
        table: ({ children }) => (
            <div className="max-w-full overflow-x-auto">
                <table className="min-w-full border-collapse text-left">{children}</table>
            </div>
        ),
        th: ({ children }) => (
            <th className="border border-ink/15 px-3 py-2 font-medium">{children}</th>
        ),
        td: ({ children }) => (
            <td className="border border-ink/15 px-3 py-2 align-top">{children}</td>
        ),
        hr: () => <hr className="w-full border-ink/15" />
    };
}

/** Render author-submitted CommonMark and GitHub-flavored Markdown safely. */
export default function Markdown({
    markdown,
    size = "base"
}: {
    markdown: string;
    size?: "base" | "article";
}) {
    const article = size === "article";
    return (
        <div
            className={`flex flex-col break-words text-ink ${
                article
                    ? "gap-4 font-sans text-base leading-8 sm:text-lg sm:leading-9"
                    : "gap-3 font-sans text-base leading-7"
            }`}
        >
            <ReactMarkdown
                remarkPlugins={[
                    remarkGfm,
                    remarkBreaks,
                    remarkDirective,
                    remarkCallouts,
                    remarkMath,
                    remarkLegacyColors
                ]}
                rehypePlugins={[[rehypeKatex, { output: "mathml", trust: false, maxExpand: 200, maxSize: 20 }]]}
                components={createComponents(article)}
            >
                {normalizeMarkdown(markdown)}
            </ReactMarkdown>
        </div>
    );
}
