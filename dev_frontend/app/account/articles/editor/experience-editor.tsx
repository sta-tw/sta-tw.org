"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FileText, PenLine, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { twMerge } from "tailwind-merge";
import Button from "../../../components/button";
import ExperienceCard from "../../../components/experience-card";
import Field, { FieldGroup } from "../../../components/field";
import FileUpload from "../../../components/file-upload";
import { Input, Textarea } from "../../../components/input";
import RadioGroup from "../../../components/radio-group";
import Select from "../../../components/select";
import { ErrorText, Resource, StatusText } from "../../../components/status";
import { ToggleChipGroup } from "../../../components/toggle-chip";
import {
    createExperience,
    createExperienceRevision,
    EXPERIENCE_SUMMARY_MAX_LENGTH,
    EXPERIENCE_TAG_LIMIT,
    EXPERIENCE_THUMBNAIL_ACCEPT,
    EXPERIENCE_THUMBNAIL_MAX_BYTES,
    EXPERIENCE_TITLE_MAX_LENGTH,
    experienceThumbnailUrl,
    firstBodyImage,
    getMyExperience,
    listExperienceTags,
    normalizeTags,
    submitExperienceRevision,
    uploadExperienceThumbnail,
    type ExperienceThumbnail,
    type MyExperience
} from "../../../lib/api/content";
import {
    ARTICLE_FORMAT_FIELDS,
    ARTICLE_FORMAT_TEMPLATE,
    ARTICLE_IMPORT_ACCEPT,
    ARTICLE_IMPORT_MAX_BYTES,
    ArticleFormatError,
    importArticleFile,
    type ImportedArticle
} from "../../../lib/article-import";
import { describeError } from "../../../lib/describe-error";
import { formatBytes } from "../../../lib/format";
import { useAction, useResource } from "../../../lib/use-resource";
import AccountPage from "../../account-page";
import { articlesNoticeHref } from "../articles-notice";

const SUGGESTION_COUNT = 12;

/** The backend stores an empty field as "-". */
const blank = (value?: string) => (value && value !== "-" ? value : "");

// The backend stores both as free text; these keep entries consistent.
const authorTypes = ["特選錄取生", "特選應考生", "家長", "師長", "其他"];
const admissionOutcomes = ["正取", "備取", "備取遞補", "未錄取", "尚未放榜", "不適用"];

/** Options with the stored value kept even if it predates the list. */
function optionsWith(values: string[], current: string) {
    const all = current && !values.includes(current) ? [current, ...values] : values;
    return all.map((value) => ({ value, label: value }));
}

export default function ExperienceEditor() {
    const id = useSearchParams().get("id")?.trim() ?? "";
    const load = useCallback(
        (signal: AbortSignal) =>
            id ? getMyExperience(id, { signal }).then(({ data }) => data) : Promise.resolve(null),
        [id]
    );
    const { state, reload } = useResource(load);

    return (
        <AccountPage
            title={id ? "編輯文章" : "新增文章"}
            description="分享你的特選準備心得。文章經管理員審核通過後才會公開。"
        >
            <Resource state={state} reload={reload}>
                {(experience) => (
                    <EditorForm
                        key={experience?.current_revision_id ?? "new"}
                        experience={experience}
                    />
                )}
            </Resource>
        </AccountPage>
    );
}

