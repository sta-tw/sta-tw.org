"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Download, ExternalLink, Eye, Loader2, X } from "lucide-react";
import Button from "../../../components/button";
import Notice from "../../../components/notice";
import Select from "../../../components/select";
import { StatusBadge, type BadgeTone } from "../../../components/status";
import {
    getAdminAdmissionsContributionContent,
    listAdminAdmissionsContributions,
    reviewAdminAdmissionsContribution,
    type AdmissionsContribution,
    type ContributionAttachmentPurpose,
    type ContributionCategory,
    type ContributionStatus
} from "../../../lib/api/contributions";
import { ApiError } from "../../../lib/api/types";
import { formatNumericDate } from "../../../lib/format";
import { useAdmin } from "../../admin-context";
import { AdminPageHeader, AdminPanel, EmptyState, ErrorText, LoadingState } from "../../admin-ui";

const categoryLabels: Record<ContributionCategory, string> = {
    applicants: "應屆報名人數",
    second_stage: "進入二階人數",
    waitlist: "應屆遞補人數",
    historical_brochure: "歷屆簡章"
};

const statusLabels: Record<ContributionStatus, string> = {
    pending: "待審核",
    accepted: "已採用",
    rejected: "未採用"
};

const statusTones: Record<ContributionStatus, BadgeTone> = {
    pending: "pending",
    accepted: "success",
    rejected: "danger"
};

const statusFilterOptions = [
    { value: "pending", label: "待審核" },
    { value: "accepted", label: "已採用" },
    { value: "rejected", label: "未採用" },
    { value: "all", label: "全部狀態" }
];

const attachmentPurposeTones: Record<ContributionAttachmentPurpose, BadgeTone> = {
    data: "neutral",
    evidence: "success",
    brochure: "neutral",
    legacy: "pending"
};

const attachmentPurposeLabels: Record<ContributionAttachmentPurpose, string> = {
    data: "資料檔",
    evidence: "佐證資料",
    brochure: "歷屆簡章",
    legacy: "既有附件（用途未分類）"
};

export default function AdmissionsContributionsView() {
    const { mfaCode } = useAdmin();
    const [status, setStatus] = useState<ContributionStatus | "all">("pending");
    const [items, setItems] = useState<AdmissionsContribution[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busyID, setBusyID] = useState<string | null>(null);
    const [activeAttachment, setActiveAttachment] = useState<{
        contributionID: string;
        attachmentID: string;
        url: string;
    } | null>(null);
    const attachmentURLRef = useRef<string | null>(null);

    useEffect(
        () => () => {
            if (attachmentURLRef.current) URL.revokeObjectURL(attachmentURLRef.current);
        },
        []
    );

    const load = useCallback(async () => {
        setError(null);
        try {
            const response = await listAdminAdmissionsContributions(
                status === "all" ? undefined : status,
                mfaCode || undefined
            );
            setItems(response.data);
        } catch (cause) {
            setError(cause instanceof ApiError ? cause.message : "載入資料回報失敗。請稍後再試。");
            setItems((current) => current ?? []);
        }
    }, [mfaCode, status]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void load();
    }, [load]);

    async function review(item: AdmissionsContribution, nextStatus: "accepted" | "rejected") {
        if (busyID) return;
        setBusyID(item.id);
        setError(null);
        try {
            await reviewAdminAdmissionsContribution(item.id, nextStatus, mfaCode || undefined);
            await load();
        } catch (cause) {
            setError(cause instanceof ApiError ? cause.message : "更新回報狀態失敗。請稍後再試。");
        } finally {
            setBusyID(null);
        }
    }

    async function loadAttachment(item: AdmissionsContribution, attachmentID: string) {
        if (busyID) return;
        setBusyID(item.id);
        setError(null);
        try {
            const blob = await getAdminAdmissionsContributionContent(
                item.id,
                attachmentID,
                mfaCode || undefined
            );
            const url = URL.createObjectURL(blob);
            if (attachmentURLRef.current) URL.revokeObjectURL(attachmentURLRef.current);
            attachmentURLRef.current = url;
            setActiveAttachment({ contributionID: item.id, attachmentID, url });
        } catch (cause) {
            setError(cause instanceof ApiError ? cause.message : "無法載入附件。請稍後再試。");
        } finally {
            setBusyID(null);
        }
    }

    async function downloadAttachment(
        item: AdmissionsContribution,
        attachmentID: string,
        filename: string
    ) {
        if (busyID) return;
        setBusyID(item.id);
        setError(null);
        try {
            const blob = await getAdminAdmissionsContributionContent(
                item.id,
                attachmentID,
                mfaCode || undefined
            );
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = filename;
            document.body.append(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } catch (cause) {
            setError(cause instanceof ApiError ? cause.message : "無法下載附件。請稍後再試。");
        } finally {
            setBusyID(null);
        }
    }

    return (
        <AdminPageHeader
            group="招生資料"
            title="資料回報"
            description="檢視使用者送出的招生人數與歷屆簡章資料。採用回報後，同意公開的暱稱會列入前台感謝名單。"
            actions={
                <Select
                    compact
                    aria-label="篩選回報狀態"
                    options={statusFilterOptions}
                    value={status}
                    onChange={(event) =>
                        setStatus(event.target.value as ContributionStatus | "all")
                    }
                    wrapperClassName="w-full sm:w-40"
                />
            }
        >
            {error ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <ErrorText>{error}</ErrorText>
                    <Button variant="secondary" size="sm" onClick={() => void load()}>
                        重新載入
                    </Button>
                </div>
            ) : null}

            <section className="flex flex-col gap-4" aria-label="資料回報清單">
                {items === null ? (
                    <AdminPanel>
                        <LoadingState label="載入資料回報…" />
                    </AdminPanel>
                ) : items.length === 0 ? (
                    <AdminPanel>
                        <EmptyState
                            label={
                                error
                                    ? "載入失敗，請使用上方按鈕重新載入。"
                                    : "目前沒有符合條件的回報資料。"
                            }
                        />
                    </AdminPanel>
                ) : (
                    items.map((item) => (
                        <ContributionCard
                            key={item.id}
                            item={item}
                            busy={busyID === item.id}
                            activeAttachment={
                                activeAttachment?.contributionID === item.id
                                    ? activeAttachment
                                    : null
                            }
                            onReview={review}
                            onLoadAttachment={loadAttachment}
                            onDownloadAttachment={downloadAttachment}
                        />
                    ))
                )}
            </section>
        </AdminPageHeader>
    );
}

