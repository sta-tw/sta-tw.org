"use client";

import { useEffect, useState } from "react";
import Button from "../../components/button";
import {
    adminGetExperienceRevision,
    adminListExperienceRevisions,
    reviewExperienceRevision,
    type AdminExperienceRevision,
    type ExperienceReviewStatus
} from "../../lib/api/admin";
import { experienceThumbnailUrl, submitExperienceRevision } from "../../lib/api/content";
import { useAdmin } from "../admin-context";
import {
    AdminDialog,
    AdminPanel,
    Badge,
    type BadgeTone,
    describeError,
    EmptyState,
    ErrorText,
    formatDate,
    LoadingState,
    textareaClass
} from "../admin-ui";
import ArticleSubmissionForm from "./article-submission-form";

type StatusFilter = "all" | ExperienceReviewStatus;
type Decision = "approve" | "reject";

const reviewStatusLabel: Record<ExperienceReviewStatus, string> = {
    draft: "草稿",
    pending_review: "待審核",
    approved: "已通過",
    rejected: "已退回"
};

const reviewStatusTone: Record<ExperienceReviewStatus, BadgeTone> = {
    draft: "neutral",
    pending_review: "warning",
    approved: "positive",
    rejected: "negative"
};

const visibilityLabel: Record<AdminExperienceRevision["visibility"], string> = {
    hidden: "尚未公開",
    published: "目前有公開版本",
    unpublished: "已下架"
};

/** What the article card will show: the author's summary, its thumbnail
 * (uploaded image, first body image, or none) and its tags. */
function RevisionCardPreview({ revision }: { revision: AdminExperienceRevision }) {
    const thumbnail = revision.thumbnail ?? { source: "body" as const };
    const thumbnailUrl = experienceThumbnailUrl({ body: revision.body ?? "", thumbnail });
    const summary = revision.summary?.trim() ?? "";
    const tags = revision.tags ?? [];
    const thumbnailNote =
        thumbnail.source === "upload"
            ? "作者上傳的縮圖"
            : thumbnail.source === "body"
              ? "使用內文第一張圖片"
              : "不使用縮圖";

    return (
        <dl className="grid gap-4 rounded-[var(--radius-small)] bg-ink/[0.03] p-4 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
            <div className="min-w-0">
                <dt className="font-sans text-xs font-bold tracking-wide text-copy-muted">縮圖</dt>
                <dd className="mt-2">
                    {thumbnailUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                            src={thumbnailUrl}
                            alt="文章縮圖預覽"
                            referrerPolicy="no-referrer"
                            className="aspect-video w-full rounded-[var(--radius-small)] border border-ink/10 bg-surface object-cover"
                        />
                    ) : (
                        <p className="flex aspect-video w-full items-center justify-center rounded-[var(--radius-small)] border border-dashed border-ink/20 px-3 text-center font-sans text-xs text-copy-muted">
                            {thumbnail.source === "body" ? "內文沒有圖片" : "不使用縮圖"}
                        </p>
                    )}
                    <p className="mt-1.5 font-sans text-xs text-copy-muted">{thumbnailNote}</p>
                </dd>
            </div>
            <div className="flex min-w-0 flex-col gap-4">
                <div>
                    <dt className="font-sans text-xs font-bold tracking-wide text-copy-muted">
                        摘要
                    </dt>
                    <dd className="mt-2 font-sans text-sm leading-6 break-words whitespace-pre-wrap text-ink">
                        {summary || (
                            <span className="text-copy-muted">未填寫，卡片會使用內文開頭。</span>
                        )}
                    </dd>
                </div>
                <div>
                    <dt className="font-sans text-xs font-bold tracking-wide text-copy-muted">
                        標籤
                    </dt>
                    <dd className="mt-2 font-sans text-sm text-ink">
                        {tags.length ? (
                            tags.map((tag) => `#${tag}`).join("　")
                        ) : (
                            <span className="text-copy-muted">沒有標籤</span>
                        )}
                    </dd>
                </div>
            </div>
        </dl>
    );
}