function EditorForm({ experience }: { experience: MyExperience | null }) {
    const router = useRouter();
    const [title, setTitle] = useState(experience?.title ?? "");
    const [summary, setSummary] = useState(experience?.summary ?? "");
    const [body, setBody] = useState(experience?.body ?? "");
    const [authorType, setAuthorType] = useState(blank(experience?.author_type));
    const [outcome, setOutcome] = useState(blank(experience?.admission_outcome));
    const [thumbnail, setThumbnail] = useState<ExperienceThumbnail>(
        experience?.thumbnail ?? { source: "body" }
    );
    const [tags, setTags] = useState<string[]>(experience?.tags ?? []);
    const [showErrors, setShowErrors] = useState(false);
    const { pending, error, run } = useAction();
    const saving = pending !== null;
    // New articles start by choosing how to write; edits go straight to the form.
    const [mode, setMode] = useState<"import" | "manual" | null>(experience ? "manual" : null);
    const [importedFrom, setImportedFrom] = useState<string | null>(null);
    const showForm = mode === "manual" || importedFrom !== null;

    function applyImport(article: ImportedArticle, fileName: string) {
        setTitle(article.title.slice(0, EXPERIENCE_TITLE_MAX_LENGTH));
        setBody(article.body);
        if (article.description) {
            setSummary(article.description.slice(0, EXPERIENCE_SUMMARY_MAX_LENGTH));
        }
        if (article.author) setAuthorType(article.author);
        if (article.tags.length) setTags(normalizeTags([...tags, ...article.tags]));
        setImportedFrom(fileName);
    }

    const errors = {
        title: title.trim() ? null : "請輸入標題。",
        body: body.trim() ? null : "請輸入內文。",
        tags: tags.length > 0 ? null : "請至少加入一個關鍵字。",
        thumbnail:
            thumbnail.source === "upload" && !thumbnail.url ? "請上傳縮圖，或改選其他選項。" : null
    };
    const valid = Object.values(errors).every((message) => !message);
    const shown = (message: string | null) => (showErrors ? message : null);

    function save(submit: boolean) {
        setShowErrors(true);
        if (!valid) return;
        const input = {
            title: title.trim(),
            body,
            author_type: authorType,
            admission_outcome: outcome,
            summary: summary.trim(),
            thumbnail,
            tags
        };
        void run(async () => {
            const { data: draft } = experience
                ? await createExperienceRevision(experience.id, input)
                : await createExperience(input);
            if (submit) await submitExperienceRevision(draft.current_revision_id);
            router.push(articlesNoticeHref(submit ? "submitted" : "saved"));
        });
    }

    return (
        <form
            noValidate
            className="flex flex-col gap-8"
            onSubmit={(event) => {
                event.preventDefault();
                save(false);
            }}
        >
            {!experience && (
                <ModeChooser
                    mode={mode}
                    onChange={(next) => {
                        setMode(next);
                        setImportedFrom(null);
                    }}
                />
            )}
            {mode === "import" && (
                <ImportPanel
                    importedFrom={importedFrom}
                    onImport={applyImport}
                    onManual={() => {
                        setMode("manual");
                        setImportedFrom(null);
                    }}
                />
            )}
            {showForm && (
                <>
                    <div className="flex flex-col gap-6">
                        <Field
                            label="標題"
                            required
                            hint={`${Array.from(title).length} / ${EXPERIENCE_TITLE_MAX_LENGTH}`}
                            error={shown(errors.title)}
                        >
                            <Input
                                value={title}
                                maxLength={EXPERIENCE_TITLE_MAX_LENGTH}
                                placeholder="文章標題"
                                onChange={(event) => setTitle(event.target.value)}
                            />
                        </Field>
                        <Field label="摘要" hint="顯示在文章卡片上；留空時使用內文開頭。">
                            <Textarea
                                value={summary}
                                rows={3}
                                maxLength={EXPERIENCE_SUMMARY_MAX_LENGTH}
                                placeholder={`用幾句話介紹這篇文章，上限 ${EXPERIENCE_SUMMARY_MAX_LENGTH} 字`}
                                onChange={(event) => setSummary(event.target.value)}
                                className="min-h-24"
                            />
                        </Field>
                        <Field
                            label="內文"
                            required
                            hint="支援 Markdown/GFM；Shift+Enter 會換行。區塊語法：:::spoiler 標題／:::warning，結尾加 :::。"
                            error={shown(errors.body)}
                        >
                            <Textarea
                                value={body}
                                rows={14}
                                onChange={(event) => setBody(event.target.value)}
                                className="min-h-80 font-mono text-sm sm:text-base"
                            />
                        </Field>
                        <div className="grid gap-5 sm:grid-cols-2">
                            <Field label="作者身分">
                                <Select
                                    value={authorType}
                                    placeholder="不指定"
                                    options={optionsWith(authorTypes, authorType)}
                                    onChange={(event) => setAuthorType(event.target.value)}
                                />
                            </Field>
                            <Field label="錄取結果">
                                <Select
                                    value={outcome}
                                    placeholder="不指定"
                                    options={optionsWith(admissionOutcomes, outcome)}
                                    onChange={(event) => setOutcome(event.target.value)}
                                />
                            </Field>
                        </div>
                        <ThumbnailField
                            value={thumbnail}
                            onChange={setThumbnail}
                            bodyImage={firstBodyImage(body)}
                            error={shown(errors.thumbnail)}
                        />
                        <TagsField tags={tags} onChange={setTags} error={shown(errors.tags)} />
                    </div>

                    <section
                        aria-labelledby="article-preview"
                        className="flex flex-col gap-4 border-t border-ink/10 pt-8"
                    >
                        <h2 id="article-preview" className="font-sans text-xl font-medium text-ink">
                            卡片預覽
                        </h2>
                        <ExperienceCard
                            href={null}
                            experience={{
                                id: experience?.id ?? "preview",
                                title: title.trim(),
                                body,
                                summary,
                                thumbnail,
                                tags,
                                updated_at: experience?.updated_at ?? new Date().toISOString()
                            }}
                        />
                    </section>

                    <div className="flex flex-col gap-3 border-t border-ink/10 pt-6">
                        {experience && (
                            <p className="font-sans text-sm text-copy-muted">
                                儲存後會建立第 {experience.revision_number + 1}{" "}
                                版，已公開的版本在新版通過審核前不會改變。
                            </p>
                        )}
                        <ErrorText>{error}</ErrorText>
                        {showErrors && !valid && (
                            <ErrorText>還有欄位沒有填寫完成，請檢查上方標示的項目。</ErrorText>
                        )}
                        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                            <Button asChild variant="secondary" size="base">
                                <Link href="/account/articles/">取消</Link>
                            </Button>
                            <Button type="submit" variant="secondary" size="base" disabled={saving}>
                                儲存草稿
                            </Button>
                            <Button
                                type="button"
                                size="base"
                                disabled={saving}
                                onClick={() => save(true)}
                            >
                                {saving ? "處理中…" : "提交審核"}
                            </Button>
                        </div>
                    </div>
                </>
            )}
        </form>
    );
}

