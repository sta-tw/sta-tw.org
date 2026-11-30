"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Pencil, Trash2 } from "lucide-react";
import { Popover } from "radix-ui";
import { twMerge } from "tailwind-merge";
import Button from "../../components/button";
import Checkbox from "../../components/checkbox";
import Field, { useFieldControl } from "../../components/field";
import {
    compactControlClass,
    Input,
    singleLineControlClass,
    Textarea
} from "../../components/input";
import { StatusText } from "../../components/status";
import { getMailReplyTemplate, setMailReplyTemplate } from "../../lib/api/admin";
import {
    createMailRoute,
    deleteMailRoute,
    getInquiryDetail,
    listDiscordRoles,
    listMailRouteInquiries,
    listMailRoutes,
    updateMailRoute,
    type DiscordRole,
    type InquiryDetail,
    type InquiryMessage,
    type MailRoute,
    type MailRouteInquiry
} from "../../lib/api/mail-routes";
import { useAdmin } from "../admin-context";
import {
    AdminPageHeader,
    AdminPanel,
    ConfirmDialog,
    describeError,
    EmptyState,
    ErrorText,
    formatDate,
    LoadingState,
    panelClassName
} from "../admin-ui";

function RoleMultiSelect({
    roles,
    rolesError,
    selected,
    onToggle,
    label,
    placeholder
}: {
    roles: DiscordRole[];
    rolesError: string | null;
    selected: string[];
    onToggle: (roleID: string) => void;
    label: string;
    placeholder: string;
}) {
    if (rolesError) {
        return (
            <Field label={label}>
                <p className="font-sans text-sm text-copy-muted">
                    目前無法取得身分組清單：{rolesError}
                </p>
            </Field>
        );
    }
    return (
        <Field label={label}>
            <RoleTrigger
                roles={roles}
                selected={selected}
                onToggle={onToggle}
                placeholder={placeholder}
            />
        </Field>
    );
}

function RoleTrigger({
    roles,
    selected,
    onToggle,
    placeholder
}: {
    roles: DiscordRole[];
    selected: string[];
    onToggle: (roleID: string) => void;
    placeholder: string;
}) {
    const control = useFieldControl<{ id?: string; "aria-describedby"?: string }>({});
    const selectedNames = roles
        .filter((role) => selected.includes(role.id))
        .map((role) => role.name);
    return (
        <Popover.Root>
            <Popover.Trigger asChild>
                <button
                    type="button"
                    id={control.id}
                    aria-describedby={control["aria-describedby"]}
                    disabled={roles.length === 0}
                    className={twMerge(
                        singleLineControlClass,
                        compactControlClass,
                        "flex cursor-pointer items-center justify-between gap-2 text-left"
                    )}
                >
                    <span
                        className={twMerge(
                            "truncate",
                            selectedNames.length === 0 ? "text-ink/45" : "text-ink"
                        )}
                    >
                        {roles.length === 0
                            ? "沒有可選的身分組"
                            : selectedNames.length === 0
                              ? placeholder
                              : selectedNames.join("、")}
                    </span>
                    <ChevronDown className="size-4 shrink-0 text-copy-muted" aria-hidden />
                </button>
            </Popover.Trigger>
            <Popover.Portal>
                <Popover.Content
                    align="start"
                    sideOffset={4}
                    className="z-50 flex max-h-64 w-64 max-w-[calc(100vw-2.5rem)] flex-col gap-1 overflow-y-auto rounded-[var(--radius-control)] border border-ink/15 bg-surface p-2 shadow-[var(--shadow-card)]"
                >
                    {roles.map((role) => (
                        <Checkbox
                            key={role.id}
                            label={role.name}
                            checked={selected.includes(role.id)}
                            onCheckedChange={() => onToggle(role.id)}
                            className="rounded-[var(--radius-small)] px-2 py-1.5 hover:bg-ink/5"
                        />
                    ))}
                </Popover.Content>
            </Popover.Portal>
        </Popover.Root>
    );
}

