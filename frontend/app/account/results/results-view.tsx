"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useId, type ReactNode } from "react";
import Button from "../../components/button";
import { Resource } from "../../components/status";
import { APPLICATION_BATCH_LIMIT, listApplications } from "../../lib/api/applications";
import { useResource } from "../../lib/use-resource";
import AccountPage from "../account-page";
import { isVerificationRequired, VerificationRequired } from "../verification-required";
import AddApplicationsForm from "./add-applications-form";
import PreferenceList from "./preference-list";

const loadApplications = (signal: AbortSignal) =>
    listApplications({ signal }).then(({ data }) => data);

export default function ResultsView() {
    const { state, reload, setData } = useResource(loadApplications);

    return (
        <AccountPage
            title="交叉查榜登記"
            description="登記你報考的校系與准考證號碼，放榜後就能交叉比對名次、填寫報到意願。"
            actions={
                <Button
                    asChild
                    variant="secondary"
                    size="base"
                    className="shrink-0 gap-2 self-center"
                >
                    <Link href="/account/results/lookup/">
                        查看查榜結果
                        <ArrowRight aria-hidden className="size-4" />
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
                {(applications) => (
                    <>
                        <StepCard
                            step={1}
                            title="新增報考校系"
                            description={`搜尋並加入校系，填好准考證號碼後送出，一次最多 ${APPLICATION_BATCH_LIMIT} 個。`}
                        >
                            <AddApplicationsForm
                                existing={applications}
                                onCreated={(created) => setData((items) => [...items, ...created])}
                            />
                        </StepCard>
                        <StepCard
                            step={2}
                            title="志願序"
                            description={
                                applications.length > 0
                                    ? "填寫准考證號碼後才能參與交叉查榜，並排列你的志願序。"
                                    : undefined
                            }
                        >
                            {applications.length === 0 ? (
                                <p className="rounded-[var(--radius-control)] bg-ink/5 px-4 py-3 font-sans text-sm text-copy-muted">
                                    還沒有登記報考校系，先在上方搜尋並加入。
                                </p>
                            ) : (
                                <PreferenceList
                                    applications={applications}
                                    onChange={(next) => setData(() => next)}
                                />
                            )}
                        </StepCard>
                    </>
                )}
            </Resource>
        </AccountPage>
    );
}

/** One numbered step of the registration flow; both steps share this frame
 * so they carry the same visual weight. */
function StepCard({
    step,
    title,
    description,
    children
}: {
    step: number;
    title: string;
    description?: string;
    children: ReactNode;
}) {
    const titleId = useId();
    return (
        <section
            aria-labelledby={titleId}
            className="flex flex-col gap-5 rounded-[var(--radius-panel)] border border-ink/10 bg-surface p-4 sm:p-7"
        >
            <header className="flex items-start gap-3">
                <span
                    aria-hidden
                    className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-green font-sans text-base font-medium text-ink"
                >
                    {step}
                </span>
                <div className="min-w-0">
                    <h2
                        id={titleId}
                        className="font-sans text-xl leading-8 font-medium break-words text-ink sm:text-2xl"
                    >
                        <span className="sr-only">步驟 {step}：</span>
                        {title}
                    </h2>
                    {description && (
                        <p className="mt-1 font-sans text-sm text-copy-muted sm:text-base">
                            {description}
                        </p>
                    )}
                </div>
            </header>
            {children}
        </section>
    );
}