function ModeChooser({
    mode,
    onChange
}: {
    mode: "import" | "manual" | null;
    onChange: (mode: "import" | "manual") => void;
}) {
    const options = [
        {
            value: "import" as const,
            icon: <FileText aria-hidden className="size-6" />,
            title: "匯入現成文章",
            description: "已經在 Blog 或 HackMD 寫好的 .md 檔，依標準格式自動帶入。"
        },
        {
            value: "manual" as const,
            icon: <PenLine aria-hidden className="size-6" />,
            title: "手動撰寫",
            description: "只有內文，或想直接在這裡填寫標題、內文等內容。"
        }
    ];
    return (
        <fieldset className="flex flex-col gap-3">
            <legend className="mb-3 font-sans text-base font-medium text-ink">選擇新增方式</legend>
            <div className="grid gap-3 sm:grid-cols-2">
                {options.map((option) => {
                    const selected = mode === option.value;
                    return (
                        <button
                            key={option.value}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => onChange(option.value)}
                            className={twMerge(
                                "flex cursor-pointer items-start gap-3 rounded-[var(--radius-panel)] border bg-surface p-4 text-left focus-ring transition-colors sm:p-5",
                                selected
                                    ? "border-ink bg-accent-green/40"
                                    : "border-ink/10 hover:border-ink/30"
                            )}
                        >
                            <span className="mt-0.5 shrink-0 text-ink">{option.icon}</span>
                            <span className="flex flex-col gap-1">
                                <span className="font-sans text-base font-medium text-ink">
                                    {option.title}
                                </span>
                                <span className="font-sans text-sm text-copy-muted">
                                    {option.description}
                                </span>
                            </span>
                        </button>
                    );
                })}
            </div>
        </fieldset>
    );
}

/** Blog / HackMD import: needs a `title:` header and a `---` line before
 * the body; otherwise the user is sent to write the article by hand. */
