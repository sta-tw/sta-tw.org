"use client";

import { Info, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useCallback, useState } from "react";
import { twMerge } from "tailwind-merge";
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
                        <Dialog.Close
                            aria-label="關閉"
                            className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-copy-muted focus-ring hover:bg-ink/5 hover:text-ink"
                        >
                            <X aria-hidden className="size-5" />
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
                        <aside className="flex items-start gap-3 rounded-[var(--radius-panel)] bg-accent-green/60 px-4 py-3 font-sans text-sm leading-relaxed text-ink">
                            <Info aria-hidden className="mt-0.5 size-5 shrink-0" />
                            <p>
                                結果僅供參考。請勿私下詢問正取生是否願意放棄，一切以考生在系統填報的意願為準。
                            </p>
                        </aside>
                    </>
                )
            }
        </Resource>
    );
}

function BoardTable({ rows }: { rows: ResultBoardRow[] }) {
    return (
        <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-ink/10">
            <table className="w-full min-w-md border-collapse font-sans text-base">
                <caption className="sr-only">榜單上各名次的交叉查榜狀態</caption>
                <thead className="bg-ink/5 text-left text-sm text-copy-muted">
                    <tr>
                        <th scope="col" className="px-4 py-3 font-medium">
                            名次
                        </th>
                        <th scope="col" className="px-4 py-3 font-medium">
                            已完成交叉查榜
                        </th>
                        <th scope="col" className="px-4 py-3 font-medium">
                            報到意願
                        </th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-ink/10">
                    {rows.map((row, index) => (
                        <tr
                            key={`${row.label}-${index}`}
                            aria-current={row.is_me || undefined}
                            className={twMerge(row.is_me && "bg-accent-yellow/50 font-medium")}
                        >
                            <th scope="row" className="px-4 py-3 text-left font-normal text-ink">
                                {row.label}
                                {row.is_me && <span className="ml-2 text-sm">（你）</span>}
                            </th>
                            <td className="px-4 py-3 text-ink">{row.registered ? "是" : "—"}</td>
                            <td className="px-4 py-3 text-ink">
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
