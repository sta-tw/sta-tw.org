/** Reads an article written elsewhere (HackMD .md, Word / Google Docs .docx)
 * into the editor's title, body (Markdown) and tags. Runs in the browser;
 * nothing is uploaded. */

export interface ImportedArticle {
    title: string;
    body: string;
    tags: string[];
    /** From a `description:` / `summary:` header line, if any. */
    summary?: string;
}

/** The file has no `title:` header separated from the body by `---`. */
export class ArticleFormatError extends Error {
    constructor() {
        super("無法偵測文章格式");
        this.name = "ArticleFormatError";
    }
}

export const ARTICLE_IMPORT_ACCEPT = {
    markdown: ".md,.markdown,.txt,text/markdown,text/plain",
    docx: ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
} as const;

/** Imports larger than this are almost certainly not a single article. */
export const ARTICLE_IMPORT_MAX_BYTES = 10 * 1024 * 1024;

export async function importArticleFile(file: File): Promise<ImportedArticle> {
    const text = /\.docx$/i.test(file.name) ? await docxToText(file) : await file.text();
    return parseBlogArticle(text);
}

const SEPARATOR = /^-{3,}\s*$/;
const HEADER_LINE = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/;

const unquote = (value: string) =>
    value
        .trim()
        .replace(/^["']|["']$/g, "")
        .trim();

/** Blog / HackMD layout, read from the top: an optional opening `---`, header
 * lines (`title:` is required; `tags:`, `description:` / `summary:` are
 * used when present), a `---` line, then the body. Anything else throws
 * ArticleFormatError so the user can write the article by hand instead. */
export function parseBlogArticle(source: string): ImportedArticle {
    const lines = source
        .replace(/^\uFEFF/, "")
        .replace(/\r\n?/g, "\n")
        .split("\n");
    let index = 0;
    const skipBlank = () => {
        while (index < lines.length && !lines[index].trim()) index++;
    };

    skipBlank();
    if (index < lines.length && SEPARATOR.test(lines[index])) index++;

    const header: Record<string, string> = {};
    const listItems: Record<string, string[]> = {};
    let lastKey: string | null = null;
    let closed = false;
    for (; index < lines.length; index++) {
        const line = lines[index];
        if (SEPARATOR.test(line)) {
            closed = true;
            index++;
            break;
        }
        if (!line.trim()) continue;
        const pair = line.match(HEADER_LINE);
        if (pair) {
            lastKey = pair[1].toLowerCase();
            header[lastKey] = pair[2];
            continue;
        }
        const item = line.match(/^\s*-\s+(.+)$/);
        if (item && lastKey) {
            (listItems[lastKey] ??= []).push(unquote(item[1]));
            continue;
        }
        // A body line before any separator: not the expected layout.
        break;
    }

    const title = unquote(header.title ?? "");
    const body = lines.slice(index).join("\n").trim();
    if (!closed || !title || !body) throw new ArticleFormatError();

    const rawTags = header.tags ?? header.keywords ?? "";
    const tags = rawTags.trim()
        ? rawTags
              .replace(/^\[|\]$/g, "")
              .split(/[,，]/)
              .map(unquote)
              .filter(Boolean)
        : (listItems.tags ?? listItems.keywords ?? []);
    const summary = unquote(header.description ?? header.summary ?? "") || undefined;

    return { title, body, tags, summary };
}

/** Word / Google Docs file as Markdown-ish text, one block per paragraph,
 * so the same header detection applies. */
async function docxToText(file: File): Promise<string> {
    // ~100 KB of parser, only needed by the few who import Word files.
    const mammoth = await import("mammoth");
    const { value: html } = await mammoth.convertToHtml(
        { arrayBuffer: await file.arrayBuffer() },
        // Embedded images would become huge data URLs in the body.
        { convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: "" })) }
    );
    const doc = new DOMParser().parseFromString(html, "text/html");
    const blocks: string[] = [];
    for (const element of Array.from(doc.body.children)) {
        const tag = element.tagName.toLowerCase();
        const heading = tag.match(/^h([1-6])$/);
        if (heading) {
            const text = inlineMarkdown(element).trim();
            if (text) blocks.push(`${"#".repeat(Number(heading[1]))} ${text}`);
        } else if (tag === "ul" || tag === "ol") {
            const items = Array.from(element.querySelectorAll(":scope > li")).map(
                (item, index) =>
                    `${tag === "ol" ? `${index + 1}.` : "-"} ${inlineMarkdown(item).trim()}`
            );
            if (items.length) blocks.push(items.join("\n"));
        } else if (tag === "hr") {
            blocks.push("---");
        } else {
            const text = inlineMarkdown(element).trim();
            if (text) blocks.push(text);
        }
    }
    return blocks.join("\n\n");
}

/** Text of an element with bold / italic / links kept as Markdown. */
function inlineMarkdown(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (!(node instanceof Element)) return "";
    const inner = Array.from(node.childNodes).map(inlineMarkdown).join("");
    switch (node.tagName.toLowerCase()) {
        case "strong":
        case "b":
            return inner.trim() ? `**${inner}**` : inner;
        case "em":
        case "i":
            return inner.trim() ? `*${inner}*` : inner;
        case "a": {
            const href = node.getAttribute("href") ?? "";
            return /^https?:\/\//i.test(href) ? `[${inner}](${href})` : inner;
        }
        case "br":
            return "\n";
        case "img":
            return "";
        default:
            return inner;
    }
}
