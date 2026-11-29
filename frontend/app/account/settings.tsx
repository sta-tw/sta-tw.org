"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getCurrentAccount, startOAuthLoginBinding, type OAuthProvider } from "../lib/api/auth";
import { ApiError } from "../lib/api/types";
import LoginForm from "../login/login-form";

export default function AccountSettings({
    bindingSucceeded,
    temporary = false
}: {
    bindingSucceeded: boolean;
    temporary?: boolean;
}) {
    const [username, setUsername] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [pending, setPending] = useState<OAuthProvider | null>(null);
    const [notice, setNotice] = useState(bindingSucceeded ? "第三方帳號已完成綁定。" : "");
    const [loadError, setLoadError] = useState(false);
    const [loginVersion, setLoginVersion] = useState(0);

    useEffect(() => {
        if (!bindingSucceeded) return;
        const url = new URL(window.location.href);
        url.searchParams.delete("oauth");
        window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }, [bindingSucceeded]);

    useEffect(() => {
        let active = true;
        getCurrentAccount()
            .then(({ account }) => {
                if (active) setUsername(account.username);
            })
            .catch(() => {
                if (active) setLoadError(true);
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [loginVersion]);

    async function bind(provider: OAuthProvider) {
        setPending(provider);
        setNotice("");
        try {
            const { authorization_url } = await startOAuthLoginBinding(
                provider,
                temporary ? "/oauth" : "/account"
            );
            window.location.assign(authorization_url);
        } catch (error) {
            setNotice(
                error instanceof ApiError && error.code === "rate_limited"
                    ? "嘗試次數過多，請稍後再試。"
                    : "無法開始綁定，請稍後再試。若帳號已綁定其他使用者，請使用原帳號登入。"
            );
            setPending(null);
        }
    }

    return (
        <main className="mx-auto w-full max-w-2xl px-4 py-12 sm:px-6">
            <h1 className="text-3xl font-medium text-ink">
                {temporary ? "第三方登入綁定" : "帳號設定"}
            </h1>
            {loading ? (
                <p className="mt-6" role="status">
                    載入中…
                </p>
            ) : loadError && temporary ? (
                <div className="mt-6">
                    <p className="mb-6 text-sm text-copy-muted">
                        請先登入既有 STA 帳號，再選擇要綁定的第三方帳號。
                    </p>
                    <LoginForm
                        showOAuth={false}
                        onSuccess={() => {
                            setLoadError(false);
                            setLoading(true);
                            setLoginVersion((value) => value + 1);
                        }}
                    />
                </div>
            ) : loadError ? (
                <p className="mt-6">
                    無法讀取帳號資料，請確認已
                    <Link href="/login" className="font-bold underline">
                        登入
                    </Link>
                    後重試。
                </p>
            ) : (
                <section className="mt-8" aria-labelledby="linked-accounts-title">
                    <p className="text-copy-muted">目前帳號：{username}</p>
                    <h2 id="linked-accounts-title" className="mt-8 text-xl font-medium text-ink">
                        第三方登入
                    </h2>
                    <p className="mt-2 text-sm leading-relaxed text-copy-muted">
                        綁定後即可使用第三方帳號登入目前的 STA 帳號。每個第三方帳號只能綁定一個 STA
                        帳號。
                    </p>
                    <div className="mt-5 flex flex-col gap-3 sm:flex-row">
                        {(["google", "discord"] as const).map((provider) => (
                            <button
                                key={provider}
                                type="button"
                                disabled={pending !== null}
                                onClick={() => bind(provider)}
                                className="h-12 rounded-xl border border-ink/25 bg-white/70 px-6 font-medium text-ink hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink disabled:opacity-60"
                            >
                                {pending === provider
                                    ? "前往授權中…"
                                    : `綁定 ${provider === "google" ? "Google" : "Discord"}`}
                            </button>
                        ))}
                    </div>
                    <p role="status" aria-live="polite" className="mt-4 text-sm text-ink">
                        {notice}
                    </p>
                </section>
            )}
        </main>
    );
}
