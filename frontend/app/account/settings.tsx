"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import Button from "../components/button";
import { Card } from "../components/card";
import { ErrorText, LoadingState, StatusText } from "../components/status";
import { getCurrentAccount, startOAuthLoginBinding, type OAuthProvider } from "../lib/api/auth";
import { ApiError } from "../lib/api/types";
import LoginForm from "../login/login-form";
import AccountPage from "./account-page";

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
    const [bindError, setBindError] = useState("");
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
        setBindError("");
        try {
            const { authorization_url } = await startOAuthLoginBinding(
                provider,
                temporary ? "/oauth" : "/account"
            );
            window.location.assign(authorization_url);
        } catch (error) {
            setBindError(
                error instanceof ApiError && error.code === "rate_limited"
                    ? "嘗試次數過多，請稍後再試。"
                    : "無法開始綁定，請稍後再試。若帳號已綁定其他使用者，請使用原帳號登入。"
            );
            setPending(null);
        }
    }

    const content = (
        <AccountPage
            title={temporary ? "第三方登入綁定" : "帳號設定"}
            description={username && !loading && !loadError ? `目前帳號：${username}` : undefined}
        >
            {loading ? (
                <LoadingState />
            ) : loadError && temporary ? (
                <Card className="flex flex-col gap-6">
                    <p className="font-sans text-sm text-copy-muted">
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
                </Card>
            ) : loadError ? (
                <ErrorText>
                    無法讀取帳號資料，請確認已
                    <Link href="/login" className="font-bold underline underline-offset-4">
                        登入
                    </Link>
                    後重試。
                </ErrorText>
            ) : (
                <Card
                    title="第三方登入"
                    description="綁定後即可使用第三方帳號登入目前的 STA 帳號。每個第三方帳號只能綁定一個 STA 帳號。"
                    className="flex flex-col gap-4"
                >
                    <div className="flex flex-col gap-3 sm:flex-row">
                        {(["google", "discord"] as const).map((provider) => (
                            <Button
                                key={provider}
                                type="button"
                                variant="secondary"
                                size="base"
                                disabled={pending !== null}
                                onClick={() => bind(provider)}
                            >
                                {pending === provider
                                    ? "前往授權中…"
                                    : `綁定 ${provider === "google" ? "Google" : "Discord"}`}
                            </Button>
                        ))}
                    </div>
                    <StatusText tone="success">{notice}</StatusText>
                    <ErrorText>{bindError}</ErrorText>
                </Card>
            )}
        </AccountPage>
    );

    // /oauth renders outside the account shell, so it brings its own page frame.
    return temporary ? (
        <main className="mx-auto w-full max-w-2xl px-5 py-12 sm:px-6">{content}</main>
    ) : (
        content
    );
}
