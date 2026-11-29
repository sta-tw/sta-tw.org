"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Info } from "lucide-react";
import { useCallback } from "react";
import { twMerge } from "tailwind-merge";
import Button from "../../../components/button";
import Field from "../../../components/field";
import Select from "../../../components/select";
import { EmptyState, Resource, StatusBadge, type BadgeTone } from "../../../components/status";
import {
    getApplicationResult,
    getResultBoard,
    listApplications,
    willingnessLabels,
    type Application,
    type ApplicationResult,
    type ResultBoardRow,
    type ResultStatus
} from "../../../lib/api/applications";
import { ApiError } from "../../../lib/api/types";
import { useResource } from "../../../lib/use-resource";
import AccountPage from "../../account-page";
import { isVerificationRequired, VerificationRequired } from "../../verification-required";

const REGISTER_HREF = "/account/results/";

const loadApplications = (signal: AbortSignal) =>
    listApplications({ signal }).then(({ data }) =>
        data
            .filter((item) => item.candidate_number_last4)
            .sort(
                (a, b) =>
                    (a.preference_rank ?? Number.MAX_SAFE_INTEGER) -
                    (b.preference_rank ?? Number.MAX_SAFE_INTEGER)
            )
    );

const resultStatus: Record<ResultStatus, { label: string; tone: BadgeTone }> = {
    admitted: { label: "正取", tone: "success" },
    waitlisted: { label: "備取", tone: "pending" },
    rejected: { label: "未錄取", tone: "danger" },
    unknown: { label: "結果未明", tone: "neutral" }
};

const nameOf = (application: Application) =>
    `${application.school_name} ${application.program_name}`;

export default function ResultsLookup() {
    const { state, reload } = useResource(loadApplications);

    return (
        <AccountPage
            title="交叉查榜查詢"
            description="查看各校系的放榜名次、前方考生的報到意願與參考上岸機率。"
            actions={
                <Button asChild variant="secondary" size="base" className="gap-2">
                    <Link href={REGISTER_HREF}>
                        <ArrowLeft aria-hidden className="size-4" />
                        回到查榜登記
                    </Link>
                </Button>
            }
        >
            <Resource
                state={state}
                reload={reload}
                renderError={(error) =>
                    isVerificationRequired(error) ? (
                        <VerificationRequired feature="交叉查榜" />
                    ) : undefined
                }
            >
                {(applications) =>
                    applications.length === 0 ? (
                        <EmptyState
                            title="還沒有可以查詢的校系"
                            description="先登記報考校系並填寫准考證號碼，放榜後就能在這裡查詢。"
                            action={
                                <Button asChild size="base">
                                    <Link href={REGISTER_HREF}>前往查榜登記</Link>
                                </Button>
                            }
                        />
                    ) : (
                        <Lookup applications={applications} />
                    )
                }
            </Resource>
        </AccountPage>
    );
}

function Lookup({ applications }: { applications: Application[] }) {
    const router = useRouter();
    const pathname = usePathname();
    const requested = useSearchParams().get("id");
    const selected = applications.find((item) => item.id === requested) ?? applications[0];

    return (
        <>
            <Field label="選擇校系" className="max-w-xl">
                <Select
                    value={selected.id}
                    options={applications.map((item) => ({
                        value: item.id,
                        label: item.preference_rank
                            ? `第 ${item.preference_rank} 志願・${nameOf(item)}`
                            : nameOf(item)
                    }))}
                    onChange={(event) =>
                        router.replace(`${pathname}?id=${encodeURIComponent(event.target.value)}`, {
                            scroll: false
                        })
                    }
                />
            </Field>
            <ResultDetails key={selected.id} application={selected} />
        </>
    );
}

/** 404 means the list isn't out (or not matched to the candidate number). */
const notFoundAs =
    <T,>(fallback: T) =>
    (cause: unknown): T => {
        if (cause instanceof ApiError && cause.status === 404) return fallback;
        throw cause;
    };

