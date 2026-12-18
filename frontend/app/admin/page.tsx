"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
    AlertTriangle,
    ArrowRight,
    BookOpen,
    CircleHelp,
    FileText,
    GraduationCap,
    Link2,
    Megaphone,
    MessageCircle,
    ScrollText,
    ShieldCheck,
    Trophy,
    Users
} from "lucide-react";
import {
    getPreviewMaintenance,
    getRequireAdminMfa,
    getStats,
    setPreviewMaintenance,
    setRequireAdminMfa,
    type AdminStats,
    type OutboxHealth,
    type PreviewFrontendPromotion
} from "../lib/api/admin";
import { ApiError } from "../lib/api/types";
import { useAdmin } from "./admin-context";
import Button from "../components/button";
import { Card } from "../components/card";
import Notice from "../components/notice";
import { StatusBadge } from "../components/status";
import {
    AdminPageHeader,
    AdminPanel,
    ErrorText,
    LoadingState,
    formatDate as formatDateTime
} from "./admin-ui";
import { identityTypeLabels } from "../lib/api/profile";

const adminModules = [
    {
        href: "/admin/school-directory",
        label: "學校名錄",
        description: "統一維護個人資料使用的大專院校與高中職名單，整理未收錄校名回報。",
        icon: GraduationCap,
        status: "open"
    },
    {
        href: "/admin/admissions",
        label: "簡章管理",
        description: "同步、上傳與審核官方招生簡章。",
        icon: BookOpen,
        status: "open"
    },
    {
        href: "/admin/admissions/program-links",
        label: "校系連結",
        description: "管理學校官網、系網與 ColleGo! 連結；人工確認上架後才會公開於「關於學系」。",
        icon: Link2,
        status: "open"
    },
    {
        href: "/admin/admissions/contributions",
        label: "資料回報",
        description: "檢視使用者回報的招生人數與歷屆簡章。",
        icon: FileText,
        status: "open"
    },
    {
        href: "/admin/users",
        label: "使用者管理",
        description: "查看帳號狀態、身份與管理員權限。",
        icon: Users,
        status: "open"
    },
    {
        href: "/admin/audit-log",
        label: "稽核紀錄",
        description: "追蹤管理操作與資料變更歷程。",
        icon: ScrollText,
        status: "open"
    },
    {
        href: "/admin/mail-routes",
        label: "郵件分類",
        description: "管理 mail.sta-tw.org 的收件分類，對應 Discord 論壇頻道。",
        icon: MessageCircle,
        status: "open"
    },
    {
        href: "/admin/policies",
        label: "條款維護",
        description: "編輯服務條款與隱私權政策，維持平台規範內容。",
        icon: ScrollText,
        status: "open"
    },
    {
        href: "/admin/advertising",
        label: "廣告中心",
        description: "管理文章總覽主視覺，未來可擴充廣告版位與素材。",
        icon: Megaphone,
        status: "open"
    },
    {
        label: "申請管理",
        description: "查看與處理學生的特殊選才申請。",
        icon: FileText,
        status: "planned"
    },
    {
        href: "/admin/articles",
        label: "文章管理",
        description: "檢視待審心得文章，確認全文後上架或退回修改。",
        icon: FileText,
        status: "open"
    },
    {
        href: "/admin/forum",
        label: "論壇管理",
        description: "查看發文者紀錄，關閉回覆或刪除不當討論串／回覆。",
        icon: MessageCircle,
        status: "open"
    },
    {
        href: "/admin/verification",
        label: "身份驗證",
        description: "審核應屆、歷屆特選生、家長與師長的身份申請。",
        icon: ShieldCheck,
        status: "open"
    },
    {
        href: "/admin/portfolios",
        label: "備審審核",
        description: "檢視交換與公開備審的 PDF，通過後才會分享。",
        icon: FileText,
        status: "open"
    },
    {
        label: "放榜批次",
        description: "管理放榜資料的審核與發布。",
        icon: Trophy,
        status: "planned"
    },
    {
        href: "/admin/support",
        label: "客服單",
        description: "回覆使用者的客服單、下載附件並結案。",
        icon: CircleHelp,
        status: "open"
    }
] as const;

