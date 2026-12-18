"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { twMerge } from "tailwind-merge";
import { ArrowLeft, ChevronDown, Loader2, Lock, LogOut, ShieldAlert } from "lucide-react";
import Button from "../components/button";
import { Input } from "../components/input";
import { getCurrentAccount, logout, verifyAdminMfa } from "../lib/api/auth";
import { ApiError, type Account } from "../lib/api/types";
import { publicPath } from "../lib/public-path";
import { AdminContextProvider } from "./admin-context";
import { ErrorText } from "./admin-ui";

type Scope = "full" | "admissions";

type Status =
    | { name: "checking" }
    | { name: "signed-out" }
    | { name: "forbidden" }
    | { name: "mfa-required" }
    | { name: "rate-limited" }
    | { name: "error"; message: string }
    | { name: "ready"; account: Account; scope: Scope };

const ADMISSIONS_ONLY_PATH = "/admin/admissions";

const primaryFullNavItems = [
    { href: "/admin", label: "總覽" },
    { href: "/admin/admissions", label: "簡章管理" },
    { href: "/admin/admissions/contributions", label: "資料回報" }
];

const secondaryFullNavItems = [
    { href: "/admin/articles", label: "文章管理" },
    { href: "/admin/school-directory", label: "學校名錄" },
    { href: "/admin/policies", label: "條款維護" },
    { href: "/admin/advertising", label: "廣告中心" },
    { href: "/admin/verification", label: "身份驗證" },
    { href: "/admin/portfolios", label: "備審審核" },
    { href: "/admin/support", label: "客服單" },
    { href: "/admin/applications", label: "交叉查榜" },
    { href: "/admin/users", label: "使用者" },
    { href: "/admin/audit-log", label: "稽核紀錄" }
];

const admissionsOnlyNavItems = [
    { href: ADMISSIONS_ONLY_PATH, label: "簡章管理" },
    { href: "/admin/admissions/contributions", label: "資料回報" }
];

const logoIcon = publicPath("/logo.svg");

