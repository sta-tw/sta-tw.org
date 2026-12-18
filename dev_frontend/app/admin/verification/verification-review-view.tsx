"use client";

import { useEffect, useState } from "react";
import {
    Check,
    ExternalLink,
    Eye,
    FileText,
    Loader2,
    RefreshCw,
    ShieldCheck,
    X
} from "lucide-react";
import Button from "../../components/button";
import Field from "../../components/field";
import { Textarea } from "../../components/input";
import Notice from "../../components/notice";
import { StatusBadge } from "../../components/status";
import { identityTypeLabels } from "../../lib/api/profile";
import {
    getAdminVerificationDocumentContent,
    listAdminVerificationDocuments,
    listPendingAdminVerificationRequests,
    reviewAdminVerificationRequest,
    type VerificationDocument,
    type VerificationDocumentType,
    type VerificationIdentityType,
    type VerificationRequest
} from "../../lib/api/verification";
import { useAdmin } from "../admin-context";
import {
    AdminDialog,
    AdminPageHeader,
    AdminPanel,
    describeError,
    EmptyState,
    ErrorText,
    formatDate,
    LoadingState
} from "../admin-ui";

type Decision = "approve" | "reject";

const identityLabels: Record<VerificationIdentityType, string> = identityTypeLabels;

const documentLabels: Record<VerificationDocumentType, string> = {
    student_id: "學生證",
    admission_letter: "錄取證明",
    alumni_proof: "歷屆特選生證明",
    parent_relationship: "親子關係證明",
    educator_credential: "師長／輔導老師證明",
    other: "其他佐證"
};

/** 應屆 (student) requests name the high school they attend now; every
 * other identity names the university that admitted them. */
function schoolLabel(request: VerificationRequest) {
    return request.identity_type === "student" ? "目前就讀高中職" : "錄取學校";
}

function schoolValue(request: VerificationRequest) {
    if (request.school_name) {
        return request.school_code
            ? `${request.school_name}（${request.school_code}）`
            : request.school_name;
    }
    return request.school_code ? `學校代碼 ${request.school_code}` : "未指定學校";
}