function InquiryRow({ inquiry, mfaCode }: { inquiry: MailRouteInquiry; mfaCode: string }) {
    const [open, setOpen] = useState(false);
    const [detail, setDetail] = useState<InquiryDetail | null>(null);
    const [loading, setLoading] = useState(false);
    const [detailError, setDetailError] = useState<string | null>(null);

    async function toggle() {
        if (open) {
            setOpen(false);
            return;
        }
        setOpen(true);
        if (detail) return;
        setLoading(true);
        setDetailError(null);
        try {
            const response = await getInquiryDetail(inquiry.id, mfaCode || undefined);
            setDetail(response.data);
        } catch (cause) {
            setDetailError(describeError(cause));
        } finally {
            setLoading(false);
        }
    }

    return (
        <li className="rounded-[var(--radius-control)] border border-ink/10 p-3 font-sans text-sm">
            <button
                type="button"
                onClick={toggle}
                aria-expanded={open}
                className="w-full cursor-pointer text-left"
            >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="min-w-0 font-medium break-all text-ink">
                        {inquiry.sender_email}
                    </span>
                    <span className="flex items-center gap-1 text-xs text-copy-muted">
                        {formatDate(inquiry.created_at)}・共 {inquiry.message_count} 則往來
                        {open ? (
                            <ChevronUp className="size-4" aria-hidden />
                        ) : (
                            <ChevronDown className="size-4" aria-hidden />
                        )}
                    </span>
                </div>
                {!open && (
                    <p className="mt-1 line-clamp-2 whitespace-pre-line text-copy-muted">
                        {inquiry.note}
                    </p>
                )}
            </button>
            {inquiry.discord_thread_id && (
                <p className="mt-1 text-xs text-copy-muted">
                    Discord 討論串 ID：{inquiry.discord_thread_id}
                </p>
            )}
            {open && (
                <div className="mt-3 flex flex-col gap-2 border-t border-ink/10 pt-3">
                    {loading ? (
                        <LoadingState />
                    ) : detailError ? (
                        <ErrorText>{detailError}</ErrorText>
                    ) : (
                        (detail?.messages ?? []).map((message, index) => (
                            <MessageCard key={index} message={message} />
                        ))
                    )}
                </div>
            )}
        </li>
    );
}

// A Gmail-style "show original" panel: the header/body render as normal,
// and every raw-header field (Message-ID, threading headers, source IP,
// auth verdict, self-reported mailer, Discord actor id) sits behind a
// collapsed toggle instead of always taking up space — most messages are
// read for the body, not audited, and the fields that matter for an
// investigation are exactly the ones nobody wants cluttering every row.
function MessageCard({ message }: { message: InquiryMessage }) {
    const [showOriginal, setShowOriginal] = useState(false);
    const hasHeaders = Boolean(
        message.to_address ||
        message.sender_ip ||
        message.auth_results ||
        message.source_message_id ||
        message.in_reply_to ||
        message.references ||
        message.mailer ||
        message.actor_discord_id
    );
    return (
        <div
            className={
                message.direction === "inbound"
                    ? "min-w-0 rounded-[var(--radius-small)] bg-ink/5 p-3"
                    : "min-w-0 rounded-[var(--radius-small)] bg-accent-green/20 p-3"
            }
        >
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-copy-muted">
                <span className="font-medium text-ink">
                    {message.direction === "inbound" ? "來信" : "回覆"}
                    {message.actor ? `（${message.actor}）` : ""}
                </span>
                <span>{formatDate(message.created_at)}</span>
            </div>
            {message.subject && (
                <p className="mt-1 text-xs break-words text-copy-muted">主旨：{message.subject}</p>
            )}
            <p className="mt-1 break-words whitespace-pre-line text-ink">{message.body}</p>
            {hasHeaders && (
                <div className="mt-2 border-t border-ink/10 pt-2">
                    <button
                        type="button"
                        onClick={() => setShowOriginal((v) => !v)}
                        className="cursor-pointer font-sans text-xs text-copy-muted underline underline-offset-2 hover:text-ink"
                    >
                        {showOriginal ? "隱藏原始資訊" : "顯示原始資訊"}
                    </button>
                    {showOriginal && (
                        <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-xs text-copy-muted">
                            {message.to_address && (
                                <>
                                    <dt className="text-ink/45">收件者</dt>
                                    <dd className="break-all">{message.to_address}</dd>
                                </>
                            )}
                            {message.sender_ip && (
                                <>
                                    <dt className="text-ink/45">來源 IP</dt>
                                    <dd className="break-all">{message.sender_ip}</dd>
                                </>
                            )}
                            {message.auth_results && (
                                <>
                                    <dt className="text-ink/45">驗證結果</dt>
                                    <dd className="break-all">{message.auth_results}</dd>
                                </>
                            )}
                            {message.mailer && (
                                <>
                                    <dt className="text-ink/45">寄件軟體</dt>
                                    <dd className="break-all">{message.mailer}</dd>
                                </>
                            )}
                            {message.source_message_id && (
                                <>
                                    <dt className="text-ink/45">Message-ID</dt>
                                    <dd className="break-all">{message.source_message_id}</dd>
                                </>
                            )}
                            {message.in_reply_to && (
                                <>
                                    <dt className="text-ink/45">In-Reply-To</dt>
                                    <dd className="break-all">{message.in_reply_to}</dd>
                                </>
                            )}
                            {message.references && (
                                <>
                                    <dt className="text-ink/45">References</dt>
                                    <dd className="break-all">{message.references}</dd>
                                </>
                            )}
                            {message.actor_discord_id && (
                                <>
                                    <dt className="text-ink/45">Discord 帳號 ID</dt>
                                    <dd className="break-all">{message.actor_discord_id}</dd>
                                </>
                            )}
                        </dl>
                    )}
                </div>
            )}
        </div>
    );
}

