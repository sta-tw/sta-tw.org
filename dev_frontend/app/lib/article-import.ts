/** Reads an article written elsewhere (blog / HackMD Markdown) into the
 * editor. Runs in the browser; nothing is uploaded. */

export interface ImportedArticle {
    title: string;
    body: string;
    tags: string[];
    description?: string;
    /** `auth:` header — the 作者身分 shown on the article. */
    author?: string;
}

/** The file doesn't follow ARTICLE_FORMAT_TEMPLATE. */
export class ArticleFormatError extends Error {
    constructor() {
        super("無法偵測文章格式");
        this.name = "ArticleFormatError";
    }
}

export const ARTICLE_IMPORT_ACCEPT = ".md,text/markdown";

/** Imports larger than this are almost certainly not a single article. */
export const ARTICLE_IMPORT_MAX_BYTES = 10 * 1024 * 1024;

/** Extra tags beyond this are ignored, matching the editor's limit. */
export const ARTICLE_IMPORT_TAG_LIMIT = 8;

/** The one supported layout, shown to users and offered as a download. */
export const ARTICLE_FORMAT_TEMPLATE = `---
title: 文章標題
description: 一兩句話的摘要
tag: [關鍵字一, 關鍵字二]
auth: 特選錄取生
---

這裡開始是內文，支援 Markdown。
`;

/** Header keys of the template, with what each one fills in. */
export const ARTICLE_FORMAT_FIELDS = [
    { key: "title", label: "標題", note: "必填" },
    { key: "description", label: "摘要", note: "選填，顯示在文章卡片上" },
    {
        key: "tag",
        label: "關鍵字",
        note: `選填，最多 ${ARTICLE_IMPORT_TAG_LIMIT} 個，多的會自動忽略；可寫成 [a, b] 或逐行 - a`
    },
    { key: "auth", label: "作者身分", note: "選填，例如 特選錄取生、特選應考生、家長、師長" }
] as const;

export async function importArticleFile(file: File): Promise<ImportedArticle> {
    if (!/\.md$/i.test(file.name)) throw new ArticleFormatError();
    return parseBlogArticle(await file.text());
}

const SEPARATOR = /^-{3,}\s*$/;
const HEADER_LINE = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/;

const unquote = (value: string) =>
    value
        .trim()
        .replace(/^["']|["']$/g, "")
        .trim();

/** Front matter between `---` lines at the very top (title required;
 * description, tag/tags and auth used when present), then the body.
 * Anything else throws ArticleFormatError. */
export function parseBlogArticle(source: string): ImportedArticle {
    const lines = source
        .replace(/^\uFEFF/, "")
        .replace(/\r\n?/g, "\n")
        .split("\n");
    let index = 0;
    while (index < lines.length && !lines[index].trim()) index++;
    if (index >= lines.length || !SEPARATOR.test(lines[index])) throw new ArticleFormatError();
    index++;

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
        throw new ArticleFormatError();
    }

    const title = unquote(header.title ?? "");
    const body = lines.slice(index).join("\n").trim();
    if (!closed || !title || !body) throw new ArticleFormatError();

    const tagKey = "tag" in header || "tag" in listItems ? "tag" : "tags";
    const inlineTags = (header[tagKey] ?? "").trim();
    const tags = (
        inlineTags
            ? inlineTags
                  .replace(/^\[|\]$/g, "")
                  .split(/[,，]/)
                  .map(unquote)
            : (listItems[tagKey] ?? [])
    )
        .filter(Boolean)
        .slice(0, ARTICLE_IMPORT_TAG_LIMIT);

    return {
        title,
        body,
        tags,
        description: unquote(header.description ?? "") || undefined,
        author: unquote(header.auth ?? "") || undefined
    };
}