function ArticleRevisionRow({
    revision,
    mfaCode,
    accountID,
    onReviewed
}: {
    revision: AdminExperienceRevision;
    mfaCode: string;
    accountID: string;
    onReviewed: () => void;
}) {
    const [expanded, setExpanded] = useState(false);
    const [detail, setDetail] = useState<AdminExperienceRevision | null>(null);
    const [detailLoading, setDetailLoading] = useState(false);
    const [detailError, setDetailError] = useState<string | null>(null);
    const [decision, setDecision] = useState<Decision | null>(null);
    const [reason, setReason] = useState("");
    const [reviewLoading, setReviewLoading] = useState(false);
    const [reviewError, setReviewError] = useState<string | null>(null);
    const [submitLoading, setSubmitLoading] = useState(false);
    const [submitError, setSubmitError] = useState<string | null>(null);

    async function loadFullArticle() {
        setExpanded(true);
        if (detail || detailLoading) return;
        setDetailLoading(true);
        setDetailError(null);
        try {
            const response = await adminGetExperienceRevision(revision.id, mfaCode || undefined);
            setDetail(response.data);
        } catch (cause) {
            setDetailError(describeError(cause));
        } finally {
            setDetailLoading(false);
        }
    }

    async function submitDecision() {
        if (!decision || !detail?.body || reviewLoading) return;
        if (decision === "reject" && !reason.trim()) return;
        setReviewLoading(true);
        setReviewError(null);
        try {
            await reviewExperienceRevision(
                revision.id,
                {
                    approved: decision === "approve",
                    reason: decision === "reject" ? reason.trim() : ""
                },
                mfaCode || undefined
            );
            setDecision(null);
            onReviewed();
        } catch (cause) {
            setReviewError(describeError(cause));
        } finally {
            setReviewLoading(false);
        }
    }

    async function submitDraft() {
        if (
            revision.review_status !== "draft" ||
            revision.account_id !== accountID ||
            submitLoading
        ) {
            return;
        }
        setSubmitLoading(true);
        setSubmitError(null);
        try {
            await submitExperienceRevision(revision.id);
            onReviewed();
        } catch (cause) {
            setSubmitError(describeError(cause));
        } finally {
            setSubmitLoading(false);
        }
    }

    const canReview = revision.review_status === "pending_review" && Boolean(detail?.body);
    const canSubmitDraft = revision.review_status === "draft" && revision.account_id === accountID;

    return (
        <AdminPanel className="p-0">
            <article className="p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                        <h2 className="font-serif text-xl text-ink">{revision.title}</h2>
                        <p className="mt-2 font-sans text-sm text-copy-muted">
                            作者：{revision.author_username} ・ 第 {revision.revision_number} 版 ・{" "}
                            {formatDate(revision.created_at)}
                        </p>
                        <p className="mt-1 font-sans text-xs text-copy-muted">
                            {revision.author_type} ・ {revision.admission_outcome}
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={reviewStatusTone[revision.review_status]}>
                            {reviewStatusLabel[revision.review_status]}
                        </Badge>
                        <Badge tone={revision.visibility === "published" ? "positive" : "neutral"}>
                            {visibilityLabel[revision.visibility]}
                        </Badge>
                    </div>
                </div>

                {revision.tags?.length ? (
                    <ul className="mt-3 flex flex-wrap gap-2" aria-label="標籤">
                        {revision.tags.map((tag) => (
                            <li
                                key={tag}
                                className="rounded-full bg-ink/5 px-2.5 py-1 font-sans text-xs text-ink/70"
                            >
                                #{tag}
                            </li>
                        ))}
                    </ul>
                ) : null}

                {revision.body_preview ? (
                    <p className="mt-4 font-sans text-sm leading-6 break-words whitespace-pre-wrap text-ink/75">
                        {revision.body_preview}
                        {revision.body_preview.length >= 600 ? "…" : ""}
                    </p>
                ) : null}
                {revision.rejection_reason ? (
                    <p className="mt-3 font-sans text-sm text-copy-muted">
                        退回原因：{revision.rejection_reason}
                    </p>
                ) : null}

                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                    <button
                        type="button"
                        aria-expanded={expanded}
                        disabled={detailLoading}
                        onClick={() => {
                            if (expanded && detail) {
                                setExpanded(false);
                            } else {
                                void loadFullArticle();
                            }
                        }}
                        className="text-action font-sans text-sm underline underline-offset-4 disabled:cursor-wait disabled:opacity-60"
                    >
                        {expanded && detail
                            ? "收合全文"
                            : detailError
                              ? "重新載入全文"
                              : detailLoading
                                ? "載入全文中…"
                                : "檢視全文"}
                    </button>
                    {revision.review_status === "pending_review" && !canReview ? (
                        <span className="font-sans text-xs text-copy-muted">
                            展開並載入全文後才能審核
                        </span>
                    ) : null}
                    {canReview ? (
                        <>
                            <Button
                                type="button"
                                className="h-10 px-4 font-sans text-sm"
                                onClick={() => {
                                    setReviewError(null);
                                    setDecision("approve");
                                }}
                            >
                                確認上架
                            </Button>
                            <Button
                                type="button"
                                variant="secondary"
                                className="h-10 px-4 font-sans text-sm"
                                onClick={() => {
                                    setReason("");
                                    setReviewError(null);
                                    setDecision("reject");
                                }}
                            >
                                退回修改
                            </Button>
                        </>
                    ) : null}
                </div>

                {canSubmitDraft ? (
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                        <Button
                            type="button"
                            className="h-10 px-4 font-sans text-sm"
                            disabled={submitLoading}
                            onClick={() => void submitDraft()}
                        >
                            {submitLoading ? "送審中…" : "送交審核"}
                        </Button>
                        {submitError ? <ErrorText>{submitError}</ErrorText> : null}
                    </div>
                ) : null}

                {expanded ? (
                    <section className="mt-4 border-t border-ink/10 pt-4" aria-label="文章全文">
                        {detailLoading ? <LoadingState label="載入文章全文中…" /> : null}
                        {detailError ? <ErrorText>{detailError}</ErrorText> : null}
                        {detail ? (
                            <>
                                <RevisionCardPreview revision={detail} />
                                <h3 className="mt-5 font-sans text-xs font-bold tracking-wide text-copy-muted">
                                    內文
                                </h3>
                                <p className="mt-2 max-w-4xl font-sans text-sm leading-7 break-words whitespace-pre-wrap text-ink">
                                    {detail.body}
                                </p>
                            </>
                        ) : null}
                    </section>
                ) : null}
                {reviewError ? (
                    <div className="mt-3">
                        <ErrorText>{reviewError}</ErrorText>
                    </div>
                ) : null}
            </article>

            <AdminDialog
                open={decision !== null}
                onOpenChange={(open) => !open && !reviewLoading && setDecision(null)}
                title={decision === "approve" ? "確認上架這篇文章？" : "退回這篇文章？"}
                description={
                    decision === "approve"
                        ? "上架後，這個版本會立即公開顯示在心得文章區。"
                        : "請填寫退回原因，作者會看到這段說明並可修改後重新送審。"
                }
            >
                {decision === "reject" ? (
                    <label className="flex flex-col gap-2 font-sans text-sm text-ink">
                        退回原因
                        <textarea
                            className={textareaClass}
                            value={reason}
                            onChange={(event) => setReason(event.target.value)}
                            maxLength={2000}
                            rows={4}
                            required
                        />
                    </label>
                ) : null}
                {reviewError ? <ErrorText>{reviewError}</ErrorText> : null}
                <div className="flex justify-end gap-2 pt-2">
                    <Button
                        type="button"
                        variant="secondary"
                        className="h-10 px-4 font-sans text-sm"
                        disabled={reviewLoading}
                        onClick={() => setDecision(null)}
                    >
                        取消
                    </Button>
                    <Button
                        type="button"
                        variant={decision === "reject" ? "danger" : "primary"}
                        className="h-10 px-4 font-sans text-sm"
                        disabled={reviewLoading || (decision === "reject" && !reason.trim())}
                        onClick={() => void submitDecision()}
                    >
                        {reviewLoading
                            ? "處理中…"
                            : decision === "approve"
                              ? "確認上架"
                              : "送出退回"}
                    </Button>
                </div>
            </AdminDialog>
        </AdminPanel>
    );
}