function ImportPanel({
    importedFrom,
    onImport,
    onManual
}: {
    importedFrom: string | null;
    onImport: (article: ImportedArticle, fileName: string) => void;
    onManual: () => void;
}) {
    const { pending, error, setError, run } = useAction();
    const [unrecognized, setUnrecognized] = useState(false);

    function pick(file: File) {
        setUnrecognized(false);
        if (file.size > ARTICLE_IMPORT_MAX_BYTES) {
            setError(`檔案超過 ${formatBytes(ARTICLE_IMPORT_MAX_BYTES)}，請確認是否選錯檔案。`);
            return;
        }
        void run(file.name, async () => {
            try {
                onImport(await importArticleFile(file), file.name);
            } catch (cause) {
                if (cause instanceof ArticleFormatError) {
                    setUnrecognized(true);
                    return;
                }
                throw new Error(`無法讀取 ${file.name}：${describeError(cause)}`);
            }
        });
    }

    return (
        <section
            aria-labelledby="article-import"
            className="flex flex-col gap-4 rounded-[var(--radius-panel)] border border-ink/10 bg-surface p-4 sm:p-6"
        >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex min-w-0 flex-col gap-1">
                    <h2 id="article-import" className="font-sans text-base font-medium text-ink">
                        選擇文章檔案
                    </h2>
                    <p className="font-sans text-sm text-copy-muted">
                        只支援 .md（HackMD 選「下載 → Markdown」），上限{" "}
                        {formatBytes(ARTICLE_IMPORT_MAX_BYTES)}，格式請依下方「支援格式標準」。
                    </p>
                </div>
                <div className="shrink-0 whitespace-nowrap">
                    <FileUpload
                        accept={ARTICLE_IMPORT_ACCEPT}
                        label={importedFrom ? "重新選擇檔案" : "選擇檔案"}
                        disabled={pending !== null}
                        onFileSelected={pick}
                    />
                </div>
            </div>
            <FormatGuide collapsed={importedFrom !== null} />
            {pending && <StatusText>正在讀取檔案…</StatusText>}
            {importedFrom && !pending && (
                <StatusText tone="success">
                    已從 {importedFrom} 匯入，請確認下方內容後再送出。
                </StatusText>
            )}
            {unrecognized && (
                <div className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-danger/30 bg-danger/5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="font-sans text-sm text-danger">
                        無法偵測文章格式（需為 .md，並依「支援格式標準」以 --- 夾住 title
                        等欄位）。請改用手動撰寫新建文章。
                    </p>
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="shrink-0"
                        onClick={onManual}
                    >
                        改用手動撰寫
                    </Button>
                </div>
            )}
            <ErrorText>{error}</ErrorText>
        </section>
    );
}

/** 支援格式標準: the one header layout imports accept, with a copy/download. */
function FormatGuide({ collapsed }: { collapsed: boolean }) {
    const [copied, setCopied] = useState(false);

    function download() {
        const url = URL.createObjectURL(
            new Blob([ARTICLE_FORMAT_TEMPLATE], { type: "text/markdown;charset=utf-8" })
        );
        const link = document.createElement("a");
        link.href = url;
        link.download = "sta-article-template.md";
        link.click();
        URL.revokeObjectURL(url);
    }

    function copy() {
        void navigator.clipboard?.writeText(ARTICLE_FORMAT_TEMPLATE).then(() => setCopied(true));
    }

    return (
        <details
            key={collapsed ? "collapsed" : "open"}
            open={!collapsed}
            className="rounded-[var(--radius-control)] bg-ink/5 px-4 py-3"
        >
            <summary className="cursor-pointer font-sans text-sm font-medium text-ink">
                支援格式標準
            </summary>
            <div className="mt-3 flex flex-col gap-3">
                <p className="font-sans text-sm text-copy-muted">
                    檔案最上方以兩條 --- 夾住欄位，下面接內文。一般 Blog 與 HackMD 檔案通常已有
                    title、description、tag，只需補上 auth。
                </p>
                <pre className="overflow-x-auto rounded-[var(--radius-control)] bg-surface px-4 py-3 font-mono text-xs leading-relaxed text-ink sm:text-sm">
                    {ARTICLE_FORMAT_TEMPLATE}
                </pre>
                <dl className="grid gap-x-4 gap-y-1.5 font-sans text-sm sm:grid-cols-[auto_1fr]">
                    {ARTICLE_FORMAT_FIELDS.map((field) => (
                        <div key={field.key} className="contents">
                            <dt className="font-mono text-ink">
                                {field.key}
                                <span className="ml-2 font-sans text-copy-muted">
                                    {field.label}
                                </span>
                            </dt>
                            <dd className="text-copy-muted">{field.note}</dd>
                        </div>
                    ))}
                </dl>
                <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={copy}>
                        {copied ? "已複製" : "複製範本"}
                    </Button>
                    <Button type="button" variant="secondary" size="sm" onClick={download}>
                        下載範本 .md
                    </Button>
                </div>
            </div>
        </details>
    );
}

