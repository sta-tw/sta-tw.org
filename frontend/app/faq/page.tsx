import type { Metadata } from "next";
import FaqAccordion from "../components/faq-accordion";
import { formatNumericDate } from "../lib/format";

const UPDATED_AT = "2026-07-01";

export const metadata: Metadata = {
    title: "常見問題 | S.T.A 特殊選才資源網",
    description: "查看特殊選才競賽、獎項、備審資料與申請時程等常見問題。"
};

export default function FaqPage() {
    return (
        <main className="article-dots flex-1 bg-surface">
            <section
                aria-labelledby="faq-title"
                className="mx-auto w-full max-w-screen-xl px-5 pt-10 pb-16 sm:px-6 sm:pt-12 sm:pb-20 lg:px-16 lg:pt-12 lg:pb-24"
            >
                <div className="grid items-end gap-4 lg:grid-cols-[1fr_auto_1fr]">
                    <span aria-hidden className="hidden lg:block" />
                    <h1
                        id="faq-title"
                        className="text-center font-sans text-4xl leading-tight font-medium tracking-[-0.03em] text-ink sm:text-5xl"
                    >
                        常見問題
                    </h1>
                    <time
                        dateTime={UPDATED_AT}
                        className="text-center font-sans text-sm text-copy-muted sm:text-base lg:justify-self-end lg:text-right"
                    >
                        更新日期：{formatNumericDate(UPDATED_AT)}
                    </time>
                </div>

                <div className="mt-10 sm:mt-12 lg:mt-14">
                    <FaqAccordion />
                </div>
            </section>
        </main>
    );
}
