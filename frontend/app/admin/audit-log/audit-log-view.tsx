"use client";

import { Fragment, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Search } from "lucide-react";
import Button from "../../components/button";
import Field from "../../components/field";
import { Input } from "../../components/input";
import { listAuditLog, type AuditRow } from "../../lib/api/admin";
import { useAdmin } from "../admin-context";
import {
    AdminPageHeader,
    AdminPanel,
    AdminTable,
    describeError,
    EmptyState,
    ErrorText,
    formatDate,
    Td,
    Th
} from "../admin-ui";

export default function AuditLogView() {
    const { mfaCode } = useAdmin();
    const [entityType, setEntityType] = useState("");
    const [entityKey, setEntityKey] = useState("");
    const [action, setAction] = useState("");
    const [actor, setActor] = useState("");

    const [rows, setRows] = useState<AuditRow[] | null>(null);
    const [nextCursor, setNextCursor] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [expanded, setExpanded] = useState<number | null>(null);

    async function load(cursor?: string) {
        setLoading(true);
        setError(null);
        try {
            const page = await listAuditLog(
                {
                    entity_type: entityType.trim() || undefined,
                    entity_key: entityKey.trim() || undefined,
                    action: action.trim() || undefined,
                    actor: actor.trim() || undefined,
                    cursor
                },
                mfaCode || undefined
            );
            setRows((prev) => (cursor && prev ? [...prev, ...page.data] : page.data));
            setNextCursor(page.next_cursor);
        } catch (cause) {
            setError(describeError(cause));
        } finally {
            setLoading(false);
        }
    }

    useEffect(() => {
        // load() only setStates after its awaited fetch resolves, never
        // synchronously — safe to call directly on mount / when the MFA
        // grant becomes available.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mfaCode]);

    function handleFilterSubmit(event: React.FormEvent) {
        event.preventDefault();
        void load();
    }

    const hasRows = rows !== null && rows.length > 0;

    return (
        <AdminPageHeader group="系統設定" title="稽核紀錄">
            <form
                onSubmit={handleFilterSubmit}
                className="grid gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-end"
            >
                <Field label="實體類型">
                    <Input
                        compact
                        placeholder="例如：account"
                        value={entityType}
                        onChange={(e) => setEntityType(e.target.value)}
                    />
                </Field>
                <Field label="實體鍵值">
                    <Input
                        compact
                        value={entityKey}
                        onChange={(e) => setEntityKey(e.target.value)}
                    />
                </Field>
                <Field label="動作">
                    <Input
                        compact
                        placeholder="例如：account.suspended"
                        value={action}
                        onChange={(e) => setAction(e.target.value)}
                    />
                </Field>
                <Field label="操作者 UUID">
                    <Input compact value={actor} onChange={(e) => setActor(e.target.value)} />
                </Field>
                <Button
                    type="submit"
                    size="sm"
                    disabled={loading}
                    className="gap-2 sm:col-span-2 sm:justify-self-start"
                >
                    <Search aria-hidden className="size-4" />
                    篩選
                </Button>
            </form>

            {error ? <ErrorText>{error}</ErrorText> : null}

            {rows !== null && rows.length === 0 ? (
                <EmptyState label="沒有符合條件的紀錄。" />
            ) : null}

            {hasRows ? (
                <>
                    <div className="hidden md:block">
                        <AdminTable minWidth={760}>
                            <tr>
                                <Th>時間</Th>
                                <Th>動作</Th>
                                <Th>實體</Th>
                                <Th>操作者</Th>
                                <Th>原因</Th>
                                <Th />
                            </tr>
                            {rows.map((row) => (
                                <Fragment key={row.id}>
                                    <tr>
                                        <Td className="whitespace-nowrap text-copy-muted">
                                            {formatDate(row.created_at)}
                                        </Td>
                                        <Td className="font-mono text-xs">{row.action}</Td>
                                        <Td className="text-copy-muted">
                                            {row.entity_type}・{row.entity_key}
                                        </Td>
                                        <Td className="font-mono text-xs text-copy-muted">
                                            {actorLabel(row)}
                                        </Td>
                                        <Td className="max-w-64 truncate text-copy-muted">
                                            {row.reason}
                                        </Td>
                                        <Td>
                                            <DetailToggle
                                                row={row}
                                                expanded={expanded === row.id}
                                                onToggle={() =>
                                                    setExpanded(expanded === row.id ? null : row.id)
                                                }
                                            />
                                        </Td>
                                    </tr>
                                    {expanded === row.id ? (
                                        <tr className="bg-ink/[0.02]">
                                            <td colSpan={6} className="px-4 py-3">
                                                <DetailBlocks row={row} />
                                            </td>
                                        </tr>
                                    ) : null}
                                </Fragment>
                            ))}
                        </AdminTable>
                    </div>

                    <AdminPanel className="py-0 md:hidden">
                        <ul className="divide-y divide-ink/10">
                            {rows.map((row) => (
                                <li key={row.id} className="flex flex-col gap-2 py-4">
                                    <div className="flex items-start justify-between gap-3">
                                        <p className="min-w-0 font-mono text-xs break-all text-ink">
                                            {row.action}
                                        </p>
                                        <DetailToggle
                                            row={row}
                                            expanded={expanded === row.id}
                                            onToggle={() =>
                                                setExpanded(expanded === row.id ? null : row.id)
                                            }
                                        />
                                    </div>
                                    <p className="font-sans text-sm break-all text-copy-muted">
                                        {row.entity_type}・{row.entity_key}
                                    </p>
                                    <p className="font-sans text-sm text-copy-muted">
                                        {formatDate(row.created_at)}・操作者{" "}
                                        <span className="font-mono text-xs">{actorLabel(row)}</span>
                                    </p>
                                    {row.reason ? (
                                        <p className="font-sans text-sm break-words text-ink">
                                            {row.reason}
                                        </p>
                                    ) : null}
                                    {expanded === row.id ? <DetailBlocks row={row} /> : null}
                                </li>
                            ))}
                        </ul>
                    </AdminPanel>
                </>
            ) : null}

            {nextCursor ? (
                <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void load(nextCursor)}
                    disabled={loading}
                    className="self-center"
                >
                    {loading ? "載入中…" : "載入更多"}
                </Button>
            ) : null}
        </AdminPageHeader>
    );
}

function actorLabel(row: AuditRow) {
    return row.actor_account_id ? row.actor_account_id.slice(0, 8) : "系統";
}

function DetailToggle({
    row,
    expanded,
    onToggle
}: {
    row: AuditRow;
    expanded: boolean;
    onToggle: () => void;
}) {
    if (!row.before_data && !row.after_data) return null;
    return (
        <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-expanded={expanded}
            onClick={onToggle}
            className="shrink-0 gap-1 whitespace-nowrap"
        >
            詳細
            {expanded ? (
                <ChevronUp aria-hidden className="size-4" />
            ) : (
                <ChevronDown aria-hidden className="size-4" />
            )}
        </Button>
    );
}

function DetailBlocks({ row }: { row: AuditRow }) {
    return (
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            {row.before_data ? <JsonBlock title="變更前" value={row.before_data} /> : null}
            {row.after_data ? <JsonBlock title="變更後" value={row.after_data} /> : null}
        </div>
    );
}

function JsonBlock({ title, value }: { title: string; value: unknown }) {
    return (
        <div className="min-w-0 rounded-[var(--radius-control)] bg-ink/[0.03] p-3">
            <p className="font-sans text-xs font-bold text-copy-muted">{title}</p>
            <pre className="mt-1 overflow-x-auto font-mono text-xs text-ink">
                {JSON.stringify(value, null, 2)}
            </pre>
        </div>
    );
}