export default function AdminShell({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const router = useRouter();
    const [status, setStatus] = useState<Status>({ name: "checking" });
    const moreMenuRef = useRef<HTMLDetailsElement>(null);
    const [mfaCode, setMfaCode] = useState("");
    const [mfaInput, setMfaInput] = useState("");
    const [mfaSubmitting, setMfaSubmitting] = useState(false);
    const [mfaError, setMfaError] = useState<string | null>(null);

    // The 更多 menu is a native <details>; close it on any interaction outside
    // it, on Escape, and whenever the route changes.
    useEffect(() => {
        const closeMenu = () => moreMenuRef.current?.removeAttribute("open");
        const onPointerDown = (event: PointerEvent) => {
            if (!moreMenuRef.current?.contains(event.target as Node)) closeMenu();
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape" && moreMenuRef.current?.open) {
                closeMenu();
                moreMenuRef.current?.querySelector("summary")?.focus();
            }
        };
        document.addEventListener("pointerdown", onPointerDown);
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.removeEventListener("pointerdown", onPointerDown);
            document.removeEventListener("keydown", onKeyDown);
        };
    }, []);
    useEffect(() => {
        moreMenuRef.current?.removeAttribute("open");
    }, [pathname]);

    async function probe() {
        setStatus({ name: "checking" });
        let me;
        try {
            me = await getCurrentAccount();
        } catch {
            setStatus({ name: "signed-out" });
            return;
        }
        if (!me.is_admin && !me.can_manage_admissions) {
            setStatus({ name: "forbidden" });
            return;
        }
        if (!me.admin_mfa_verified) {
            setStatus({ name: "mfa-required" });
            return;
        }
        const scope: Scope = me.is_admin ? "full" : "admissions";
        setStatus({ name: "ready", account: me.account, scope });
    }

    useEffect(() => {
        // A single identity check is enough for the shell. Every protected
        // API still checks the role and MFA grant on the server.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void probe();
    }, [mfaCode]);

    useEffect(() => {
        if (
            status.name === "ready" &&
            status.scope === "admissions" &&
            !pathname.startsWith(ADMISSIONS_ONLY_PATH)
        ) {
            router.replace(ADMISSIONS_ONLY_PATH);
        }
    }, [pathname, router, status]);

    async function handleMfaSubmit(event: React.FormEvent) {
        event.preventDefault();
        setMfaSubmitting(true);
        setMfaError(null);
        try {
            await verifyAdminMfa(mfaInput.trim());
            setMfaCode(mfaInput.trim());
            setMfaInput("");
        } catch (cause) {
            setMfaError(cause instanceof ApiError ? cause.message : "驗證失敗，請稍後再試。");
        } finally {
            setMfaSubmitting(false);
        }
    }

    async function handleLogout() {
        try {
            await logout();
        } finally {
            window.location.href = "/login";
        }
    }

    if (status.name === "checking") {
        return (
            <CenteredMessage
                icon={<Loader2 aria-hidden className="size-8 animate-spin text-ink/40" />}
            >
                確認管理員權限中…
            </CenteredMessage>
        );
    }

    if (status.name === "signed-out") {
        return (
            <CenteredMessage icon={<ShieldAlert aria-hidden className="size-10 text-ink/40" />}>
                <p className="font-sans text-2xl font-medium text-ink">請先登入</p>
                <p className="mt-2 font-sans text-copy-muted">
                    管理後台需要以管理員帳號登入才能使用。
                </p>
                <Button asChild size="base" className="mt-6">
                    <Link href="/login">前往登入</Link>
                </Button>
            </CenteredMessage>
        );
    }

    if (status.name === "forbidden") {
        return (
            <CenteredMessage icon={<ShieldAlert aria-hidden className="size-10 text-ink/40" />}>
                <p className="font-sans text-2xl font-medium text-ink">沒有管理員權限</p>
                <p className="mt-2 font-sans text-copy-muted">這個帳號沒有管理後台的存取權限。</p>
                <Button asChild variant="secondary" size="base" className="mt-6">
                    <Link href="/">回到首頁</Link>
                </Button>
            </CenteredMessage>
        );
    }

    if (status.name === "rate-limited") {
        return (
            <CenteredMessage icon={<Lock aria-hidden className="size-10 text-ink/40" />}>
                <p className="font-sans text-2xl font-medium text-ink">驗證嘗試次數過多</p>
                <p className="mt-2 font-sans text-copy-muted">
                    管理員雙重驗證錯誤次數過多，帳號已暫時鎖定。請稍後再試。
                </p>
            </CenteredMessage>
        );
    }

    if (status.name === "error") {
        return (
            <CenteredMessage icon={<ShieldAlert aria-hidden className="size-10 text-ink/40" />}>
                <p className="font-sans text-2xl font-medium text-ink">發生錯誤</p>
                <p className="mt-2 font-sans text-copy-muted">{status.message}</p>
                <Button size="base" className="mt-6" onClick={() => void probe()}>
                    重新整理
                </Button>
            </CenteredMessage>
        );
    }

    if (status.name === "mfa-required") {
        return (
            <CenteredMessage icon={<Lock aria-hidden className="size-10 text-ink/40" />}>
                <p className="font-sans text-2xl font-medium text-ink">需要雙重驗證</p>
                <p className="mt-2 font-sans text-copy-muted">
                    請輸入驗證器 App 上的 6 位數代碼，驗證通過後短時間內不需要再次輸入。
                </p>
                <form onSubmit={handleMfaSubmit} className="mt-6 flex flex-col items-center gap-3">
                    <Input
                        aria-label="驗證碼"
                        className="w-40 text-center text-lg tracking-[0.3em]"
                        inputMode="numeric"
                        pattern="[0-9]{6}"
                        maxLength={6}
                        autoComplete="one-time-code"
                        value={mfaInput}
                        onChange={(e) => setMfaInput(e.target.value.replace(/\D/g, ""))}
                        required
                    />
                    {mfaError ? <ErrorText>{mfaError}</ErrorText> : null}
                    <Button
                        type="submit"
                        size="base"
                        disabled={mfaSubmitting || mfaInput.length !== 6}
                    >
                        {mfaSubmitting ? "驗證中…" : "驗證"}
                    </Button>
                </form>
            </CenteredMessage>
        );
    }

    const primaryNavItems = status.scope === "full" ? primaryFullNavItems : admissionsOnlyNavItems;
    const hasActiveSecondaryItem = secondaryFullNavItems.some((item) =>
        isNavItemActive(pathname, item.href)
    );

    return (
        <AdminContextProvider value={{ account: status.account, mfaCode }}>
            <div className="min-h-svh bg-surface">
                <header className="sticky top-0 z-50 w-full border-b border-ink/10 bg-surface/95 backdrop-blur-sm">
                    <div className="mx-auto flex max-w-screen-xl items-center justify-between gap-4 px-4 py-3 sm:px-6 sm:py-4 lg:px-16">
                        <Link href="/" className="flex min-w-0 items-center gap-3 pr-2">
                            <Image
                                src={logoIcon}
                                alt="S.T.A Logo"
                                width={32}
                                height={32}
                                className="shrink-0"
                            />
                            <span className="min-w-0 font-serif text-lg leading-tight font-normal tracking-[-0.02em] text-ink sm:text-2xl lg:text-brand lg:whitespace-nowrap">
                                <span>S.T.A</span>
                                <span className="mx-2 hidden sm:inline">|</span>
                                <span className="block sm:inline">管理後台</span>
                            </span>
                        </Link>

                        <div className="flex shrink-0 items-center gap-2 sm:gap-4">
                            <Link
                                href="/"
                                className="flex items-center gap-1 font-sans text-sm text-copy-muted transition-colors hover:text-ink sm:gap-1.5"
                            >
                                <ArrowLeft aria-hidden className="size-4" />
                                <span className="hidden sm:inline">回到前台</span>
                                <span className="sm:hidden">前台</span>
                            </Link>
                            <span className="hidden max-w-32 truncate border-l border-ink/15 pl-4 font-sans text-sm text-copy-muted xl:inline">
                                {status.account.username}
                            </span>
                            <button
                                type="button"
                                onClick={handleLogout}
                                aria-label="登出"
                                className="rounded-[var(--radius-small)] p-1.5 text-copy-muted focus-ring transition-colors hover:bg-ink/5 hover:text-ink"
                            >
                                <LogOut aria-hidden className="size-4" />
                            </button>
                        </div>
                    </div>
                    <nav
                        aria-label="管理功能"
                        className="mx-auto flex max-w-screen-xl items-center gap-5 overflow-visible px-4 pb-3 sm:px-6 lg:px-16"
                    >
                        {primaryNavItems.map((item) => (
                            <Link
                                key={item.href}
                                href={item.href}
                                aria-current={
                                    isNavItemActive(pathname, item.href) ? "page" : undefined
                                }
                                className={twMerge(
                                    "shrink-0 border-b-2 border-transparent pb-1 font-sans text-sm transition-colors sm:text-base",
                                    isNavItemActive(pathname, item.href)
                                        ? "border-accent-green-strong text-ink"
                                        : "text-copy-muted hover:text-ink"
                                )}
                            >
                                {item.label}
                            </Link>
                        ))}
                        {status.scope === "full" ? (
                            <details ref={moreMenuRef} className="group relative shrink-0">
                                <summary
                                    className={twMerge(
                                        "flex cursor-pointer list-none items-center gap-1 border-b-2 border-transparent pb-1 font-sans text-sm transition-colors marker:hidden sm:text-base [&::-webkit-details-marker]:hidden",
                                        hasActiveSecondaryItem
                                            ? "border-accent-green-strong text-ink"
                                            : "text-copy-muted hover:text-ink"
                                    )}
                                >
                                    更多
                                    <ChevronDown
                                        aria-hidden
                                        className="size-4 transition-transform group-open:rotate-180"
                                    />
                                </summary>
                                <div className="absolute top-full left-0 z-50 mt-2 grid min-w-44 gap-1 rounded-[var(--radius-small)] border border-ink/10 bg-surface p-2 shadow-[var(--shadow-card)]">
                                    {secondaryFullNavItems.map((item) => (
                                        <Link
                                            key={item.href}
                                            href={item.href}
                                            onClick={() =>
                                                moreMenuRef.current?.removeAttribute("open")
                                            }
                                            aria-current={
                                                isNavItemActive(pathname, item.href)
                                                    ? "page"
                                                    : undefined
                                            }
                                            className={twMerge(
                                                "rounded-[var(--radius-small)] px-3 py-2 font-sans text-sm transition-colors",
                                                isNavItemActive(pathname, item.href)
                                                    ? "bg-accent-green font-medium text-ink"
                                                    : "text-copy-muted hover:bg-ink/5 hover:text-ink"
                                            )}
                                        >
                                            {item.label}
                                        </Link>
                                    ))}
                                </div>
                            </details>
                        ) : null}
                    </nav>
                </header>
                <main className="mx-auto flex min-h-[calc(100svh-5rem)] w-full max-w-screen-xl flex-1 flex-col px-5 py-8 sm:px-6 lg:px-16 lg:py-10">
                    {children}
                </main>
            </div>
        </AdminContextProvider>
    );
}

function isNavItemActive(pathname: string, href: string): boolean {
    return pathname === href || (href !== "/admin" && pathname.startsWith(`${href}/`));
}

function CenteredMessage({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
    return (
        <div className="flex min-h-svh flex-col items-center justify-center bg-surface px-6 text-center">
            {icon}
            <div className="mt-4">{children}</div>
        </div>
    );
}
