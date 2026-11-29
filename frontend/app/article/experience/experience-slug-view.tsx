"use client";

import Link from "next/link";
import { useMemo } from "react";
import { withExtras, type Experience } from "../../lib/api/content";
import { useViewPing } from "../../lib/use-view-ping";
import ArticleHeader from "../article-header";
import { readingTimeOf } from "../article-format";
import SaveExperienceButton from "./save-experience-button";

/** A published article loaded on the server by /article/experience/[slug]. */
export default function ExperienceView({ experience: raw }: { experience: Experience }) {
    const experience = useMemo(() => withExtras(raw), [raw]);

    useViewPing("experience", experience.id);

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
                                    {block.items.map((item, itemIndex) => (
                                        <li key={`${itemIndex}-${item}`}>{item}</li>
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
