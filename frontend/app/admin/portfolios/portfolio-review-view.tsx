"use client";

import { useEffect, useState } from "react";
import { Check, ExternalLink, Eye, FileText, Loader2, RefreshCw, X } from "lucide-react";
import Button from "../../components/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/tabs";
import { adminListPortfolios, reviewPortfolio } from "../../lib/api/admin";
import {
    getPortfolioItemDownload,
    portfolioLabel,
    type Portfolio,
    type PortfolioItem,
    type PortfolioReviewStatus
} from "../../lib/api/portfolio";
import { formatBytes } from "../../lib/format";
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

const PAGE_SIZE = 50;
const REASON_MAX_LENGTH = 2000;

type StatusFilter = Exclude<PortfolioReviewStatus, "draft">;

const statusTabs: { value: StatusFilter; label: string; empty: string }[] = [
    { value: "pending_review", label: "待審核", empty: "目前沒有待審核的備審。" },
    { value: "approved", label: "已通過", empty: "目前沒有已通過的備審。" },
    { value: "rejected", label: "已退回", empty: "目前沒有已退回的備審。" }
];

const statusLabel: Record<PortfolioReviewStatus, string> = {
    draft: "草稿",
    pending_review: "待審核",
    approved: "已通過",
    rejected: "已退回"
};

const statusTone: Record<PortfolioReviewStatus, BadgeTone> = {
    draft: "neutral",
    pending_review: "warning",
    approved: "positive",
    rejected: "negative"
};

const visibilityLabel: Record<Portfolio["visibility"], string> = {
    private: "私人",
    exchange: "交換備審",
    public: "公開備審"
};

interface ReviewTarget {
    portfolio: Portfolio;
    approved: boolean;
}

