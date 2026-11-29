"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Home, RotateCw } from "lucide-react";
import Button from "./components/button";

/** Root error boundary: a site-styled, Chinese fallback (mirrors the 404
 * page) instead of Next's default English screen. */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
    useEffect(() => {
        console.error(error);
    }, [error]);

    const digest =
        error instanceof Error && "digest" in error && typeof error.digest === "string"
            ? error.digest
            : null;

    return (
        <main className="relative isolate flex min-h-[calc(100svh-4.5rem)] flex-1 overflow-hidden bg-surface">
            <div
                aria-hidden
                className="pointer-events-none absolute -top-24 -left-28 size-[22rem] rounded-full bg-accent-yellow sm:size-[30rem] lg:-top-32 lg:-left-36 lg:size-[42rem]"
            />
            <div
                aria-hidden
                className="pointer-events-none absolute right-[-10rem] bottom-[-12rem] size-[24rem] rounded-full bg-accent-green sm:size-[34rem] lg:right-[-8rem] lg:bottom-[-18rem] lg:size-[48rem]"
            />

            <section className="relative z-10 mx-auto flex w-full max-w-screen-xl items-center px-5 py-16 sm:px-6 sm:py-20 lg:px-16 lg:py-24">
                <div className="flex max-w-3xl min-w-0 flex-col gap-8">
                    <div className="flex flex-col gap-5">
                        <p className="w-fit rounded-full bg-accent-green-strong px-4 py-2 font-sans text-sm font-bold tracking-[0.08em] text-ink sm:text-base">
                            發生錯誤
                        </p>
                        <h1 className="font-serif text-hero-subtitle text-balance text-ink">
                            這個頁面暫時無法顯示
                        </h1>
                        <p className="max-w-2xl font-sans text-feature-body font-medium text-copy-muted">
                            可能是網路不穩或伺服器暫時忙碌。請稍後再試一次；如果問題持續發生，歡迎透過客服回報。
                        </p>
                        {digest && (
                            <p className="font-sans text-sm text-copy-muted">錯誤代碼：{digest}</p>
                        )}
                    </div>

                    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                        <Button size="base" className="w-full gap-2 sm:w-fit" onClick={retry}>
                            <RotateCw aria-hidden className="size-5" />
                            重新載入
                        </Button>
                        <Button
                            asChild
                            variant="secondary"
                            size="base"
                            className="w-full gap-2 sm:w-fit"
                        >
                            <Link href="/">
                                <Home aria-hidden className="size-5" />
                                回到首頁
                            </Link>
                        </Button>
                    </div>
                </div>
            </section>
        </main>
    );
}
