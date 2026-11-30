"use client";

import { X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useCallback, useState } from "react";
import { twMerge } from "tailwind-merge";
import IconButton from "../../components/icon-button";
import Notice from "../../components/notice";
import { EmptyState, Resource } from "../../components/status";
import {
    getResultBoard,
    willingnessLabels,
    type Application,
    type ResultBoardRow
} from "../../lib/api/applications";
import { ApiError } from "../../lib/api/types";
import { useResource } from "../../lib/use-resource";

/** 查看榜單名冊: the anonymous official list for one application, loaded
 * only when the dialog is opened. */
export default function ResultBoardDialog({ application }: { application: Application }) {
    const [open, setOpen] = useState(false);
    return (
        <Dialog.Root open={open} onOpenChange={setOpen}>
            <Dialog.Trigger asChild>
                <button
                    type="button"
                    className="cursor-pointer rounded-[var(--radius-small)] font-medium text-ink underline decoration-ink/30 underline-offset-4 focus-ring hover:decoration-ink"
                >
                    查看榜單名冊
                </button>
            </Dialog.Trigger>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[80] bg-ink/40" />
                <Dialog.Content className="fixed top-1/2 left-1/2 z-[90] flex max-h-[calc(100svh-2.5rem)] w-[calc(100vw-2.5rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-[var(--radius-panel)] bg-surface p-6 shadow-[var(--shadow-card)] sm:p-7">
                    <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                            <Dialog.Title className="font-sans text-xl font-medium text-ink">
                                榜單名冊
                            </Dialog.Title>
                            <Dialog.Description className="mt-1 font-sans text-sm text-copy-muted">
                                {application.academic_year} 學年度 {application.school_name}{" "}
                                {application.program_name}
                            </Dialog.Description>
                        </div>
                        <Dialog.Close asChild>
                            <IconButton
                                label="關閉"
                                icon={<X className="size-5" />}
                                className="size-10 shrink-0 text-copy-muted hover:bg-ink/5 hover:text-ink"
                            />
                        </Dialog.Close>
                    </div>
                    {open && <BoardContent applicationID={application.id} />}
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}

function BoardContent({ applicationID }: { applicationID: string }) {
    const load = useCallback(
        (signal: AbortSignal) =>
            getResultBoard(applicationID, { signal }).then(
                ({ data }) => data,
                (cause: unknown): ResultBoardRow[] => {
                    if (cause instanceof ApiError && cause.status === 404) return [];
                    throw cause;
                }
            ),
        [applicationID]
    );
    const { state, reload } = useResource(load);

    return (
        <Resource state={state} reload={reload} loadingLabel="載入榜單名冊">
            {(rows) =>
                rows.length === 0 ? (
                    <EmptyState
                        title="榜單尚未公布"
                        description="放榜後會自動比對，屆時再回來查看。"
                    />
                ) : (
                    <>
                        <BoardTable rows={rows} />
                        <Notice>
                            結果僅供參考。請勿私下詢問正取生是否願意放棄，一切以考生在系統填報的意願為準。
                        </Notice>
                    </>
                )
            }
        </Resource>
    );
}

function BoardTable({ rows }: { rows: ResultBoardRow[] }) {
    return (
        <div className="overflow-x-auto rounded-[var(--radius-control)] border border-ink/10">
            <table className="w-full border-collapse font-sans text-sm">
                <caption className="sr-only">榜單上各名次的交叉查榜狀態</caption>
                <thead className="bg-ink/[0.03] text-left text-xs text-copy-muted">
                    <tr>
                        <th scope="col" className="px-3 py-3 font-bold sm:px-4">
                            名次
                        </th>
                        <th scope="col" className="px-3 py-3 font-bold sm:px-4">
                            已完成交叉查榜
                        </th>
                        <th scope="col" className="px-3 py-3 font-bold sm:px-4">
                            報到意願
                        </th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-ink/10">
                    {rows.map((row, index) => (
                        <tr
                            key={`${row.label}-${index}`}
                            aria-current={row.is_me || undefined}
                            className={twMerge(row.is_me && "bg-accent-yellow-light font-medium")}
                        >
                            <th
                                scope="row"
                                className={twMerge(
                                    "px-3 py-3 text-left font-normal whitespace-nowrap text-ink sm:px-4",
                                    row.is_me && "border-l-4 border-accent-yellow-deep font-medium"
                                )}
                            >
                                {row.label}
                                {row.is_me && <span className="ml-1">（你）</span>}
                            </th>
                            <td className="px-3 py-3 text-ink sm:px-4">
                                {row.registered ? "是" : "—"}
                            </td>
                            <td className="px-3 py-3 text-ink sm:px-4">
                                {row.willingness === undefined
                                    ? row.registered
                                        ? "尚未填寫"
                                        : "—"
                                    : willingnessLabels[row.willingness]}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