function ThumbnailField({
    value,
    onChange,
    bodyImage,
    error
}: {
    value: ExperienceThumbnail;
    onChange: (value: ExperienceThumbnail) => void;
    bodyImage?: string;
    error: string | null;
}) {
    const { pending, error: uploadError, setError, run } = useAction();
    const uploadedUrl = value.source === "upload" ? value.url : "";

    function upload(file: File) {
        if (!file.type.startsWith("image/")) return setError("請選擇圖片檔。");
        if (file.size > EXPERIENCE_THUMBNAIL_MAX_BYTES) {
            return setError(`圖片超過 ${formatBytes(EXPERIENCE_THUMBNAIL_MAX_BYTES)} 上限。`);
        }
        void run(async () => {
            const { data } = await uploadExperienceThumbnail(file);
            onChange({ source: "upload", url: data.url });
        });
    }

    return (
        <FieldGroup label="縮圖" error={error ?? uploadError}>
            <RadioGroup
                value={value.source}
                onValueChange={(source) =>
                    onChange(
                        source === "upload"
                            ? { source: "upload", url: uploadedUrl }
                            : { source: source as "body" | "none" }
                    )
                }
                options={[
                    {
                        value: "body",
                        label: "使用文章內的第一張圖片",
                        description: bodyImage ? undefined : "目前內文沒有圖片，會先顯示預設圖樣。"
                    },
                    { value: "upload", label: "自行上傳圖片" },
                    { value: "none", label: "不使用縮圖", description: "以預設圖樣代替。" }
                ]}
            />
            {value.source === "upload" && (
                <div className="flex flex-col gap-3 pl-8">
                    {value.url && (
                        // A data/remote URL of unknown size; see ExperienceCard.
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                            src={experienceThumbnailUrl({ body: "", thumbnail: value })}
                            alt="目前的縮圖"
                            className="aspect-video w-full max-w-xs rounded-[var(--radius-control)] border border-ink/10 object-cover"
                        />
                    )}
                    <FileUpload
                        accept={EXPERIENCE_THUMBNAIL_ACCEPT}
                        label={pending ? "上傳中…" : value.url ? "更換圖片" : "上傳圖片"}
                        disabled={pending !== null}
                        onFileSelected={upload}
                    />
                </div>
            )}
        </FieldGroup>
    );
}

function TagsField({
    tags,
    onChange,
    error
}: {
    tags: string[];
    onChange: (tags: string[]) => void;
    error: string | null;
}) {
    const [tagInput, setTagInput] = useState("");
    const [suggestions, setSuggestions] = useState<string[]>([]);

    useEffect(() => {
        // Suggestions are optional; a failure just leaves free input.
        listExperienceTags().then(
            ({ data }) => setSuggestions(data.slice(0, SUGGESTION_COUNT).map((item) => item.tag)),
            () => undefined
        );
    }, []);

    const full = tags.length >= EXPERIENCE_TAG_LIMIT;
    const chips = Array.from(new Set([...tags, ...suggestions]));

    function addTypedTag() {
        onChange(normalizeTags([...tags, tagInput]));
        setTagInput("");
    }

    return (
        <FieldGroup
            label="關鍵字"
            required
            note={`${tags.length} / ${EXPERIENCE_TAG_LIMIT}`}
            hint="至少一個，最多八個。讀者可以用關鍵字找到你的文章。"
            error={error}
        >
            {chips.length > 0 && (
                <ToggleChipGroup
                    options={chips.map((tag) => ({
                        value: tag,
                        label: `#${tag}`,
                        disabled: full && !tags.includes(tag)
                    }))}
                    value={tags}
                    onValueChange={(next) => onChange(normalizeTags(next))}
                />
            )}
            <div className="flex gap-2">
                <Input
                    value={tagInput}
                    aria-label="新增關鍵字"
                    placeholder={full ? "已達關鍵字上限" : "輸入關鍵字後按 Enter"}
                    disabled={full}
                    onChange={(event) => setTagInput(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                            event.preventDefault();
                            if (tagInput.trim()) addTypedTag();
                        }
                    }}
                />
                <Button
                    type="button"
                    variant="secondary"
                    size="base"
                    className="shrink-0 gap-1 px-4"
                    disabled={full || !tagInput.trim()}
                    onClick={addTypedTag}
                >
                    <Plus aria-hidden className="size-4" />
                    新增
                </Button>
            </div>
        </FieldGroup>
    );
}