function ResultDetails({ application }: { application: Application }) {
    const load = useCallback(
        async (signal: AbortSignal) => {
            const [result, board] = await Promise.all([
                getApplicationResult(application.id, { signal }).then(
                    ({ data }) => data,
                    notFoundAs<ApplicationResult | null>(null)
                ),
                getResultBoard(application.id, { signal }).then(
                    ({ data }) => data,
                    notFoundAs<ResultBoardRow[]>([])
                )
            ]);
            return { result, board };
        },
        [application.id]
    );
    const { state, reload } = useResource(load);

    return (
        <section
            aria-label={`${nameOf(application)} 的查榜結果`}
            className="flex flex-col gap-6 border-t border-ink/10 pt-6"
        >
            <Resource state={state} reload={reload} loadingLabel="載入查榜結果">
                {({ result, board }) =>
                    result ? (
                        <>
                            <ResultSummary result={result} />
                            {board.length > 0 && <ResultBoard rows={board} />}
                            <Reminder />
                        </>
                    ) : (
                        <EmptyState
                            title="榜單尚未公布"
                            description="或還沒比對到你的准考證號碼。放榜後會自動比對，屆時再回來查看。"
                        />
                    )
                }
            </Resource>
        </section>
    );
}

function ResultSummary({ result }: { result: ApplicationResult }) {
    const status = resultStatus[result.result_status];
    const stats: { label: string; value: string; hint?: string }[] = [];
    if (result.official_rank !== undefined) {
        stats.push({ label: "官方名次", value: `${status.label} ${result.official_rank}` });
    }
    if (result.quota !== undefined) stats.push({ label: "招生名額", value: `${result.quota} 名` });
    if (result.result_status === "waitlisted") {
        stats.push({
            label: "前方考生",
            value: `${result.front_candidate_count} 人`,
            hint: `其中 ${result.front_response_count} 人已填寫意願`
        });
    }
    if (result.position_after_declines !== undefined) {
        stats.push({ label: "扣除放棄後順位", value: `第 ${result.position_after_declines} 位` });
    }

    return (
        <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                {result.result_status === "waitlisted" &&
                result.reference_probability !== undefined ? (
                    <div>
                        <p className="font-sans text-base text-copy-muted">你的參考上岸機率</p>
                        <p className="font-sans text-5xl font-medium tracking-tight text-ink">
                            {result.reference_probability.toFixed(2)}%
                        </p>
                    </div>
                ) : (
                    <p className="font-sans text-2xl font-medium text-ink">
                        {result.result_status === "admitted"
                            ? "恭喜正取！記得填寫報到意願，讓備取的同學能及早知道結果。"
                            : `榜單結果：${status.label}`}
                    </p>
                )}
                <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
            </div>
            {stats.length > 0 && (
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {stats.map((stat) => (
                        <div
                            key={stat.label}
                            className="rounded-[var(--radius-control)] bg-ink/5 px-4 py-3"
                        >
                            <dt className="font-sans text-sm text-copy-muted">{stat.label}</dt>
                            <dd className="mt-1 font-sans text-2xl font-medium text-ink">
                                {stat.value}
                            </dd>
                            {stat.hint && (
                                <dd className="mt-1 font-sans text-sm text-copy-muted">
                                    {stat.hint}
                                </dd>
                            )}
                        </div>
                    ))}
                </dl>
            )}
        </div>
    );
}

/** The anonymous official list: who registered here and their 報到意願. */
function ResultBoard({ rows }: { rows: ResultBoardRow[] }) {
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

function Reminder() {
    return (
        <aside className="flex items-start gap-3 rounded-[var(--radius-panel)] bg-accent-green/60 px-4 py-3 font-sans text-sm leading-relaxed text-ink sm:text-base">
            <Info aria-hidden className="mt-0.5 size-5 shrink-0" />
            <p>
                S.T.A 提醒你：結果僅供參考，上岸機率依歷屆遞補情形與應屆考生填寫的意願推算。
                請勿私下詢問正取生是否願意放棄，一切以考生在系統填報的意願為準。
            </p>
        </aside>
    );
}
