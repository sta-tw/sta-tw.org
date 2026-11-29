"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { getExperience, type TaggedExperience } from "../../lib/api/content";
import { ApiError } from "../../lib/api/types";
import { describeError } from "../../lib/describe-error";
import { useViewPing } from "../../lib/use-view-ping";
import Button from "../../components/button";
import ArticleHeader from "../article-header";
import { readingTimeOf } from "../article-format";
import SaveExperienceButton from "./save-experience-button";

type ExperienceViewState = {
    id: string;
    experience: TaggedExperience | null;
    error: string | null;
};

export default function ExperienceView() {
    const searchParams = useSearchParams();
    const id = searchParams.get("id")?.trim() ?? "";
    const [state, setState] = useState<ExperienceViewState>({
        id: "",
        experience: null,
        error: null
    });

    useEffect(() => {
        const controller = new AbortController();

        if (!id) return () => controller.abort();

        getExperience(id, { signal: controller.signal })
            .then(({ data }) => {
                if (controller.signal.aborted) return;
                setState({ id, experience: data, error: null });
            })
            .catch((cause: unknown) => {
                if (controller.signal.aborted) return;
                setState({
                    id,
                    experience: null,
                    error:
                        cause instanceof ApiError && cause.status === 404
                            ? "找不到這篇已公開的心得文章。"
                            : describeError(cause)
                });
            });

        return () => controller.abort();
    }, [id]);

    const isLoading = Boolean(id) && state.id !== id;
    const experience = state.id === id ? state.experience : null;
    const error = state.id === id ? state.error : null;

    useViewPing("experience", experience?.id);

    if (!id) {
        return <ArticleMessage message="缺少文章識別碼。" />;
    }

    if (isLoading) {
        return <ArticleMessage message="正在從後端載入心得文章…" />;
    }

    if (error || !experience) {
        return (
            <ArticleMessage title="無法載入心得文章" message={error ?? "目前沒有可顯示的資料。"} />
        );
    }

    return (
        <main className="article-dots flex-1 bg-surface">
            <article className="mx-auto w-full max-w-screen-lg px-5 pt-12 pb-16 sm:px-6 sm:pt-16 sm:pb-20 lg:px-16 lg:pt-20 lg:pb-24">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <Link
                        href="/articlemain"
                        className="font-sans text-sm text-copy-muted underline-offset-4 hover:text-ink hover:underline sm:text-base"
                    >
                        ← 回到文章總覽
                    </Link>
                    <SaveExperienceButton experience={experience} />
                </div>

                <ArticleHeader
                    className="mt-6 sm:mt-8"
                    title={experience.title}
                    readTime={readingTimeOf(experience.body)}
                    date={experience.updated_at}
                    tags={experience.tags}
                    details={
                        <>
                            {experience.author_type !== "-" && (
                                <span>身份：{experience.author_type}</span>
                            )}
                            {experience.admission_outcome !== "-" && (
                                <span>結果：{experience.admission_outcome}</span>
                            )}
                        </>
                    }
                />

                <div className="mx-auto mt-10 max-w-3xl font-sans text-base leading-8 text-ink/85 sm:mt-12 sm:text-lg sm:leading-9">
                    {toBodyBlocks(experience.body).map((block, index) => (
                        <section
                            key={`${block.type}-${index}`}
                            className="mb-10 last:mb-0 sm:mb-12"
                        >
                            {block.type === "list" ? (
                                <ul className="list-disc space-y-2 pl-6 marker:text-ink/60">
                                    {block.items.map((item) => (
                                        <li key={item}>{item}</li>
                                    ))}
                                </ul>
                            ) : (
                                <p className="whitespace-pre-wrap">{block.text}</p>
                            )}
                        </section>
                    ))}
                </div>
            </article>
        </main>
    );
}

function ArticleMessage({ title = "心得文章", message }: { title?: string; message: string }) {
    return (
        <main className="article-dots flex flex-1 items-center justify-center bg-surface px-5 py-20">
            <div className="max-w-md text-center">
                <p className="font-sans text-lg font-medium text-ink">{title}</p>
                <p className="mt-2 font-sans text-base leading-7 text-copy-muted">{message}</p>
                <Button asChild size="sm" className="mt-6 font-medium">
                    <Link href="/articlemain">返回文章總覽</Link>
                </Button>
            </div>
        </main>
    );
}

type BodyBlock = { type: "paragraph"; text: string } | { type: "list"; items: string[] };

function toBodyBlocks(body: string): BodyBlock[] {
    return body
        .trim()
        .split(/\n\s*\n/)
        .map((block) => block.trim())
        .filter(Boolean)
        .map((block) => {
            const lines = block
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter(Boolean);
            const isList = lines.length > 0 && lines.every((line) => /^[-*]\s+/.test(line));

            return isList
                ? { type: "list", items: lines.map((line) => line.replace(/^[-*]\s+/, "")) }
                : { type: "paragraph", text: lines.join("\n") };
        });
}
