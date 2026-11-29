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
import { identityTypeLabels } from "../../lib/api/profile";
import {
    getAdminVerificationDocumentPreview,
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
    AdminPanel,
    Badge,
    describeError,
    EmptyState,
    ErrorText,
    formatDate,
    LoadingState,
    textareaClass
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
            const result = await getAdminVerificationDocumentPreview(
                requestID,
                document.id,
                mfaCode || undefined
            );
            setPreview({ documentID: document.id, url: result.url });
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
        <div className="flex flex-col gap-6">
            <header className="flex flex-wrap items-end justify-between gap-3 border-b border-ink/10 pb-5">
                <div>
                    <p className="font-sans text-sm text-copy-muted">管理後台／帳號審核</p>
                    <h1 className="mt-2 font-serif text-hero-subtitle text-ink">身份驗證</h1>
                    <p className="mt-2 max-w-3xl font-sans text-sm leading-6 text-copy-muted">
                        帳號是否顯示「已驗證」，依學校身份驗證結果判定；通過後才會顯示對應身份。
                    </p>
                </div>
                <Button
                    type="button"
                    variant="secondary"
                    className="h-10 gap-2 px-4 text-sm"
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
            </header>

            <AdminPanel className="flex items-start gap-3 border border-amber-200 bg-amber-50/70 p-4">
                <ShieldCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-amber-800" />
                <p className="font-sans text-sm leading-6 text-amber-900">
                    新帳號與尚未完成學校身份驗證的帳號顯示「未驗證」。待審期間不會授予申請身份；學校信箱驗證成功或管理員核准佐證後，才會更新為「已驗證」及對應身份。
                </p>
            </AdminPanel>

            {notice ? (
                <p
                    role="status"
                    className="rounded-[var(--radius-small)] bg-accent-green-strong/40 px-4 py-3 font-sans text-sm text-ink"
                >
                    {notice}
                </p>
            ) : null}
            {actionError ? <ErrorText>{actionError}</ErrorText> : null}

            <div className="grid items-start gap-5 lg:grid-cols-[minmax(17rem,0.85fr)_minmax(0,1.5fr)]">
                <AdminPanel className="overflow-hidden p-0">
                    <div className="flex items-center justify-between border-b border-ink/10 px-4 py-4 sm:px-5">
                        <div>
                            <h2 className="font-serif text-xl text-ink">待審申請</h2>
                            <p className="mt-1 font-sans text-xs text-copy-muted">
                                {requests?.length ?? 0} 件文件申請
                            </p>
                        </div>
                        <Badge tone={requests?.length ? "warning" : "neutral"}>
                            {requests?.length ? "待處理" : "目前無待審"}
                        </Badge>
                    </div>
                    {queueError ? (
                        <div className="p-5">
                            <ErrorText>{queueError}</ErrorText>
                        </div>
                    ) : queueLoading && requests === null ? (
                        <LoadingState label="載入待審申請…" />
                    ) : !requests?.length ? (
                        <EmptyState label="目前沒有待審的文件驗證申請。" />
                    ) : (
                        <ul className="divide-y divide-ink/5">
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
                                                ? "w-full border-l-4 border-accent-yellow bg-accent-yellow/15 px-4 py-4 text-left sm:px-5"
                                                : "w-full border-l-4 border-transparent px-4 py-4 text-left transition hover:bg-ink/[0.025] sm:px-5"
                                        }
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <span className="font-sans text-sm font-bold text-ink">
                                                {identityLabels[request.identity_type]}
                                            </span>
                                            <Badge tone="warning">待審核</Badge>
                                        </div>
                                        <p className="mt-2 font-sans text-sm text-ink/80">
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
                    <AdminPanel className="p-4 sm:p-6">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-ink/10 pb-4">
                            <div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <h2 className="font-serif text-xl text-ink">
                                        {identityLabels[selected.identity_type]}申請
                                    </h2>
                                    <Badge tone="warning">申請待審核</Badge>
                                </div>
                                <p className="mt-1 font-sans text-sm text-copy-muted">
                                    申請人：{selected.applicant_username || "未提供名稱"}・
                                    {formatDate(selected.created_at)}
                                </p>
                            </div>
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-ink/5 px-3 py-1.5 font-sans text-xs text-copy-muted">
                                <FileText aria-hidden className="size-4" />
                                {selected.document_count} 份佐證
                            </span>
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
                            <h3 className="font-sans text-sm font-bold text-ink">申請佐證</h3>
                            {documentsError ? (
                                <div className="mt-3">
                                    <ErrorText>{documentsError}</ErrorText>
                                </div>
                            ) : documents === null ? (
                                <LoadingState label="載入佐證清單…" />
                            ) : documents.length === 0 ? (
                                <p className="mt-3 rounded-[var(--radius-small)] bg-amber-50 px-3 py-3 font-sans text-sm text-amber-900">
                                    目前沒有可檢視的佐證檔案，請確認資料後再處理申請。
                                </p>
                            ) : (
                                <ul className="mt-3 flex flex-col gap-3">
                                    {documents.map((document) => {
                                        const isActivePreview = preview?.documentID === document.id;
                                        return (
                                            <li
                                                key={document.id}
                                                className="rounded-[var(--radius-small)] border border-ink/10 bg-white/60 p-3"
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
                                                    <div className="flex shrink-0 flex-wrap gap-2">
                                                        <Button
                                                            type="button"
                                                            variant="secondary"
                                                            className="h-9 gap-2 px-3 text-sm"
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
                                                                className="inline-flex h-9 items-center gap-2 rounded-[var(--radius-small)] px-3 font-sans text-sm font-medium text-ink underline underline-offset-4"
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
                                                    <div className="mt-3 overflow-hidden rounded-[var(--radius-small)] border border-ink/10 bg-ink/[0.035]">
                                                        <iframe
                                                            title={`${document.original_file_name} 佐證預覽`}
                                                            src={preview.url}
                                                            referrerPolicy="no-referrer"
                                                            loading="lazy"
                                                            className="h-[65vh] min-h-[360px] w-full bg-white"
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
                            <p className="max-w-xl font-sans text-xs leading-5 text-copy-muted">
                                通過後會立即授予「{identityLabels[selected.identity_type]}
                                」身份；退回不會授予本次申請身份。
                            </p>
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    type="button"
                                    variant="secondary"
                                    className="h-10 gap-2 px-4 text-sm"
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
                                    className="h-10 gap-2 px-4 text-sm"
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
                            <p className="mt-2 text-right font-sans text-xs text-amber-800">
                                尚無可用佐證，需補齊後才能核准。
                            </p>
                        ) : null}
                    </AdminPanel>
                ) : (
                    <AdminPanel className="flex min-h-64 items-center justify-center">
                        <EmptyState label="從左側選取一筆待審申請以檢視資料。" />
                    </AdminPanel>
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
                    <label className="flex flex-col gap-1">
                        <span className="font-sans text-xs text-copy-muted">退回原因（必填）</span>
                        <textarea
                            className={textareaClass}
                            rows={4}
                            maxLength={2000}
                            value={reason}
                            onChange={(event) => setReason(event.target.value)}
                            placeholder="說明需補充或修正的資料"
                        />
                    </label>
                ) : null}
                {actionError ? <ErrorText>{actionError}</ErrorText> : null}
                <div className="flex justify-end gap-2 pt-2">
                    <Button
                        type="button"
                        variant="secondary"
                        className="h-10 px-4 text-sm"
                        disabled={reviewLoading}
                        onClick={() => setDecision(null)}
                    >
                        取消
                    </Button>
                    <Button
                        type="button"
                        variant={decision === "reject" ? "danger" : undefined}
                        className="h-10 gap-2 px-4 text-sm"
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
        </div>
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

function formatFileSize(bytes: number) {
    if (!Number.isFinite(bytes) || bytes < 0) return "大小未知";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