function ContributionCard({
    item,
    busy,
    activeAttachment,
    onReview,
    onLoadAttachment,
    onDownloadAttachment
}: {
    item: AdmissionsContribution;
    busy: boolean;
    activeAttachment: { contributionID: string; attachmentID: string; url: string } | null;
    onReview: (item: AdmissionsContribution, status: "accepted" | "rejected") => void;
    onLoadAttachment: (item: AdmissionsContribution, attachmentID: string) => void;
    onDownloadAttachment: (
        item: AdmissionsContribution,
        attachmentID: string,
        filename: string
    ) => void;
}) {
    return (
        <AdminPanel className="sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-sans text-xl font-medium break-words text-ink sm:text-2xl">
                            {item.school_name || categoryLabels[item.category]}
                        </h2>
                        <StatusBadge tone={statusTones[item.status]} size="sm">
                            {statusLabels[item.status]}
                        </StatusBadge>
                    </div>
                    <p className="mt-1 font-sans text-sm text-copy-muted">
                        {categoryLabels[item.category]}・{item.academic_year} 學年度・
                        {formatNumericDate(item.created_at)}
                    </p>
                </div>
                {item.status === "pending" ? (
                    <div className="flex shrink-0 flex-wrap gap-3">
                        <Button
                            size="sm"
                            className="gap-2"
                            disabled={busy}
                            onClick={() => onReview(item, "accepted")}
                        >
                            {busy ? (
                                <Loader2 aria-hidden className="size-4 animate-spin" />
                            ) : (
                                <Check aria-hidden className="size-4" />
                            )}
                            採用
                        </Button>
                        <Button
                            variant="secondary"
                            size="sm"
                            className="gap-2"
                            disabled={busy}
                            onClick={() => onReview(item, "rejected")}
                        >
                            <X aria-hidden className="size-4" />
                            未採用
                        </Button>
                    </div>
                ) : null}
            </div>

            <dl className="mt-5 grid gap-4 border-t border-ink/10 pt-4 sm:grid-cols-2">
                <Detail label="聯絡信箱" value={item.email} />
                {item.school_name ? <Detail label="提供學校" value={item.school_name} /> : null}
                {item.nickname ? (
                    <Detail
                        label="暱稱"
                        value={`${item.nickname}${item.publish_nickname ? "（同意公開，採用後列入感謝名單）" : "（不公開）"}`}
                    />
                ) : null}
            </dl>

            {item.data_text ? (
                <section className="mt-5">
                    <h3 className="font-sans text-base font-medium text-ink">回報內容</h3>
                    <pre className="mt-2 overflow-x-auto rounded-[var(--radius-control)] bg-ink/[0.03] p-4 font-sans text-sm leading-6 whitespace-pre-wrap text-ink">
                        {item.data_text}
                    </pre>
                </section>
            ) : null}

            {item.category !== "historical_brochure" &&
            !item.attachments?.some((attachment) => attachment.purpose === "evidence") ? (
                <Notice tone="warning" className="mt-5">
                    這筆回報尚無標記為佐證資料的附件，審核時可聯絡回報者補件。
                </Notice>
            ) : null}

            {item.reference_url ? (
                <div className="mt-5 flex flex-wrap items-center gap-3">
                    <a
                        href={item.reference_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 font-sans text-sm font-medium text-ink underline underline-offset-4"
                    >
                        開啟簡章連結 <ExternalLink aria-hidden className="size-4" />
                    </a>
                </div>
            ) : null}

            {item.attachments?.length ? (
                <section className="mt-5 border-t border-ink/10 pt-4">
                    <h3 className="font-sans text-base font-medium text-ink">附件</h3>
                    <ul className="mt-3 grid gap-3">
                        {item.attachments.map((attachment) => {
                            const previewURL =
                                activeAttachment?.attachmentID === attachment.id
                                    ? activeAttachment.url
                                    : undefined;
                            const isPDF = attachment.mime_type === "application/pdf";
                            return (
                                <li
                                    key={attachment.id}
                                    className="rounded-[var(--radius-control)] bg-ink/[0.03] p-4"
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div className="min-w-0">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <p className="font-sans text-sm font-medium break-all text-ink">
                                                    {attachment.file_name}
                                                </p>
                                                <StatusBadge
                                                    tone={
                                                        attachmentPurposeTones[attachment.purpose]
                                                    }
                                                    size="sm"
                                                >
                                                    {attachmentPurposeLabels[attachment.purpose]}
                                                </StatusBadge>
                                            </div>
                                            <p className="mt-1 font-sans text-xs text-copy-muted">
                                                {formatFileSize(attachment.size_bytes)}
                                            </p>
                                        </div>
                                        <div className="flex shrink-0 flex-wrap gap-3">
                                            {isPDF ? (
                                                <Button
                                                    variant="secondary"
                                                    size="sm"
                                                    className="gap-2"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        onLoadAttachment(item, attachment.id)
                                                    }
                                                >
                                                    {busy ? (
                                                        <Loader2
                                                            aria-hidden
                                                            className="size-4 animate-spin"
                                                        />
                                                    ) : (
                                                        <Eye aria-hidden className="size-4" />
                                                    )}
                                                    {previewURL ? "重新載入預覽" : "站內預覽"}
                                                </Button>
                                            ) : null}
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                className="gap-2"
                                                disabled={busy}
                                                onClick={() =>
                                                    onDownloadAttachment(
                                                        item,
                                                        attachment.id,
                                                        attachment.file_name
                                                    )
                                                }
                                            >
                                                <Download aria-hidden className="size-4" />
                                                下載
                                            </Button>
                                        </div>
                                    </div>
                                    {isPDF && previewURL ? (
                                        <div className="mt-3 overflow-hidden rounded-[var(--radius-control)] border border-ink/10 bg-surface">
                                            <iframe
                                                title={`${attachment.file_name} PDF 預覽`}
                                                src={previewURL}
                                                referrerPolicy="no-referrer"
                                                loading="lazy"
                                                className="h-[70vh] min-h-[520px] w-full bg-surface"
                                            />
                                        </div>
                                    ) : null}
                                </li>
                            );
                        })}
                    </ul>
                </section>
            ) : null}
        </AdminPanel>
    );
}

function Detail({ label, value }: { label: string; value: string }) {
    return (
        <div className="min-w-0">
            <dt className="font-sans text-xs font-bold text-copy-muted">{label}</dt>
            <dd className="mt-1 font-sans text-sm break-words text-ink">{value}</dd>
        </div>
    );
}

function formatFileSize(size: number): string {
    if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