export default function VerificationReviewView() {
    const { mfaCode } = useAdmin();
    const [requests, setRequests] = useState<VerificationRequest[] | null>(null);
    const [selectedID, setSelectedID] = useState<string | null>(null);
    const [documents, setDocuments] = useState<VerificationDocument[] | null>(null);
    const [preview, setPreview] = useState<{ documentID: string; url: string } | null>(null);
    const [previewLoadingID, setPreviewLoadingID] = useState<string | null>(null);
    // Blob URLs hold the document in memory until revoked.
    useEffect(() => {
        const url = preview?.url;
        return () => {
            if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
        };
    }, [preview?.url]);
    const [queueLoading, setQueueLoading] = useState(false);
    const [queueError, setQueueError] = useState<string | null>(null);
    const [documentsError, setDocumentsError] = useState<string | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [refreshKey, setRefreshKey] = useState(0);
    const [decision, setDecision] = useState<Decision | null>(null);
    const [reason, setReason] = useState("");
    const [reviewLoading, setReviewLoading] = useState(false);

    const selected = requests?.find((request) => request.id === selectedID) ?? null;

    useEffect(() => {
        let cancelled = false;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setQueueLoading(true);
        setQueueError(null);
        listPendingAdminVerificationRequests(mfaCode || undefined)
            .then(({ data }) => {
                if (cancelled) return;
                setRequests(data);
                setSelectedID((current) =>
                    current && data.some((request) => request.id === current)
                        ? current
                        : (data[0]?.id ?? null)
                );
            })
            .catch((cause) => {
                if (!cancelled) setQueueError(describeError(cause));
            })
            .finally(() => {
                if (!cancelled) setQueueLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [mfaCode, refreshKey]);

    const selectedRequestID = selected?.id;

    useEffect(() => {
        if (!selectedRequestID) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setDocuments([]);
            setPreview(null);
            setDocumentsError(null);
            return;
        }
        let cancelled = false;
        setDocuments(null);
        setPreview(null);
        setDocumentsError(null);
        listAdminVerificationDocuments(selectedRequestID, mfaCode || undefined)
            .then(({ data }) => {
                if (!cancelled) setDocuments(data);
            })
            .catch((cause) => {
                if (!cancelled) setDocumentsError(describeError(cause));
            });
        return () => {
            cancelled = true;
        };
    }, [mfaCode, selectedRequestID]);

    async function loadPreview(requestID: string, document: VerificationDocument) {
        setPreviewLoadingID(document.id);
        setDocumentsError(null);
        try {
            const blob = await getAdminVerificationDocumentContent(
                requestID,
                document.id,
                mfaCode || undefined
            );
            setPreview({ documentID: document.id, url: URL.createObjectURL(blob) });
        } catch (cause) {
            setDocumentsError(describeError(cause));
        } finally {
            setPreviewLoadingID(null);
        }
    }

    async function submitReview() {
        if (!selected || !decision || reviewLoading) return;
        if (decision === "reject" && !reason.trim()) return;
        setReviewLoading(true);
        setActionError(null);
        try {
            await reviewAdminVerificationRequest(
                selected.id,
                {
                    approved: decision === "approve",
                    reason: decision === "reject" ? reason.trim() : ""
                },
                mfaCode || undefined
            );
            setNotice(
                decision === "approve"
                    ? `學校身份驗證已設為「已驗證」；身份類別「${identityLabels[selected.identity_type]}」已更新。`
                    : "已退回申請；本次申請不會授予身份。"
            );
            setDecision(null);
            setReason("");
            setRefreshKey((value) => value + 1);
        } catch (cause) {
            setActionError(describeError(cause));
        } finally {
            setReviewLoading(false);
        }
    }

    const canApprove = Boolean(selected && selected.document_count > 0 && documents?.length);

    return (
        <AdminPageHeader
            group="帳號審核"
            title="身份驗證"
            description="帳號是否顯示「已驗證」，依學校身份驗證結果判定；通過後才會顯示對應身份。"
            actions={
                <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="gap-2"
                    onClick={() => setRefreshKey((value) => value + 1)}
                    disabled={queueLoading}
                >
                    {queueLoading ? (
                        <Loader2 aria-hidden className="size-4 animate-spin" />
                    ) : (
                        <RefreshCw aria-hidden className="size-4" />
                    )}
                    重新整理
                </Button>
            }
        >
            <Notice tone="warning" icon={<ShieldCheck />}>
                新帳號與尚未完成學校身份驗證的帳號顯示「未驗證」。待審期間不會授予申請身份；學校信箱驗證成功或管理員核准佐證後，才會更新為「已驗證」及對應身份。
            </Notice>

            {notice ? (
                <Notice tone="success" role="status">
                    {notice}
                </Notice>
            ) : null}
            {actionError ? <ErrorText>{actionError}</ErrorText> : null}

            <div className="grid items-start gap-6 lg:grid-cols-[minmax(17rem,0.85fr)_minmax(0,1.5fr)]">
                <AdminPanel className="overflow-hidden p-0">
                    <div className="flex items-center justify-between gap-3 border-b border-ink/10 px-4 py-4 sm:px-5">
                        <div className="min-w-0">
                            <h2 className="font-sans text-xl font-medium text-ink">待審申請</h2>
                            <p className="mt-1 font-sans text-sm text-copy-muted">
                                {requests?.length ?? 0} 件文件申請
                            </p>
                        </div>
                        <StatusBadge size="sm" tone={requests?.length ? "pending" : "neutral"}>
                            {requests?.length ? "待處理" : "目前無待審"}
                        </StatusBadge>
                    </div>
                    {queueError ? (
                        <div className="p-5">
                            <ErrorText>{queueError}</ErrorText>
                        </div>
                    ) : queueLoading && requests === null ? (
                        <LoadingState label="載入待審申請…" />
                    ) : !requests?.length ? (
                        <div className="p-4 sm:p-5">
                            <EmptyState label="目前沒有待審的文件驗證申請。" />
                        </div>
                    ) : (
                        <ul className="divide-y divide-ink/10">
                            {requests.map((request) => (
                                <li key={request.id}>
                                    <button
                                        type="button"
                                        aria-pressed={selectedID === request.id}
                                        onClick={() => {
                                            setSelectedID(request.id);
                                            setActionError(null);
                                        }}
                                        className={
                                            selectedID === request.id
                                                ? "w-full border-l-4 border-accent-green-strong bg-accent-green/50 px-4 py-4 text-left sm:px-5"
                                                : "w-full border-l-4 border-transparent px-4 py-4 text-left transition hover:bg-ink/[0.025] sm:px-5"
                                        }
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <span className="font-sans text-base font-medium text-ink">
                                                {identityLabels[request.identity_type]}
                                            </span>
                                            <StatusBadge size="sm" tone="pending">
                                                待審核
                                            </StatusBadge>
                                        </div>
                                        <p className="mt-2 font-sans text-sm text-ink">
                                            {request.applicant_username || "申請人"}
                                        </p>
                                        <p className="mt-1 line-clamp-2 font-sans text-xs leading-5 text-copy-muted">
                                            {schoolLabel(request)}：{schoolValue(request)}
                                            {request.program_name
                                                ? `・${request.program_name}`
                                                : ""}
                                        </p>
                                        <p className="mt-2 font-sans text-xs text-copy-muted">
                                            {request.academic_year} 學年度・
                                            {formatDate(request.created_at)}・
                                            {request.document_count} 份佐證
                                        </p>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </AdminPanel>

                {selected ? (
                    <AdminPanel className="sm:p-7">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-ink/10 pb-4">
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-3">
                                    <h2 className="font-sans text-xl font-medium text-ink sm:text-2xl">
                                        {identityLabels[selected.identity_type]}申請
                                    </h2>
                                    <StatusBadge tone="pending">申請待審核</StatusBadge>
                                </div>
                                <p className="mt-1 font-sans text-sm text-copy-muted">
                                    申請人：{selected.applicant_username || "未提供名稱"}・
                                    {formatDate(selected.created_at)}
                                </p>
                            </div>
                            <StatusBadge className="gap-1.5">
                                <FileText aria-hidden className="size-4" />
                                {selected.document_count} 份佐證
                            </StatusBadge>
                        </div>

                        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
                            <Detail
                                label="申請身份"
                                value={identityLabels[selected.identity_type]}
                            />
                            <Detail
                                label="佐證類型"
                                value={documentLabels[selected.document_type]}
                            />
                            <Detail label={schoolLabel(selected)} value={schoolValue(selected)} />
                            {selected.identity_type !== "student" ||
                            selected.program_name ||
                            selected.program_code ? (
                                <Detail
                                    label="校系"
                                    value={
                                        selected.program_name
                                            ? `${selected.program_name}${selected.program_code ? `（${selected.program_code}）` : ""}`
                                            : selected.program_code || "未指定"
                                    }
                                />
                            ) : null}
                            <Detail label="學年度" value={`${selected.academic_year} 學年度`} />
                            <Detail label="申請時間" value={formatDate(selected.created_at)} />
                            {selected.academic_fields.length ? (
                                <Detail
                                    label="申請領域"
                                    value={selected.academic_fields.join("、")}
                                />
                            ) : null}
                        </dl>

                        <section className="mt-6 border-t border-ink/10 pt-5">
                            <h3 className="font-sans text-base font-medium text-ink">申請佐證</h3>
                            {documentsError ? (
                                <div className="mt-3">
                                    <ErrorText>{documentsError}</ErrorText>
                                </div>
                            ) : documents === null ? (
                                <LoadingState label="載入佐證清單…" />
                            ) : documents.length === 0 ? (
                                <Notice tone="warning" className="mt-3">
                                    目前沒有可檢視的佐證檔案，請確認資料後再處理申請。
                                </Notice>
                            ) : (
                                <ul className="mt-3 flex flex-col gap-3">
                                    {documents.map((document) => {
                                        const isActivePreview = preview?.documentID === document.id;
                                        return (
                                            <li
                                                key={document.id}
                                                className="rounded-[var(--radius-control)] bg-ink/[0.03] p-4"
                                            >
                                                <div className="flex flex-wrap items-center justify-between gap-3">
                                                    <div className="min-w-0">
                                                        <p className="font-sans text-sm font-medium break-all text-ink">
                                                            {document.original_file_name}
                                                        </p>
                                                        <p className="mt-1 font-sans text-xs text-copy-muted">
                                                            {document.mime_type}・
                                                            {formatFileSize(
                                                                document.file_size_bytes
                                                            )}
                                                            ・送件於{" "}
                                                            {formatDate(document.created_at)}
                                                        </p>
                                                    </div>
                                                    <div className="flex shrink-0 flex-wrap gap-3">
                                                        <Button
                                                            type="button"
                                                            variant="secondary"
                                                            size="sm"
                                                            className="gap-2"
                                                            disabled={previewLoadingID !== null}
                                                            onClick={() =>
                                                                void loadPreview(
                                                                    selected.id,
                                                                    document
                                                                )
                                                            }
                                                        >
                                                            {previewLoadingID === document.id ? (
                                                                <Loader2
                                                                    aria-hidden
                                                                    className="size-4 animate-spin"
                                                                />
                                                            ) : (
                                                                <Eye
                                                                    aria-hidden
                                                                    className="size-4"
                                                                />
                                                            )}
                                                            {isActivePreview
                                                                ? "重新載入預覽"
                                                                : "檢視佐證"}
                                                        </Button>
                                                        {isActivePreview ? (
                                                            <a
                                                                href={preview.url}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                referrerPolicy="no-referrer"
                                                                className="inline-flex h-10 items-center gap-2 rounded-[var(--radius-small)] px-3 font-sans text-sm font-medium text-ink underline underline-offset-4"
                                                            >
                                                                <ExternalLink
                                                                    aria-hidden
                                                                    className="size-4"
                                                                />
                                                                另開檢視
                                                            </a>
                                                        ) : null}
                                                    </div>
                                                </div>
                                                {isActivePreview ? (
                                                    <div className="mt-3 overflow-hidden rounded-[var(--radius-small)] border border-ink/10 bg-surface">
                                                        <iframe
                                                            title={`${document.original_file_name} 佐證預覽`}
                                                            src={preview.url}
                                                            referrerPolicy="no-referrer"
                                                            loading="lazy"
                                                            className="h-[65vh] min-h-90 w-full bg-surface"
                                                        />
                                                    </div>
                                                ) : null}
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                        </section>

                        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-ink/10 pt-5">
                            <p className="max-w-xl font-sans text-sm leading-relaxed text-copy-muted">
                                通過後會立即授予「{identityLabels[selected.identity_type]}
                                」身份；退回不會授予本次申請身份。
                            </p>
                            <div className="flex flex-wrap gap-3">
                                <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    className="gap-2"
                                    disabled={reviewLoading || selected.status !== "pending"}
                                    onClick={() => {
                                        setDecision("reject");
                                        setReason("");
                                        setActionError(null);
                                    }}
                                >
                                    <X aria-hidden className="size-4" />
                                    退回
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    className="gap-2"
                                    disabled={
                                        reviewLoading ||
                                        selected.status !== "pending" ||
                                        !canApprove
                                    }
                                    onClick={() => {
                                        setDecision("approve");
                                        setActionError(null);
                                    }}
                                >
                                    <Check aria-hidden className="size-4" />
                                    通過並授予身份
                                </Button>
                            </div>
                        </div>
                        {!canApprove && documents !== null && !documentsError ? (
                            <p className="mt-2 font-sans text-sm text-copy-muted sm:text-right">
                                尚無可用佐證，需補齊後才能核准。
                            </p>
                        ) : null}
                    </AdminPanel>
                ) : (
                    <EmptyState label="從列表選取一筆待審申請以檢視資料。" />
                )}
            </div>

            <AdminDialog
                open={decision !== null}
                onOpenChange={(open) => {
                    if (!open && !reviewLoading) setDecision(null);
                }}
                title={decision === "approve" ? "確認通過身份驗證" : "退回身份驗證申請"}
                description={
                    decision === "approve"
                        ? `通過後將授予「${selected ? identityLabels[selected.identity_type] : "申請身份"}」身份，並從待審清單移除。`
                        : "請填寫退回原因；退回不會授予本次申請身份。"
                }
            >
                {decision === "reject" ? (
                    <Field label="退回原因" required hint="說明需補充或修正的資料。">
                        <Textarea
                            className="min-h-24 text-sm"
                            rows={4}
                            maxLength={2000}
                            value={reason}
                            onChange={(event) => setReason(event.target.value)}
                        />
                    </Field>
                ) : null}
                {actionError ? <ErrorText>{actionError}</ErrorText> : null}
                <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-end">
                    <Button
                        type="button"
                        variant="secondary"
                        size="base"
                        disabled={reviewLoading}
                        onClick={() => setDecision(null)}
                    >
                        取消
                    </Button>
                    <Button
                        type="button"
                        variant={decision === "reject" ? "danger" : undefined}
                        size="base"
                        className="gap-2"
                        disabled={reviewLoading || (decision === "reject" && !reason.trim())}
                        onClick={() => void submitReview()}
                    >
                        {reviewLoading ? (
                            <Loader2 aria-hidden className="size-4 animate-spin" />
                        ) : null}
                        {reviewLoading
                            ? "處理中…"
                            : decision === "approve"
                              ? "確認通過"
                              : "確認退回"}
                    </Button>
                </div>
            </AdminDialog>
        </AdminPageHeader>
    );
}

function Detail({ label, value }: { label: string; value: string }) {
    return (
        <div className="min-w-0">
            <dt className="font-sans text-xs text-copy-muted">{label}</dt>
            <dd className="mt-1 font-sans text-sm leading-6 break-words text-ink">{value}</dd>
        </div>
    );
}

function formatFileSize(bytes: number) {
    if (!Number.isFinite(bytes) || bytes < 0) return "大小未知";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
