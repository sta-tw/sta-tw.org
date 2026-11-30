"use client";

import { Check, Plus, Search, TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import Button from "../../components/button";
import ConfirmDialog from "../../components/confirm-dialog";
import Field from "../../components/field";
import IconButton from "../../components/icon-button";
import { Input } from "../../components/input";
import { searchBrochurePrograms, type BrochureSearchProgram } from "../../lib/api/admissions";
import {
    APPLICATION_BATCH_LIMIT,
    CANDIDATE_NAME_MAX_LENGTH,
    createApplications,
    isValidCandidateNumber,
    type Application
} from "../../lib/api/applications";
import { translateApplicationErrors } from "../../lib/application-errors";
import { describeError } from "../../lib/describe-error";
import { ErrorText, StatusText } from "../../components/status";
import { useAction } from "../../lib/use-resource";

const SEARCH_DEBOUNCE_MS = 300;

type SearchState =
    | { query: string; status: "loading" }
    | { query: string; status: "error"; error: unknown }
    | { query: string; status: "ready"; results: BrochureSearchProgram[] };

const programLabel = (program: BrochureSearchProgram) =>
    `${program.academic_year} 學年度 ${program.school_name} ${program.admission_program_name}`;

/** A picked program plus the 准考證號碼／考生姓名 typed for it. */
interface Pick {
    program: BrochureSearchProgram;
    number: string;
    name: string;
}

const isPickValid = (pick: Pick) =>
    isValidCandidateNumber(pick.number) && pick.name.trim().length <= CANDIDATE_NAME_MAX_LENGTH;

const fieldLabelClass = "font-sans text-sm font-medium text-ink";

/** Search brochures and pick programs; each pick gets its 准考證號碼 (and
 * optional 考生姓名) inline, and up to 50 are registered in one request. */
export default function AddApplicationsForm({
    existing,
    onCreated
}: {
    existing: Application[];
    onCreated: (created: Application[]) => void;
}) {
    const [query, setQuery] = useState("");
    const [search, setSearch] = useState<SearchState | null>(null);
    const [picks, setPicks] = useState<Pick[]>([]);
    const { pending, error, run } = useAction();
    const submitting = pending !== null;

    const trimmed = query.trim();

    useEffect(() => {
        if (!trimmed) return;
        const controller = new AbortController();
        const timer = window.setTimeout(() => {
            setSearch({ query: trimmed, status: "loading" });
            searchBrochurePrograms({ q: trimmed, limit: 20, signal: controller.signal }).then(
                ({ data }) => setSearch({ query: trimmed, status: "ready", results: data }),
                (cause: unknown) => {
                    if (!controller.signal.aborted)
                        setSearch({ query: trimmed, status: "error", error: cause });
                }
            );
        }, SEARCH_DEBOUNCE_MS);
        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [trimmed]);

    const applied = new Set(existing.map((item) => item.program_identifier));
    const isPicked = (identifier: string) =>
        picks.some((pick) => pick.program.program_identifier === identifier);
    const full = picks.length >= APPLICATION_BATCH_LIMIT;
    const visibleSearch = trimmed && search?.query === trimmed ? search : null;
    const allValid = picks.length > 0 && picks.every(isPickValid);

    function toggle(program: BrochureSearchProgram) {
        setPicks((current) =>
            current.some((pick) => pick.program.program_identifier === program.program_identifier)
                ? current.filter(
                      (pick) => pick.program.program_identifier !== program.program_identifier
                  )
                : [...current, { program, number: "", name: "" }]
        );
    }

    function update(identifier: string, patch: Partial<Pick>) {
        setPicks((current) =>
            current.map((pick) =>
                pick.program.program_identifier === identifier ? { ...pick, ...patch } : pick
            )
        );
    }

    const submit = () =>
        run(() =>
            translateApplicationErrors(async () => {
                const { data } = await createApplications(
                    picks.map((pick) => ({
                        program_identifier: pick.program.program_identifier,
                        candidate_number: pick.number,
                        candidate_name: pick.name
                    }))
                );
                onCreated(data);
                setPicks([]);
                setQuery("");
            })
        );

    return (
        <div className="flex flex-col gap-4">
            <Field label="搜尋校系">
                <div className="relative">
                    <Search
                        aria-hidden
                        className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-copy-muted"
                    />
                    <Input
                        type="search"
                        value={query}
                        placeholder="輸入學校或學系名稱"
                        onChange={(event) => setQuery(event.target.value)}
                        className="pl-12"
                    />
                </div>
            </Field>

            <StatusText>{visibleSearch?.status === "loading" && "搜尋中…"}</StatusText>
            <ErrorText>
                {visibleSearch?.status === "error" && describeError(visibleSearch.error)}
            </ErrorText>
            {visibleSearch?.status === "ready" &&
                (visibleSearch.results.length === 0 ? (
                    <p className="font-sans text-base text-copy-muted">找不到符合的校系。</p>
                ) : (
                    <ul
                        aria-label="搜尋結果"
                        className="flex max-h-80 flex-col divide-y divide-ink/10 overflow-y-auto rounded-[var(--radius-control)] border border-ink/10"
                    >
                        {visibleSearch.results.map((program) => {
                            const alreadyApplied = applied.has(program.program_identifier);
                            const picked = isPicked(program.program_identifier);
                            return (
                                <li
                                    key={program.program_identifier}
                                    className="flex items-center gap-3 px-4 py-3"
                                >
                                    <span className="min-w-0 flex-1 font-sans text-base break-words text-ink">
                                        {programLabel(program)}
                                    </span>
                                    {alreadyApplied ? (
                                        <span className="shrink-0 font-sans text-sm text-copy-muted">
                                            已登記
                                        </span>
                                    ) : (
                                        <Button
                                            type="button"
                                            variant="secondary"
                                            size="sm"
                                            aria-pressed={picked}
                                            className={
                                                picked
                                                    ? "shrink-0 gap-1 border-transparent bg-accent-green px-3 hover:bg-accent-green-strong"
                                                    : "shrink-0 gap-1 px-3"
                                            }
                                            disabled={!picked && (full || submitting)}
                                            onClick={() => toggle(program)}
                                        >
                                            {picked ? (
                                                <Check aria-hidden className="size-4" />
                                            ) : (
                                                <Plus aria-hidden className="size-4" />
                                            )}
                                            {picked ? "已加入" : "加入"}
                                        </Button>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                ))}

            {picks.length > 0 && (
                <section aria-labelledby="selected-programs-title" className="flex flex-col gap-3">
                    <h3
                        id="selected-programs-title"
                        className="font-sans text-base font-medium text-ink"
                    >
                        已選擇 {picks.length} / {APPLICATION_BATCH_LIMIT}
                    </h3>
                    <ul className="flex flex-col gap-2">
                        {picks.map((pick) => {
                            const id = pick.program.program_identifier;
                            const label = programLabel(pick.program);
                            const invalid =
                                pick.number.trim() !== "" && !isValidCandidateNumber(pick.number);
                            return (
                                <li
                                    key={id}
                                    className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-accent-green/40 p-3 sm:p-4"
                                >
                                    <div className="flex items-start gap-2">
                                        <span className="min-w-0 flex-1 pt-1.5 font-sans text-base font-medium break-words text-ink">
                                            {label}
                                        </span>
                                        <IconButton
                                            type="button"
                                            label={`移除 ${label}`}
                                            icon={<X className="size-4" />}
                                            disabled={submitting}
                                            className="size-9 shrink-0 hover:bg-ink/5"
                                            onClick={() => toggle(pick.program)}
                                        />
                                    </div>
                                    <div className="grid gap-3 sm:grid-cols-2">
                                        <div className="flex flex-col gap-1.5">
                                            <label
                                                className={fieldLabelClass}
                                                htmlFor={`new-candidate-${id}`}
                                            >
                                                准考證號碼
                                            </label>
                                            <Input
                                                id={`new-candidate-${id}`}
                                                value={pick.number}
                                                placeholder="輸入准考證號碼"
                                                autoComplete="off"
                                                required
                                                maxLength={64}
                                                aria-invalid={invalid || undefined}
                                                onChange={(event) =>
                                                    update(id, { number: event.target.value })
                                                }
                                            />
                                        </div>
                                        <div className="flex flex-col gap-1.5">
                                            <label
                                                className={fieldLabelClass}
                                                htmlFor={`new-candidate-name-${id}`}
                                            >
                                                考生姓名
                                                <span className="ml-1 font-normal text-copy-muted">
                                                    （選填）
                                                </span>
                                            </label>
                                            <Input
                                                id={`new-candidate-name-${id}`}
                                                value={pick.name}
                                                placeholder="輸入准考證上的姓名"
                                                autoComplete="name"
                                                maxLength={CANDIDATE_NAME_MAX_LENGTH}
                                                onChange={(event) =>
                                                    update(id, { name: event.target.value })
                                                }
                                            />
                                        </div>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                    <p className="flex items-start gap-2 font-sans text-sm text-copy-muted">
                        <TriangleAlert
                            aria-hidden
                            className="mt-0.5 size-4 shrink-0 text-accent-yellow-strong"
                        />
                        送出後准考證號碼會鎖定，之後需送出更正申請才能修改。
                    </p>
                    <div className="flex flex-wrap items-center gap-4">
                        <ConfirmDialog
                            trigger={
                                <Button disabled={submitting || !allValid} size="base">
                                    {submitting ? "送出中…" : `送出 ${picks.length} 個校系`}
                                </Button>
                            }
                            title="確認送出申請校系？"
                            description={`將登記 ${picks.length} 個校系及准考證號碼。送出後准考證號碼會鎖定，請再次確認填寫正確。`}
                            confirmLabel="確認送出"
                            tone="primary"
                            onConfirm={submit}
                        />
                        <ErrorText>{error}</ErrorText>
                    </div>
                </section>
            )}
        </div>
    );
}
