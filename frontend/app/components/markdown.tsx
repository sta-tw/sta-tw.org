import { Fragment, type ReactNode } from "react";

// A deliberately small Markdown subset for user-written text (profile bios, articles):
// paragraphs, line breaks, ## / ### headings, > quotes, - / 1. lists, **bold**, *italic*,
// `code` and [links](https://…).
// Everything else renders as plain text, and React escapes all of it.

const INLINE = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

function renderInline(text: string): ReactNode[] {
    return text.split(INLINE).map((token, index) => {
        if (!token) return null;
        let match = token.match(/^\*\*(.+)\*\*$/);
        if (match) return <strong key={index}>{match[1]}</strong>;
        match = token.match(/^\*(.+)\*$/);
        if (match) return <em key={index}>{match[1]}</em>;
        match = token.match(/^`(.+)`$/);
        if (match)
            return (
                <code key={index} className="rounded bg-ink/5 px-1.5 py-0.5 text-[0.9em]">
                    {match[1]}
                </code>
            );
        match = token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
        if (match && /^https?:\/\//i.test(match[2]))
            return (
                <a
                    key={index}
                    href={match[2]}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="underline decoration-ink/30 underline-offset-4 hover:decoration-ink"
                >
                    {match[1]}
                </a>
            );
        return <Fragment key={index}>{token}</Fragment>;
    });
}

type Block =
    | { kind: "p"; lines: string[] }
    | { kind: "quote"; lines: string[] }
    | { kind: "ul"; items: string[] }
    | { kind: "ol"; items: string[] }
    | { kind: "h2"; text: string }
    | { kind: "h3"; text: string };

function parseBlocks(markdown: string): Block[] {
    const blocks: Block[] = [];
    for (const raw of markdown.replace(/\r\n?/g, "\n").split("\n")) {
        const line = raw.trim();
        const last = blocks.at(-1);
        if (!line) {
            blocks.push({ kind: "p", lines: [] });
            continue;
        }
        const heading = line.match(/^(#{1,3})\s+(.+)$/);
        if (heading) {
            blocks.push(
                heading[1].length <= 2
                    ? { kind: "h2", text: heading[2] }
                    : { kind: "h3", text: heading[2] }
            );
            continue;
        }
        const quote = line.match(/^>\s?(.*)$/);
        if (quote) {
            if (last?.kind === "quote") last.lines.push(quote[1]);
            else blocks.push({ kind: "quote", lines: [quote[1]] });
            continue;
        }
        const bullet = line.match(/^[-*]\s+(.+)$/);
        const numbered = line.match(/^\d+[.)]\s+(.+)$/);
        const listKind = bullet ? "ul" : numbered ? "ol" : null;
        if (listKind) {
            const item = (bullet ?? numbered)![1];
            if (last?.kind === listKind) last.items.push(item);
            else blocks.push({ kind: listKind, items: [item] });
        } else if (last?.kind === "p") {
            last.lines.push(line);
        } else {
            blocks.push({ kind: "p", lines: [line] });
        }
    }
    return blocks.filter((block) =>
        "lines" in block ? block.lines.length : "items" in block ? block.items.length : block.text
    );
}

const lines = (items: string[]) =>
    items.map((line, lineIndex) => (
        <Fragment key={lineIndex}>
            {lineIndex > 0 && <br />}
            {renderInline(line)}
        </Fragment>
    ));

/** `size="article"` is the larger reading size used on article pages. */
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
            className={`flex flex-col font-sans break-words text-ink ${
                article
                    ? "gap-4 text-base leading-8 sm:text-lg sm:leading-9"
                    : "gap-3 text-base leading-7"
            }`}
        >
            {parseBlocks(markdown).map((block, index) => {
                if (block.kind === "h2")
                    return (
                        <h2
                            key={index}
                            className={`font-medium ${article ? "mt-4 text-2xl" : "mt-2 text-xl"}`}
                        >
                            {renderInline(block.text)}
                        </h2>
                    );
                if (block.kind === "h3")
                    return (
                        <h3
                            key={index}
                            className={`font-medium ${article ? "mt-2 text-xl" : "text-lg"}`}
                        >
                            {renderInline(block.text)}
                        </h3>
                    );
                if (block.kind === "quote")
                    return (
                        <blockquote
                            key={index}
                            className="border-l-4 border-accent-green-strong pl-4 text-copy-muted"
                        >
                            {lines(block.lines)}
                        </blockquote>
                    );
                if (block.kind === "p")
                    return (
                        <p key={index}>
                            {block.lines.map((line, lineIndex) => (
                                <Fragment key={lineIndex}>
                                    {lineIndex > 0 && <br />}
                                    {renderInline(line)}
                                </Fragment>
                            ))}
                        </p>
                    );
                const List = block.kind;
                return (
                    <List
                        key={index}
                        className={`${List === "ul" ? "list-disc" : "list-decimal"} space-y-1 pl-6 marker:text-copy-muted`}
                    >
                        {block.items.map((item, itemIndex) => (
                            <li key={itemIndex}>{renderInline(item)}</li>
                        ))}
                    </List>
                );
            })}
        </div>
    );
}