export default function PortfolioReviewView() {
    const { mfaCode } = useAdmin();
    const [status, setStatus] = useState<StatusFilter>("pending_review");
    const [portfolios, setPortfolios] = useState<Portfolio[]>([]);
    const [hasMore, setHasMore] = useState(false);
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [reloadKey, setReloadKey] = useState(0);
    const [target, setTarget] = useState<ReviewTarget | null>(null);

    useEffect(() => {
        let active = true;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setLoading(true);
        setError(null);
        adminListPortfolios({ status, limit: PAGE_SIZE }, mfaCode || undefined)
            .then(({ data }) => {
                if (!active) return;
                setPortfolios(data);
                setHasMore(data.length === PAGE_SIZE);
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
    }, [status, mfaCode, reloadKey]);

    async function loadMore() {
        if (loadingMore) return;
        setLoadingMore(true);
        setError(null);
        try {
            const { data } = await adminListPortfolios(
                { status, limit: PAGE_SIZE, offset: portfolios.length },
                mfaCode || undefined
            );
            setPortfolios((current) => [...current, ...data]);
            setHasMore(data.length === PAGE_SIZE);
        } catch (cause) {
            setError(describeError(cause));
        } finally {
            setLoadingMore(false);
        }
    }

    function changeStatus(next: string) {
        setPortfolios([]);
        setNotice(null);
        setStatus(next as StatusFilter);
    }

    return (
        <div className="flex flex-col gap-6">
            <header className="flex flex-wrap items-end justify-between gap-4 border-b border-ink/10 pb-5">
                <div>
                    <p className="font-sans text-sm text-copy-muted">管理後台／內容審核</p>
                    <h1 className="mt-2 font-serif text-hero-subtitle text-ink">備審審核</h1>
                    <p className="mt-2 max-w-3xl font-sans text-sm leading-6 text-copy-muted">
                        交換與公開備審送出後需經審核才會分享；請檢視每份 PDF 後再通過或退回。
                    </p>
                </div>
                <Button
                    type="button"
                    variant="secondary"
                    className="h-10 gap-2 px-4 text-sm"
                    disabled={loading}
                    onClick={() => setReloadKey((key) => key + 1)}
                >
                    {loading ? (
                        <Loader2 aria-hidden className="size-4 animate-spin" />
                    ) : (
                        <RefreshCw aria-hidden className="size-4" />
                    )}
                    重新整理
                </Button>
            </header>

            {notice ? (
                <p
                    role="status"
                    className="rounded-[var(--radius-small)] bg-accent-green-strong/40 px-4 py-3 font-sans text-sm text-ink"
                >
                    {notice}
                </p>
            ) : null}

            <Tabs value={status} onValueChange={changeStatus} className="flex flex-col gap-4">
                <TabsList aria-label="審核狀態">
                    {statusTabs.map((tab) => (
                        <TabsTrigger key={tab.value} value={tab.value}>
                            {tab.label}
                            {tab.value === status && !loading
                                ? ` (${portfolios.length}${hasMore ? "+" : ""})`
                                : ""}
                        </TabsTrigger>
                    ))}
                </TabsList>
                {statusTabs.map((tab) => (
                    <TabsContent key={tab.value} value={tab.value} className="flex flex-col gap-3">
                        {error ? <ErrorText>{error}</ErrorText> : null}
                        {loading ? (
                            <LoadingState label="載入備審中…" />
                        ) : !error && portfolios.length === 0 ? (
                            <AdminPanel>
                                <EmptyState label={tab.empty} />
                            </AdminPanel>
                        ) : (
                            portfolios.map((portfolio) => (
                                <PortfolioRow
                                    key={portfolio.id}
                                    portfolio={portfolio}
                                    onReview={(approved) => setTarget({ portfolio, approved })}
                                />
                            ))
                        )}
                        {!loading && hasMore ? (
                            <div className="flex justify-center pt-2">
                                <Button
                                    type="button"
                                    variant="secondary"
                                    className="h-10 px-4 text-sm"
                                    disabled={loadingMore}
                                    onClick={() => void loadMore()}
                                >
                                    {loadingMore ? "載入中…" : "載入更多"}
                                </Button>
                            </div>
                        ) : null}
                    </TabsContent>
                ))}
            </Tabs>

            <ReviewDialog
                key={target ? `${target.portfolio.id}-${target.approved}` : "none"}
                target={target}
                mfaCode={mfaCode}
                onClose={() => setTarget(null)}
                onDone={(approved) => {
                    setTarget(null);
                    setNotice(
                        approved
                            ? "已通過備審，作者選擇的對象現在可以看到這份備審。"
                            : "已退回備審，作者會看到退回原因並可修改後重新送審。"
                    );
                    setReloadKey((key) => key + 1);
                }}
            />
        </div>
    );
}

function PortfolioRow({
    portfolio,
    onReview
}: {
    portfolio: Portfolio;
    onReview: (approved: boolean) => void;
}) {
    const pending = portfolio.review_status === "pending_review";
    return (
        <AdminPanel className="p-0">
            <article className="p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                        <h2 className="font-serif text-xl break-words text-ink">
                            {portfolioLabel(portfolio)}
                        </h2>
                        <p className="mt-1 font-sans text-sm text-copy-muted">
                            作者：{portfolio.author_name}
                            {portfolio.author_name !== portfolio.author_username
                                ? `（@${portfolio.author_username}）`
                                : ""}
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={statusTone[portfolio.review_status]}>
                            {statusLabel[portfolio.review_status]}
                        </Badge>
                        <Badge>{visibilityLabel[portfolio.visibility]}</Badge>
                    </div>
                </div>

                <dl className="mt-4 grid grid-cols-2 gap-3 font-sans text-sm lg:grid-cols-4">
                    <Detail label="學年度" value={`${portfolio.academic_year} 學年度`} />
                    <Detail label="學校" value={portfolio.school_name} />
                    <Detail label="系所" value={portfolio.program_name} />
                    <Detail label="分享方式" value={visibilityLabel[portfolio.visibility]} />
                    <Detail label="建立時間" value={formatDate(portfolio.created_at)} />
                    <Detail label="最後更新" value={formatDate(portfolio.updated_at)} />
                </dl>

                {portfolio.rejection_reason ? (
                    <p className="mt-4 rounded-[var(--radius-small)] bg-red-50 px-3 py-2 font-sans text-sm break-words text-red-800">
                        退回原因：{portfolio.rejection_reason}
                    </p>
                ) : null}

                <section className="mt-4 border-t border-ink/10 pt-4" aria-label="備審檔案">
                    <h3 className="font-sans text-sm font-bold text-ink">
                        檔案（{portfolio.items.length}）
                    </h3>
                    {portfolio.items.length === 0 ? (
                        <p className="mt-2 font-sans text-sm text-copy-muted">沒有檔案。</p>
                    ) : (
                        <ol className="mt-3 flex flex-col gap-2">
                            {portfolio.items.map((item) => (
                                <PortfolioItemRow key={item.id} item={item} />
                            ))}
                        </ol>
                    )}
                </section>

                {pending ? (
                    <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-ink/10 pt-4">
                        <Button
                            type="button"
                            variant="secondary"
                            className="h-10 gap-2 px-4 text-sm"
                            onClick={() => onReview(false)}
                        >
                            <X aria-hidden className="size-4" />
                            退回
                        </Button>
                        <Button
                            type="button"
                            className="h-10 gap-2 px-4 text-sm"
                            disabled={portfolio.items.length === 0}
                            onClick={() => onReview(true)}
                        >
                            <Check aria-hidden className="size-4" />
                            通過
                        </Button>
                    </div>
                ) : null}
            </article>
        </AdminPanel>
    );
}

function PortfolioItemRow({ item }: { item: PortfolioItem }) {
    const [pending, setPending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);

    async function view() {
        if (pending) return;
        setPending(true);
        setError(null);
        setFallbackUrl(null);
        // Open the tab during the click so popup blockers allow it, then
        // point it at the short-lived signed URL once it arrives.
        const tab = window.open("", "_blank");
        try {
            const { url } = await getPortfolioItemDownload(item.id);
            if (tab) {
                tab.opener = null;
                tab.location.href = url;
            } else {
                setFallbackUrl(url);
            }
        } catch (cause) {
            tab?.close();
            setError(describeError(cause));
        } finally {
            setPending(false);
        }
    }

    return (
        <li className="rounded-[var(--radius-small)] border border-ink/10 bg-white/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2">
                    <FileText aria-hidden className="mt-0.5 size-4 shrink-0 text-copy-muted" />
                    <div className="min-w-0">
                        <p className="font-sans text-sm font-medium break-words text-ink">
                            {item.name}
                        </p>
                        <p className="mt-0.5 font-sans text-xs text-copy-muted">
                            <span className="break-all">{item.file_name}</span>・
                            {formatBytes(item.file_size_bytes)}・更新於{" "}
                            {formatDate(item.updated_at)}
                        </p>
                    </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {fallbackUrl ? (
                        <a
                            href={fallbackUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            referrerPolicy="no-referrer"
                            className="inline-flex h-9 items-center gap-1.5 px-2 font-sans text-sm text-ink underline underline-offset-4"
                        >
                            <ExternalLink aria-hidden className="size-4" />
                            開啟檔案
                        </a>
                    ) : null}
                    <Button
                        type="button"
                        variant="secondary"
                        className="h-9 gap-2 px-3 text-sm"
                        disabled={pending}
                        aria-label={`檢視 ${item.name}`}
                        onClick={() => void view()}
                    >
                        {pending ? (
                            <Loader2 aria-hidden className="size-4 animate-spin" />
                        ) : (
                            <Eye aria-hidden className="size-4" />
                        )}
                        檢視
                    </Button>
                </div>
            </div>
            {error ? (
                <div className="mt-2">
                    <ErrorText>{error}</ErrorText>
                </div>
            ) : null}
        </li>
    );
}

function ReviewDialog({
    target,
    mfaCode,
    onClose,
    onDone
}: {
    target: ReviewTarget | null;
    mfaCode: string;
    onClose: () => void;
    onDone: (approved: boolean) => void;
}) {
    const [reason, setReason] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const rejecting = target ? !target.approved : false;

    async function submit() {
        if (!target || pending) return;
        if (rejecting && !reason.trim()) return;
        setPending(true);
        setError(null);
        try {
            await reviewPortfolio(
                target.portfolio.id,
                { approved: target.approved, reason: rejecting ? reason.trim() : "" },
                mfaCode || undefined
            );
            onDone(target.approved);
        } catch (cause) {
            setError(describeError(cause));
        } finally {
            setPending(false);
        }
    }

    return (
        <AdminDialog
            open={target !== null}
            onOpenChange={(open) => !open && !pending && onClose()}
            title={rejecting ? "退回這份備審？" : "通過這份備審？"}
            description={
                target
                    ? `${target.portfolio.academic_year} 學年度 ${portfolioLabel(target.portfolio)}・${target.portfolio.author_name}`
                    : undefined
            }
        >
            {rejecting ? (
                <label className="flex flex-col gap-1">
                    <span className="font-sans text-xs text-copy-muted">退回原因（必填）</span>
                    <textarea
                        className={textareaClass}
                        rows={4}
                        maxLength={REASON_MAX_LENGTH}
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        placeholder="說明需要修改的地方，作者會看到這段文字"
                        required
                    />
                </label>
            ) : (
                <p className="font-sans text-sm leading-6 text-ink/80">
                    通過後，這份備審會依作者選擇的方式（
                    {target ? visibilityLabel[target.portfolio.visibility] : ""}
                    ）分享給其他使用者。
                </p>
            )}
            {error ? <ErrorText>{error}</ErrorText> : null}
            <div className="flex justify-end gap-2 pt-2">
                <Button
                    type="button"
                    variant="secondary"
                    className="h-10 px-4 text-sm"
                    disabled={pending}
                    onClick={onClose}
                >
                    取消
                </Button>
                <Button
                    type="button"
                    variant={rejecting ? "danger" : "primary"}
                    className="h-10 gap-2 px-4 text-sm"
                    disabled={pending || (rejecting && !reason.trim())}
                    onClick={() => void submit()}
                >
                    {pending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
                    {pending ? "處理中…" : rejecting ? "確認退回" : "確認通過"}
                </Button>
            </div>
        </AdminDialog>
    );
}

function Detail({ label, value }: { label: string; value: string }) {
    return (
        <div className="min-w-0">
            <dt className="font-sans text-xs font-bold tracking-wide text-copy-muted">{label}</dt>
            <dd className="mt-1 font-sans text-sm leading-6 break-words text-ink">{value}</dd>
        </div>
    );
}