export default function ArticleModerationView() {
    const { account, mfaCode } = useAdmin();
    const [statusFilter, setStatusFilter] = useState<StatusFilter>("pending_review");
    const [showSubmissionForm, setShowSubmissionForm] = useState(false);
    const [revisions, setRevisions] = useState<AdminExperienceRevision[]>([]);
    const [nextCursor, setNextCursor] = useState("");
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [moreError, setMoreError] = useState<string | null>(null);
    const [reloadKey, setReloadKey] = useState(0);

    function refreshQueue(nextStatusFilter: StatusFilter = statusFilter) {
        setLoading(true);
        setLoadingMore(false);
        setError(null);
        setMoreError(null);
        setRevisions([]);
        setNextCursor("");
        setStatusFilter(nextStatusFilter);
        setReloadKey((key) => key + 1);
    }

    useEffect(() => {
        let active = true;
        const filter = statusFilter === "all" ? undefined : statusFilter;
        adminListExperienceRevisions(filter, undefined, mfaCode || undefined)
            .then((response) => {
                if (!active) return;
                setRevisions(response.data);
                setNextCursor(response.next_cursor);
            })
            .catch((cause) => {
                if (active) setError(describeError(cause));
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [statusFilter, mfaCode, reloadKey]);

    async function loadMore() {
        if (!nextCursor || loadingMore) return;
        setLoadingMore(true);
        setMoreError(null);
        try {
            const filter = statusFilter === "all" ? undefined : statusFilter;
            const response = await adminListExperienceRevisions(
                filter,
                nextCursor,
                mfaCode || undefined
            );
            setRevisions((current) => [...current, ...response.data]);
            setNextCursor(response.next_cursor);
        } catch (cause) {
            setMoreError(describeError(cause));
        } finally {
            setLoadingMore(false);
        }
    }

    return (
        <div className="flex flex-col gap-6">
            <header className="border-b border-ink/10 pb-6">
                <p className="font-sans text-sm text-copy-muted">管理模組</p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <h1 className="font-serif text-4xl tracking-[-0.04em] text-ink sm:text-5xl">
                            文章管理
                        </h1>
                        <p className="mt-3 max-w-3xl font-sans text-sm leading-6 text-copy-muted">
                            新增文章並送交審核；檢視全文後按「確認上架」，文章才會公開。
                        </p>
                    </div>
                    <Button
                        type="button"
                        className="h-10 px-4 font-sans text-sm"
                        aria-expanded={showSubmissionForm}
                        onClick={() => setShowSubmissionForm((current) => !current)}
                    >
                        {showSubmissionForm ? "取消新增" : "新增文章"}
                    </Button>
                </div>
            </header>

            {showSubmissionForm ? (
                <ArticleSubmissionForm
                    onClose={() => setShowSubmissionForm(false)}
                    onSubmitted={() => {
                        refreshQueue("pending_review");
                    }}
                    onDraftCreated={() => {
                        refreshQueue("draft");
                    }}
                />
            ) : null}

            <section
                className="flex flex-wrap items-end justify-between gap-4"
                aria-label="文章篩選"
            >
                <label className="flex flex-col gap-2 font-sans text-sm text-ink">
                    審核狀態
                    <select
                        className="border-control-border focus-visible:outline-focus min-w-44 rounded-[var(--radius-small)] border bg-surface px-3 py-2 text-sm text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2"
                        value={statusFilter}
                        onChange={(event) => refreshQueue(event.target.value as StatusFilter)}
                    >
                        <option value="pending_review">待審核</option>
                        <option value="draft">草稿</option>
                        <option value="approved">已通過</option>
                        <option value="rejected">已退回</option>
                        <option value="all">全部文章版本</option>
                    </select>
                </label>
                <Button
                    type="button"
                    variant="secondary"
                    className="h-10 px-4 font-sans text-sm"
                    disabled={loading}
                    onClick={() => refreshQueue()}
                >
                    重新整理
                </Button>
            </section>

            {error ? <ErrorText>{error}</ErrorText> : null}
            {loading ? <LoadingState label="載入文章中…" /> : null}
            {!loading && !error && revisions.length === 0 ? (
                <AdminPanel>
                    <EmptyState
                        label={
                            statusFilter === "pending_review"
                                ? "目前沒有待審核文章。"
                                : "目前沒有符合條件的文章。"
                        }
                    />
                </AdminPanel>
            ) : null}
            {!loading && revisions.length > 0 ? (
                <div className="flex flex-col gap-3">
                    {revisions.map((revision) => (
                        <ArticleRevisionRow
                            key={revision.id}
                            revision={revision}
                            mfaCode={mfaCode}
                            accountID={account.id}
                            onReviewed={() => refreshQueue()}
                        />
                    ))}
                    {moreError ? <ErrorText>{moreError}</ErrorText> : null}
                    {nextCursor ? (
                        <div className="flex justify-center pt-2">
                            <Button
                                type="button"
                                variant="secondary"
                                className="h-10 px-4 font-sans text-sm"
                                disabled={loadingMore}
                                onClick={() => void loadMore()}
                            >
                                {loadingMore ? "載入中…" : "載入更多"}
                            </Button>
                        </div>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}