export default function MailRoutesView() {
    const { mfaCode } = useAdmin();
    const [routes, setRoutes] = useState<MailRoute[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    const [roles, setRoles] = useState<DiscordRole[]>([]);
    const [rolesError, setRolesError] = useState<string | null>(null);

    const [localPart, setLocalPart] = useState("");
    const [label, setLabel] = useState("");
    const [selectedRoleIDs, setSelectedRoleIDs] = useState<string[]>([]);
    const [routeTemplate, setRouteTemplate] = useState("");
    const [creating, setCreating] = useState(false);
    const [createError, setCreateError] = useState<string | null>(null);

    const [expanded, setExpanded] = useState<string | null>(null);
    const [inquiries, setInquiries] = useState<Record<string, MailRouteInquiry[]>>({});
    const [inquiriesError, setInquiriesError] = useState<Record<string, string>>({});
    const [inquiriesLoading, setInquiriesLoading] = useState<string | null>(null);

    const [editingID, setEditingID] = useState<string | null>(null);
    const [editLabel, setEditLabel] = useState("");
    const [editRoleIDs, setEditRoleIDs] = useState<string[]>([]);
    const [editTemplate, setEditTemplate] = useState("");
    const [editSaving, setEditSaving] = useState(false);
    const [editError, setEditError] = useState<string | null>(null);

    const [replyTemplate, setReplyTemplateState] = useState("");
    const [templateSaving, setTemplateSaving] = useState(false);
    const [templateError, setTemplateError] = useState<string | null>(null);
    const [templateSaved, setTemplateSaved] = useState(false);

    const [deleteTarget, setDeleteTarget] = useState<MailRoute | null>(null);
    const [deleting, setDeleting] = useState(false);

    async function load() {
        setLoading(true);
        setError(null);
        try {
            const response = await listMailRoutes(mfaCode || undefined);
            setRoutes(response.data);
        } catch (cause) {
            setError(describeError(cause));
        } finally {
            setLoading(false);
        }
    }

    async function loadRoles() {
        setRolesError(null);
        try {
            const response = await listDiscordRoles(mfaCode || undefined);
            setRoles(response.data);
        } catch (cause) {
            // Discord isn't configured yet, or the guild id is missing — the
            // role picker just stays empty; route creation still works
            // without picking any roles (channel permissions stay untouched).
            setRolesError(describeError(cause));
        }
    }

    useEffect(() => {
        load();
        loadRoles();
        getMailReplyTemplate(mfaCode || undefined)
            .then((response) => setReplyTemplateState(response.value))
            .catch(() => {
                // Leave the textarea empty — saving with an empty template
                // will just fail the [內容]/[簽名] validation, no worse than
                // not being able to load it in the first place.
            });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mfaCode]);

    async function handleSaveTemplate() {
        setTemplateSaving(true);
        setTemplateError(null);
        setTemplateSaved(false);
        try {
            const response = await setMailReplyTemplate(replyTemplate, mfaCode || undefined);
            setReplyTemplateState(response.value);
            setTemplateSaved(true);
        } catch (cause) {
            setTemplateError(describeError(cause));
        } finally {
            setTemplateSaving(false);
        }
    }

    function toggleRole(roleID: string) {
        setSelectedRoleIDs((prev) =>
            prev.includes(roleID) ? prev.filter((id) => id !== roleID) : [...prev, roleID]
        );
    }

    function toggleEditRole(roleID: string) {
        setEditRoleIDs((prev) =>
            prev.includes(roleID) ? prev.filter((id) => id !== roleID) : [...prev, roleID]
        );
    }

    async function handleCreate(event: React.FormEvent) {
        event.preventDefault();
        setCreating(true);
        setCreateError(null);
        try {
            await createMailRoute(
                {
                    local_part: localPart.trim(),
                    label: label.trim(),
                    visible_role_ids: selectedRoleIDs,
                    reply_template: routeTemplate.trim() || null
                },
                mfaCode || undefined
            );
            setLocalPart("");
            setLabel("");
            setSelectedRoleIDs([]);
            setRouteTemplate("");
            await load();
        } catch (cause) {
            setCreateError(describeError(cause));
        } finally {
            setCreating(false);
        }
    }

    async function confirmDelete() {
        if (!deleteTarget) return;
        setDeleting(true);
        try {
            await deleteMailRoute(deleteTarget.id, mfaCode || undefined);
            setDeleteTarget(null);
            await load();
        } catch (cause) {
            setError(describeError(cause));
        } finally {
            setDeleting(false);
        }
    }

    function startEdit(route: MailRoute) {
        setEditingID(route.id);
        setEditLabel(route.label);
        setEditRoleIDs(route.visible_role_ids);
        setEditTemplate(route.reply_template ?? "");
        setEditError(null);
    }

    async function handleSaveEdit(route: MailRoute) {
        setEditSaving(true);
        setEditError(null);
        try {
            await updateMailRoute(
                route.id,
                {
                    label: editLabel.trim(),
                    visible_role_ids: editRoleIDs,
                    reply_template: editTemplate.trim() || null
                },
                mfaCode || undefined
            );
            setEditingID(null);
            await load();
        } catch (cause) {
            setEditError(describeError(cause));
        } finally {
            setEditSaving(false);
        }
    }

    async function toggleExpand(route: MailRoute) {
        if (expanded === route.id) {
            setExpanded(null);
            return;
        }
        setExpanded(route.id);
        if (inquiries[route.id]) return;
        setInquiriesLoading(route.id);
        try {
            const response = await listMailRouteInquiries(route.id, mfaCode || undefined);
            setInquiries((prev) => ({ ...prev, [route.id]: response.data }));
        } catch (cause) {
            setInquiriesError((prev) => ({ ...prev, [route.id]: describeError(cause) }));
        } finally {
            setInquiriesLoading(null);
        }
    }

    return (
        <AdminPageHeader
            group="系統設定"
            title="郵件分類管理"
            description="每個分類是 mail.sta-tw.org 底下的一個收件地址（例如 brochure@mail.sta-tw.org）。新增分類時會自動在 Discord 建立一個對應的論壇頻道，寄到這個地址的信會建立成裡面的貼文。新增後幾秒內即可生效，不需要重啟任何服務。"
        >
            <AdminPanel className="flex flex-col gap-5 sm:p-7">
                <div>
                    <h2 className="font-sans text-xl font-medium text-ink sm:text-2xl">
                        預設回信範本
                    </h2>
                    <p className="mt-2 font-sans text-sm leading-relaxed text-copy-muted">
                        在 Discord 討論串用 /re
                        回覆時，實際寄出的信件內容會套用這個範本——除非該分類自己設定了專屬範本（見下方「新增分類」與各分類的編輯畫面），那會優先套用分類自己的版本。
                        <code className="mx-1 rounded-[var(--radius-small)] bg-ink/5 px-1.5 py-0.5 font-mono text-ink">
                            [內容]
                        </code>
                        會換成 /re 打的訊息，
                        <code className="mx-1 rounded-[var(--radius-small)] bg-ink/5 px-1.5 py-0.5 font-mono text-ink">
                            [簽名]
                        </code>
                        會換成 /re 的簽名欄位，這兩個必須保留在範本裡。另外還可以選用：
                        <code className="mx-1 rounded-[var(--radius-small)] bg-ink/5 px-1.5 py-0.5 font-mono text-ink">
                            [主旨]
                        </code>
                        原始信件主旨、
                        <code className="mx-1 rounded-[var(--radius-small)] bg-ink/5 px-1.5 py-0.5 font-mono text-ink">
                            [客服人員]
                        </code>
                        回覆的 Discord 顯示名稱、
                        <code className="mx-1 rounded-[var(--radius-small)] bg-ink/5 px-1.5 py-0.5 font-mono text-ink">
                            [收件人]
                        </code>
                        對方的信箱、
                        <code className="mx-1 rounded-[var(--radius-small)] bg-ink/5 px-1.5 py-0.5 font-mono text-ink">
                            [日期]
                        </code>
                        寄出當天的日期，這幾個沒用到也沒關係。
                    </p>
                </div>
                <Textarea
                    aria-label="預設回信範本"
                    className="font-mono text-sm"
                    value={replyTemplate}
                    onChange={(e) => {
                        setReplyTemplateState(e.target.value);
                        setTemplateSaved(false);
                    }}
                />
                <div className="flex flex-wrap items-center gap-3">
                    <Button
                        type="button"
                        size="sm"
                        onClick={handleSaveTemplate}
                        disabled={templateSaving}
                    >
                        {templateSaving ? "儲存中…" : "儲存範本"}
                    </Button>
                    <StatusText tone="success">{templateSaved ? "已儲存。" : null}</StatusText>
                    {templateError && <ErrorText>{templateError}</ErrorText>}
                </div>
            </AdminPanel>

            <form
                onSubmit={handleCreate}
                className={twMerge(panelClassName, "flex flex-col gap-5 sm:p-7")}
            >
                <h2 className="font-sans text-xl font-medium text-ink sm:text-2xl">新增分類</h2>
                <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                    <Field label="收件地址" hint="@ 前面的部分，之後無法更改。" required>
                        <Input
                            compact
                            value={localPart}
                            onChange={(e) => setLocalPart(e.target.value)}
                            placeholder="例如：brochure"
                            pattern="[a-z0-9][a-z0-9._-]*"
                        />
                    </Field>
                    <Field label="名稱" required>
                        <Input
                            compact
                            value={label}
                            onChange={(e) => setLabel(e.target.value)}
                            placeholder="例如：簡章回報"
                        />
                    </Field>
                    <RoleMultiSelect
                        roles={roles}
                        rolesError={rolesError}
                        selected={selectedRoleIDs}
                        onToggle={toggleRole}
                        label="誰可以看到這個論壇頻道"
                        placeholder="不勾選則維持頻道現有的權限設定"
                    />
                </div>

                <Field
                    label="這個分類專屬的回信範本"
                    hint="留空則套用上方的預設範本；要自訂的話必須包含 [內容] 和 [簽名]。"
                >
                    <Textarea
                        className="min-h-24 font-mono text-sm"
                        value={routeTemplate}
                        onChange={(e) => setRouteTemplate(e.target.value)}
                    />
                </Field>

                <div className="flex flex-wrap items-center gap-3">
                    <Button type="submit" size="sm" disabled={creating}>
                        {creating ? "新增中…" : "新增分類"}
                    </Button>
                    {createError && <ErrorText>{createError}</ErrorText>}
                </div>
            </form>

            {error && <ErrorText>{error}</ErrorText>}
            {loading && !routes ? (
                <LoadingState />
            ) : (
                <div className="flex flex-col gap-3">
                    {(routes ?? []).map((route) => {
                        const isEditing = editingID === route.id;
                        const isExpanded = expanded === route.id;
                        return (
                            <AdminPanel key={route.id} className="p-0">
                                <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                                    <div className="min-w-0">
                                        <p className="font-sans text-sm break-all text-copy-muted">
                                            {route.local_part}@mail.sta-tw.org
                                        </p>
                                        {isEditing ? (
                                            <Input
                                                compact
                                                aria-label="名稱"
                                                className="mt-2"
                                                value={editLabel}
                                                onChange={(e) => setEditLabel(e.target.value)}
                                            />
                                        ) : (
                                            <p className="mt-1 font-sans text-base font-medium text-ink">
                                                {route.label}
                                            </p>
                                        )}
                                        <p className="mt-1 font-sans text-xs text-copy-muted">
                                            Discord 頻道 {route.discord_forum_channel_id}・建立於{" "}
                                            {formatDate(route.created_at)}
                                        </p>
                                    </div>
                                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                                        <Button
                                            type="button"
                                            variant="secondary"
                                            size="sm"
                                            aria-expanded={isExpanded}
                                            onClick={() => toggleExpand(route)}
                                            className="gap-1"
                                        >
                                            信件紀錄
                                            {isExpanded ? (
                                                <ChevronUp className="size-4" aria-hidden />
                                            ) : (
                                                <ChevronDown className="size-4" aria-hidden />
                                            )}
                                        </Button>
                                        {isEditing ? null : (
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="sm"
                                                onClick={() => startEdit(route)}
                                                className="gap-1"
                                            >
                                                <Pencil className="size-4" aria-hidden />
                                                編輯
                                            </Button>
                                        )}
                                        <Button
                                            type="button"
                                            variant="danger"
                                            size="sm"
                                            onClick={() => setDeleteTarget(route)}
                                            className="gap-1"
                                        >
                                            <Trash2 className="size-4" aria-hidden />
                                            刪除
                                        </Button>
                                    </div>
                                </div>

                                {isEditing && (
                                    <div className="flex flex-col gap-5 border-t border-ink/10 p-4 sm:p-5">
                                        <div className="max-w-sm">
                                            <RoleMultiSelect
                                                roles={roles}
                                                rolesError={rolesError}
                                                selected={editRoleIDs}
                                                onToggle={toggleEditRole}
                                                label="誰可以看到這個論壇頻道"
                                                placeholder="尚未選擇任何身分組"
                                            />
                                        </div>
                                        <Field
                                            label="這個分類專屬的回信範本"
                                            hint="留空則套用預設範本；要自訂的話必須包含 [內容] 和 [簽名]。"
                                        >
                                            <Textarea
                                                className="min-h-24 font-mono text-sm"
                                                value={editTemplate}
                                                onChange={(e) => setEditTemplate(e.target.value)}
                                            />
                                        </Field>
                                        <div className="flex flex-wrap items-center gap-3">
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="sm"
                                                onClick={() => setEditingID(null)}
                                            >
                                                取消
                                            </Button>
                                            <Button
                                                type="button"
                                                size="sm"
                                                onClick={() => handleSaveEdit(route)}
                                                disabled={editSaving}
                                            >
                                                {editSaving ? "儲存中…" : "儲存"}
                                            </Button>
                                            {editError && <ErrorText>{editError}</ErrorText>}
                                        </div>
                                    </div>
                                )}

                                {isExpanded && (
                                    <div className="border-t border-ink/10 p-4 sm:p-5">
                                        {inquiriesLoading === route.id ? (
                                            <LoadingState />
                                        ) : inquiriesError[route.id] ? (
                                            <ErrorText>{inquiriesError[route.id]}</ErrorText>
                                        ) : (inquiries[route.id] ?? []).length === 0 ? (
                                            <EmptyState label="還沒有收到任何信件" />
                                        ) : (
                                            <ul className="flex flex-col gap-2">
                                                {(inquiries[route.id] ?? []).map((inquiry) => (
                                                    <InquiryRow
                                                        key={inquiry.id}
                                                        inquiry={inquiry}
                                                        mfaCode={mfaCode || ""}
                                                    />
                                                ))}
                                            </ul>
                                        )}
                                    </div>
                                )}
                            </AdminPanel>
                        );
                    })}
                    {routes && routes.length === 0 && <EmptyState label="還沒有任何分類" />}
                </div>
            )}

            <ConfirmDialog
                open={deleteTarget !== null}
                onOpenChange={(open) => !open && setDeleteTarget(null)}
                title="刪除這個分類？"
                description={
                    deleteTarget
                        ? `確定要刪除「${deleteTarget.label}」（${deleteTarget.local_part}@mail.sta-tw.org）嗎？刪除後寄到這個地址的信會被拒收。`
                        : undefined
                }
                confirmLabel="刪除"
                pending={deleting}
                onConfirm={() => void confirmDelete()}
            />
        </AdminPageHeader>
    );
}