export default function AdminDashboardPage() {
    const { mfaCode } = useAdmin();
    const [stats, setStats] = useState<AdminStats | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [requireMfa, setRequireMfaState] = useState<boolean | null>(null);
    const [mfaToggleBusy, setMfaToggleBusy] = useState(false);
    const [mfaToggleError, setMfaToggleError] = useState<string | null>(null);
    const [previewMaintenance, setPreviewMaintenanceState] = useState<boolean | null>(null);
    const [previewPromotion, setPreviewPromotion] = useState<PreviewFrontendPromotion | null>(null);
    const [previewBusy, setPreviewBusy] = useState(false);
    const [previewError, setPreviewError] = useState<string | null>(null);

    useEffect(() => {
        let ignore = false;
        getStats(mfaCode || undefined)
            .then((data) => !ignore && setStats(data))
            .catch(
                (cause) =>
                    !ignore && setError(cause instanceof ApiError ? cause.message : "載入失敗")
            );
        getPreviewMaintenance(mfaCode || undefined)
            .then((data) => {
                if (ignore) return;
                setPreviewMaintenanceState(data.value);
                setPreviewPromotion(data.promotion ?? null);
                setPreviewError(null);
            })
            .catch(() => !ignore && setPreviewError("無法載入預覽入口狀態。"));
        getRequireAdminMfa(mfaCode || undefined)
            .then((data) => !ignore && setRequireMfaState(data.value))
            .catch(() => {
                // Leave requireMfa as null (toggle just stays hidden) —
                // this section is a nice-to-have, not core to the page.
            });
        return () => {
            ignore = true;
        };
    }, [mfaCode]);

    const previewPromotionActive =
        previewPromotion?.status === "queued" || previewPromotion?.status === "running";

    useEffect(() => {
        if (!previewPromotionActive) return;
        let ignore = false;
        let timeout: number | undefined;
        const refresh = async () => {
            try {
                const data = await getPreviewMaintenance(mfaCode || undefined);
                if (ignore) return;
                setPreviewMaintenanceState(data.value);
                setPreviewPromotion(data.promotion ?? null);
                setPreviewError(null);
            } catch {
                if (!ignore) setPreviewError("無法取得開發版發布狀態，請稍後重試。");
            } finally {
                if (!ignore) timeout = window.setTimeout(refresh, 5000);
            }
        };
        void refresh();
        return () => {
            ignore = true;
            if (timeout !== undefined) window.clearTimeout(timeout);
        };
    }, [mfaCode, previewPromotionActive]);

    async function handleTogglePreviewMaintenance() {
        if (previewMaintenance === null || previewBusy) return;
        setPreviewBusy(true);
        setPreviewError(null);
        try {
            const cancelQueuedPromotion = previewPromotion?.status === "queued";
            const result = await setPreviewMaintenance(
                cancelQueuedPromotion || !previewMaintenance,
                mfaCode || undefined
            );
            setPreviewMaintenanceState(result.value);
            setPreviewPromotion(result.promotion ?? null);
        } catch (cause) {
            if (cause instanceof ApiError && cause.code === "preview_promotion_running") {
                try {
                    const latest = await getPreviewMaintenance(mfaCode || undefined);
                    setPreviewMaintenanceState(latest.value);
                    setPreviewPromotion(latest.promotion ?? null);
                    setPreviewError("開發版發布已開始，完成後會自動切換正式版。");
                    return;
                } catch {
                    // Keep the original conflict message if the refresh also fails.
                }
            }
            setPreviewError(cause instanceof ApiError ? cause.message : "更新失敗，請稍後再試。");
        } finally {
            setPreviewBusy(false);
        }
    }

    async function handleToggleRequireMfa() {
        if (requireMfa === null || mfaToggleBusy) return;
        setMfaToggleBusy(true);
        setMfaToggleError(null);
        const next = !requireMfa;
        try {
            const result = await setRequireAdminMfa(next, mfaCode || undefined);
            setRequireMfaState(result.value);
        } catch (cause) {
            setMfaToggleError(cause instanceof ApiError ? cause.message : "更新失敗，請稍後再試。");
        } finally {
            setMfaToggleBusy(false);
        }
    }

    return (
        <AdminPageHeader
            title="管理總覽"
            description="從這裡進入各個管理模組，掌握平台資料與目前的系統狀態。"
            actions={
                stats ? (
                    <p className="font-sans text-sm text-copy-muted">
                        資料截至 {formatDateTime(stats.generated_at)}
                    </p>
                ) : null
            }
        >
            <section aria-labelledby="admin-modules-title" className="flex flex-col gap-4">
                <div>
                    <h2
                        id="admin-modules-title"
                        className="font-sans text-xl font-medium text-ink sm:text-2xl"
                    >
                        管理模組
                    </h2>
                    <p className="mt-1 font-sans text-sm text-copy-muted">
                        已開放的功能可以直接進入；其他模組會依照後端功能完成狀態陸續開放。
                    </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {adminModules.map((module) => {
                        const Icon = module.icon;
                        const content = (
                            <>
                                <div className="flex items-start justify-between gap-4">
                                    <span
                                        className={
                                            module.status === "open"
                                                ? "flex size-10 items-center justify-center rounded-full bg-accent-yellow text-ink"
                                                : "flex size-10 items-center justify-center rounded-full bg-ink/5 text-copy-muted"
                                        }
                                    >
                                        <Icon aria-hidden className="size-5" />
                                    </span>
                                    <StatusBadge
                                        tone={module.status === "open" ? "success" : "neutral"}
                                        size="sm"
                                    >
                                        {module.status === "open" ? "已開放" : "規劃中"}
                                    </StatusBadge>
                                </div>
                                <div className="mt-6 flex items-end justify-between gap-3">
                                    <div className="min-w-0">
                                        <h3 className="font-sans text-base font-medium text-ink">
                                            {module.label}
                                        </h3>
                                        <p className="mt-2 font-sans text-sm leading-6 text-copy-muted">
                                            {module.description}
                                        </p>
                                    </div>
                                    {module.status === "open" ? (
                                        <ArrowRight
                                            aria-hidden
                                            className="mb-1 size-5 shrink-0 text-copy-muted transition-transform group-hover:translate-x-1"
                                        />
                                    ) : null}
                                </div>
                            </>
                        );

                        return "href" in module ? (
                            <Link
                                key={module.label}
                                href={module.href}
                                className="group rounded-[var(--radius-panel)] border border-ink/10 bg-surface p-5 focus-ring transition-[border-color,box-shadow,transform] hover:-translate-y-0.5 hover:border-ink/25 hover:shadow-[var(--shadow-card)] sm:p-6"
                            >
                                {content}
                            </Link>
                        ) : (
                            <div
                                key={module.label}
                                className="rounded-[var(--radius-panel)] border border-dashed border-ink/15 bg-surface p-5 opacity-75 sm:p-6"
                            >
                                {content}
                            </div>
                        );
                    })}
                </div>
            </section>

            <Card
                title="預覽入口（特.tw）"
                description="啟動維護後，管理員在特.tw 可預覽 dev_frontend，其他訪客會看到維護頁。發布開發版並結束維護時，系統會先建置及檢查開發版，再更新正式 frontend；成功後 sta-tw.org 與特.tw 一般版都會使用新版本。"
                actions={
                    <Button
                        type="button"
                        variant={previewMaintenance ? "primary" : "secondary"}
                        size="sm"
                        onClick={() => void handleTogglePreviewMaintenance()}
                        disabled={
                            previewMaintenance === null ||
                            previewBusy ||
                            previewPromotion?.status === "running"
                        }
                        className="whitespace-nowrap"
                    >
                        {previewMaintenance === null
                            ? "載入中…"
                            : previewBusy
                              ? "處理中…"
                              : previewPromotion?.status === "running"
                                ? "正在發布…"
                                : previewPromotion?.status === "queued"
                                  ? "取消發布並維持維護"
                                  : previewMaintenance
                                    ? "發布開發版並結束維護"
                                    : "啟動維護模式"}
                    </Button>
                }
            >
                <div className="mt-4 flex flex-col gap-3">
                    {previewMaintenance !== null && (
                        <p className="flex flex-wrap items-center gap-2 font-sans text-sm text-copy-muted">
                            目前狀態：
                            <StatusBadge
                                tone={previewMaintenance ? "pending" : "success"}
                                size="sm"
                            >
                                {previewPromotion?.status === "queued"
                                    ? "等待發布；特.tw 維持維護畫面"
                                    : previewPromotion?.status === "running"
                                      ? "正在建置並檢查開發版；完成後才會切換正式版"
                                      : previewMaintenance
                                        ? previewPromotion?.status === "failed"
                                            ? "發布失敗；維護模式仍開啟，可重試"
                                            : "維護中（管理員可預覽開發版）"
                                        : previewPromotion?.status === "succeeded"
                                          ? "正式版已更新；特.tw 已導回 frontend"
                                          : "正式版（特.tw 與 sta-tw.org 共用）"}
                            </StatusBadge>
                        </p>
                    )}
                    {previewPromotion?.source_sha256 && (
                        <p className="font-sans text-xs text-copy-muted">
                            已發布開發版來源：{previewPromotion.source_sha256.slice(0, 12)}
                        </p>
                    )}
                    {previewPromotion?.status === "failed" && previewPromotion.error && (
                        <ErrorText>{previewPromotion.error}</ErrorText>
                    )}
                    <ErrorText>{previewError}</ErrorText>
                </div>
            </Card>

            <Card
                title="系統設定"
                description="管理員雙重驗證（MFA）"
                actions={
                    <Button
                        type="button"
                        variant={requireMfa ? "primary" : "secondary"}
                        size="sm"
                        onClick={() => void handleToggleRequireMfa()}
                        disabled={requireMfa === null || mfaToggleBusy}
                        className="whitespace-nowrap"
                    >
                        {requireMfa === null
                            ? "載入中…"
                            : mfaToggleBusy
                              ? "更新中…"
                              : requireMfa
                                ? "已啟用（點擊關閉）"
                                : "已關閉（點擊啟用）"}
                    </Button>
                }
            >
                <div className="mt-4 flex flex-col gap-3">
                    <Notice tone="warning">
                        目前前台還沒有綁定驗證器的畫面，開啟後會讓所有管理員帳號卡在無法通過的驗證步驟，建議在那個流程做好之前保持關閉。
                    </Notice>
                    <ErrorText>{mfaToggleError}</ErrorText>
                </div>
            </Card>

            <ErrorText>{error}</ErrorText>

            {!stats ? (
                <LoadingState label="載入系統概況中…" />
            ) : (
                <>
                    <section aria-labelledby="admin-stats-title" className="flex flex-col gap-4">
                        <div>
                            <h2
                                id="admin-stats-title"
                                className="font-sans text-xl font-medium text-ink sm:text-2xl"
                            >
                                系統概況
                            </h2>
                            <p className="mt-1 font-sans text-sm text-copy-muted">
                                各服務目前的資料數量與處理狀態。
                            </p>
                        </div>
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            <StatGroup
                                title="帳號"
                                entries={[
                                    ["總數", stats.accounts.total],
                                    ["啟用中", stats.accounts.active],
                                    ["已停權", stats.accounts.suspended],
                                    ["信箱已驗證", stats.accounts.verified],
                                    [identityTypeLabels.student, stats.accounts.students],
                                    [identityTypeLabels.senior, stats.accounts.seniors],
                                    [identityTypeLabels.parent, stats.accounts.parents],
                                    [identityTypeLabels.educator, stats.accounts.educators]
                                ]}
                            />
                            <StatGroup
                                title="申請"
                                entries={[
                                    ["總數", stats.applications.total],
                                    ["草稿", stats.applications.draft],
                                    ["已確認", stats.applications.confirmed],
                                    ["已撤回", stats.applications.withdrawn],
                                    ["已封存", stats.applications.archived]
                                ]}
                            />
                            <StatGroup
                                title="心得文章"
                                entries={[
                                    ["總數", stats.experiences.total],
                                    ["已發布", stats.experiences.published],
                                    ["隱藏", stats.experiences.hidden],
                                    ["已下架", stats.experiences.unpublished]
                                ]}
                            />
                            <StatGroup
                                title="論壇"
                                entries={[
                                    ["空間", stats.forum.spaces],
                                    ["討論串", stats.forum.threads],
                                    ["貼文", stats.forum.posts]
                                ]}
                            />
                            <StatGroup
                                title="聊天室"
                                entries={[["閒聊訊息", stats.chat.lounge_messages]]}
                            />
                            <StatGroup
                                title="客服單"
                                entries={[
                                    ["總數", stats.support_tickets.total],
                                    ["處理中", stats.support_tickets.open],
                                    ["已結案", stats.support_tickets.closed]
                                ]}
                            />
                            <StatGroup
                                title="身份驗證申請"
                                entries={[
                                    ["待審核", stats.verification_requests.pending],
                                    ["已通過", stats.verification_requests.approved],
                                    ["已拒絕", stats.verification_requests.rejected]
                                ]}
                            />
                            <StatGroup
                                title="放榜批次"
                                entries={[
                                    ["總數", stats.result_batches.total],
                                    ["待審核", stats.result_batches.pending_review],
                                    ["已發布", stats.result_batches.published]
                                ]}
                            />
                            <StatGroup
                                title="稽核紀錄"
                                entries={[["總筆數", stats.audit_log.total]]}
                            />
                        </div>
                    </section>

                    <Card title="背景佇列健康度">
                        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                            <OutboxCard label="電子郵件" health={stats.outbox.email} />
                            <OutboxCard label="聊天室同步" health={stats.outbox.chat_sync} />
                            <OutboxCard
                                label="客服 Discord"
                                health={stats.outbox.support_discord}
                            />
                            <OutboxCard
                                label="意願通知"
                                health={stats.outbox.willingness_notifications}
                            />
                        </div>
                    </Card>
                </>
            )}
        </AdminPageHeader>
    );
}

function StatGroup({ title, entries }: { title: string; entries: Array<[string, number]> }) {
    return (
        <AdminPanel className="sm:p-6">
            <h3 className="font-sans text-base font-medium text-ink">{title}</h3>
            <dl className="mt-4 flex flex-col gap-2">
                {entries.map(([label, value]) => (
                    <div key={label} className="flex items-baseline justify-between gap-3">
                        <dt className="font-sans text-sm text-copy-muted">{label}</dt>
                        <dd className="font-sans text-lg font-medium text-ink">
                            {value.toLocaleString("zh-TW")}
                        </dd>
                    </div>
                ))}
            </dl>
        </AdminPanel>
    );
}

function OutboxCard({ label, health }: { label: string; health: OutboxHealth }) {
    const alert = health.abandoned > 0;
    return (
        <div
            className={
                alert
                    ? "rounded-[var(--radius-control)] border border-danger/30 bg-danger/5 p-4"
                    : "rounded-[var(--radius-control)] bg-ink/[0.03] p-4"
            }
        >
            <div className="flex items-center gap-2">
                <h3 className="font-sans text-base font-medium text-ink">{label}</h3>
                {alert ? <AlertTriangle aria-hidden className="size-4 text-danger" /> : null}
            </div>
            <dl className="mt-2 flex flex-col gap-1 font-sans text-sm text-copy-muted">
                {(
                    [
                        ["待處理", health.pending],
                        ["失敗重試中", health.failed],
                        ["放棄", health.abandoned]
                    ] as const
                ).map(([name, value]) => (
                    <div key={name} className="flex items-baseline justify-between gap-3">
                        <dt>{name}</dt>
                        <dd
                            className={
                                alert && name === "放棄"
                                    ? "font-medium text-danger"
                                    : "font-medium text-ink"
                            }
                        >
                            {value.toLocaleString("zh-TW")}
                        </dd>
                    </div>
                ))}
            </dl>
        </div>
    );
}
