"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { ArrowLeft, MessageCircle } from "lucide-react";
import { twMerge } from "tailwind-merge";
import Button from "../components/button";
import ConfirmDialog from "../components/confirm-dialog";
import { Card } from "../components/card";
import { Input } from "../components/input";
import Notice from "../components/notice";
import { EmptyState, ErrorText, LoadingState } from "../components/status";
import { describeError } from "../lib/describe-error";
import { formatDateTime, formatNumericDate } from "../lib/format";
import { useCurrentAccount } from "../lib/current-account";
import { loginHref } from "../lib/routes";
import MentionTextarea from "./mention-textarea";
import { useAction } from "../lib/use-resource";
import {
    addPostReaction,
    createPost,
    createThread,
    listPosts,
    listSpaces,
    listThreads,
    removePostReaction,
    updateOwnPost,
    withdrawOwnPost,
    type ForumPost,
    type ForumSpace,
    type ForumThread
} from "../lib/api/forum";
import type { Account } from "../lib/api/types";

type View = { name: "threads" } | { name: "posts"; thread: ForumThread };

const reactionOptions = ["👍", "❤️", "🎉"];

export default function ForumView() {
    const account = useCurrentAccount().me?.account ?? null;
    const [space, setSpace] = useState<ForumSpace | null>(null);
    const [spaceError, setSpaceError] = useState<string | null>(null);
    const [view, setView] = useState<View>({ name: "threads" });

    useEffect(() => {
        let ignore = false;
        listSpaces()
            .then(({ data }) => {
                if (ignore) return;
                // Exactly one `global` space is guaranteed to exist (seeded by
                // migration 000013); that's the only entry point this page
                // exposes today, so jump straight into it instead of making
                // people pick from a list of one.
                const globalSpace =
                    data.find((candidate) => candidate.space_type === "global") ?? null;
                setSpace(globalSpace);
                if (!globalSpace) setSpaceError("目前沒有可用的討論空間。");
            })
            .catch((cause) => !ignore && setSpaceError(describeError(cause)));
        return () => {
            ignore = true;
        };
    }, []);

    if (spaceError) {
        return (
            <Card>
                <ErrorText>{spaceError}</ErrorText>
            </Card>
        );
    }
    if (!space) {
        return <LoadingState label="討論區載入中" />;
    }
    if (view.name === "posts") {
        return (
            <PostList
                account={account}
                thread={view.thread}
                onBack={() => setView({ name: "threads" })}
            />
        );
    }
    return (
        <ThreadList
            account={account}
            space={space}
            onOpenThread={(thread) => setView({ name: "posts", thread })}
        />
    );
}

function ThreadList({
    account,
    space,
    onOpenThread
}: {
    account: Account | null;
    space: ForumSpace;
    onOpenThread: (thread: ForumThread) => void;
}) {
    const [threads, setThreads] = useState<ForumThread[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [showForm, setShowForm] = useState(false);
    const [form, setForm] = useState({ title: "", body: "" });
    const { pending, error: actionError, run } = useAction();
    const submitting = pending !== null;

    useEffect(() => {
        let ignore = false;
        listThreads(space.id)
            .then(({ data }) => !ignore && setThreads(data))
            .catch((cause) => !ignore && setError(describeError(cause)));
        return () => {
            ignore = true;
        };
    }, [space.id]);

    function handleCreate(event: React.FormEvent) {
        event.preventDefault();
        void run(async () => {
            const { thread } = await createThread(space.id, form);
            setThreads((prev) => (prev ? [thread, ...prev] : [thread]));
            setForm({ title: "", body: "" });
            setShowForm(false);
        });
    }

    const canPost = account !== null && account.identity_status !== "temporary";

    return (
        <div className="flex flex-col gap-6">
            <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <h1 className="font-serif text-4xl tracking-[-0.04em] text-ink sm:text-5xl">
                        討論區
                    </h1>
                    <p className="mt-2 font-sans text-base text-copy-muted">
                        全站公開的討論空間，所有人都能瀏覽；完成身分驗證後才能發文與回覆。
                    </p>
                </div>
                {canPost ? (
                    <Button
                        size="base"
                        variant={showForm ? "secondary" : "primary"}
                        className="shrink-0 self-start whitespace-nowrap sm:self-auto"
                        onClick={() => setShowForm((v) => !v)}
                    >
                        {showForm ? "取消" : "發起討論"}
                    </Button>
                ) : null}
            </header>

            {account && !canPost ? (
                <Notice tone="warning">
                    你的帳號尚未完成身分驗證，暫時無法發文或回覆，僅能瀏覽。
                </Notice>
            ) : null}

            <ErrorText>{error ?? actionError}</ErrorText>

            {showForm ? (
                <Card>
                    <form className="flex flex-col gap-5" onSubmit={handleCreate}>
                        <Input
                            aria-label="標題"
                            placeholder="標題"
                            required
                            maxLength={300}
                            value={form.title}
                            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                        />
                        <MentionTextarea
                            aria-label="內容"
                            placeholder="內容（輸入 @ 可提及其他人）"
                            required
                            value={form.body}
                            onValueChange={(body) => setForm((f) => ({ ...f, body }))}
                        />
                        <Button
                            type="submit"
                            size="base"
                            disabled={submitting}
                            className="self-end"
                        >
                            {submitting ? "送出中…" : "送出討論"}
                        </Button>
                    </form>
                </Card>
            ) : null}

            {threads === null ? (
                <LoadingState />
            ) : threads.length === 0 ? (
                <EmptyState title="這裡還沒有討論串，當第一個發文的人吧！" />
            ) : (
                <ul className="divide-y divide-ink/10 overflow-hidden rounded-[var(--radius-panel)] border border-ink/10 bg-surface">
                    {threads.map((thread) => (
                        <li key={thread.id}>
                            <button
                                type="button"
                                onClick={() => onOpenThread(thread)}
                                className="flex w-full cursor-pointer items-start gap-3 px-5 py-4 text-left focus-ring transition-colors hover:bg-ink/5 sm:px-7"
                            >
                                <MessageCircle
                                    aria-hidden
                                    className="mt-0.5 size-5 shrink-0 text-copy-muted"
                                />
                                <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                                    <span className="min-w-0 font-sans text-base font-medium break-words text-ink">
                                        {thread.title}
                                    </span>
                                    <time
                                        dateTime={thread.updated_at}
                                        className="shrink-0 font-sans text-sm text-copy-muted"
                                    >
                                        最後更新：{formatNumericDate(thread.updated_at)}
                                    </time>
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

function PostList({
    account,
    thread,
    onBack
}: {
    account: Account | null;
    thread: ForumThread;
    onBack: () => void;
}) {
    const pathname = usePathname();
    const [posts, setPosts] = useState<ForumPost[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [reply, setReply] = useState("");
    const [replyTo, setReplyTo] = useState<ForumPost | null>(null);
    const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
    const [nextCursor, setNextCursor] = useState("");
    const composerID = useId();
    const canReply = Boolean(account && account.identity_status !== "temporary" && !thread.locked);
    const { pending, error: actionError, run } = useAction();

    useEffect(() => {
        let ignore = false;
        listPosts(thread.id)
            .then(({ data, next_cursor }) => {
                if (ignore) return;
                setPosts(data);
                setNextCursor(next_cursor);
            })
            .catch((cause) => !ignore && setError(describeError(cause)));
        return () => {
            ignore = true;
        };
    }, [thread.id]);

    function handleReply(event: React.FormEvent) {
        event.preventDefault();
        void run("reply", async () => {
            const { data } = await createPost(thread.id, reply, replyTo?.id);
            setPosts((prev) => [...(prev ?? []), data]);
            setReply("");
            setReplyTo(null);
        });
    }

    function replyToPost(post: ForumPost) {
        setReplyTo(post);
        document.getElementById(composerID)?.focus();
    }

    function handleEdit(event: React.FormEvent) {
        event.preventDefault();
        if (!editing) return;
        const { id, body } = editing;
        const text = body.trim();
        void run("edit", async () => {
            await updateOwnPost(id, text);
            setPosts((prev) => prev?.map((post) =>
                post.id === id
                    ? { ...post, body: text, edited: post.edited || post.body !== text }
                    : post
            ) ?? null);
            setEditing(null);
        });
    }

    function handleWithdraw(post: ForumPost) {
        void run("withdraw", async () => {
            await withdrawOwnPost(post.id);
            if (post.opening) {
                onBack();
                return;
            }
            setPosts((prev) => prev?.filter((item) => item.id !== post.id).map((item) =>
                item.reply_to_post_id === post.id ? { ...item, reply_excerpt: undefined } : item
            ) ?? null);
            setReplyTo((current) => current?.id === post.id ? null : current);
            setEditing((current) => current?.id === post.id ? null : current);
        });
    }

    function loadMore() {
        void run("more", async () => {
            const { data, next_cursor } = await listPosts(thread.id, nextCursor);
            setPosts((prev) => {
                const items = new Map((prev ?? []).map((post) => [post.id, post]));
                for (const post of data) {
                    if (!items.has(post.id)) items.set(post.id, post);
                }
                return Array.from(items.values()).sort((a, b) =>
                    a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
                );
            });
            setNextCursor(next_cursor);
        });
    }

    function toggleReaction(post: ForumPost, emoji: string) {
        if (!account) return;
        const current = post.reactions?.find((reaction) => reaction.emoji === emoji);
        void run(`${post.id}:${emoji}`, async () => {
            if (current?.mine) {
                await removePostReaction(post.id, emoji);
            } else {
                await addPostReaction(post.id, emoji);
            }
            setPosts((prev) =>
                prev
                    ? prev.map((item) =>
                          item.id === post.id ? updateReaction(item, emoji, !current?.mine) : item
                      )
                    : prev
            );
        });
    }

    return (
        <div className="flex flex-col gap-6">
            <button
                type="button"
                onClick={onBack}
                className="flex w-fit cursor-pointer items-center gap-2 font-sans text-sm text-copy-muted focus-ring hover:text-ink"
            >
                <ArrowLeft aria-hidden className="size-4" />
                回到討論串列表
            </button>
            <h1 className="font-sans text-3xl leading-tight font-medium break-words text-ink sm:text-4xl">
                {thread.title}
            </h1>

            <ErrorText>{error ?? actionError}</ErrorText>

            {posts === null ? (
                <LoadingState />
            ) : (
                <div className="flex flex-col gap-3">
                    {posts.map((post) => (
                        <Card key={post.id}>
                            {post.reply_to_post_id && (
                                <blockquote className="mb-3 line-clamp-2 border-l-2 border-ink/20 pl-3 font-sans text-sm break-words text-copy-muted">
                                    {posts.find((item) => item.id === post.reply_to_post_id)?.body.slice(0, 120)
                                        ?? post.reply_excerpt
                                        ?? "原貼文已無法查看"}
                                </blockquote>
                            )}
                            {editing?.id === post.id ? (
                                <form className="flex flex-col gap-2" onSubmit={handleEdit}>
                                    <MentionTextarea
                                        aria-label="編輯內容"
                                        required
                                        value={editing.body}
                                        onValueChange={(body) => setEditing({ id: post.id, body })}
                                    />
                                    <div className="flex justify-end gap-2">
                                        <Button type="button" variant="secondary" size="sm" disabled={pending !== null} onClick={() => setEditing(null)}>取消</Button>
                                        <Button type="submit" size="sm" disabled={pending !== null || !editing.body.trim()}>儲存</Button>
                                    </div>
                                </form>
                            ) : (
                                <p className="font-sans text-base break-words whitespace-pre-wrap text-ink">
                                    {post.body}
                                </p>
                            )}
                            <time
                                dateTime={post.created_at}
                                className="mt-3 block font-sans text-sm text-copy-muted"
                            >
                                {formatDateTime(post.created_at)}
                                {post.edited && " · 已編輯"}
                            </time>
                            <div className="mt-4 flex flex-wrap gap-2">
                                {reactionOptions
                                    .filter(
                                        (emoji) =>
                                            Boolean(account) ||
                                            post.reactions?.some(
                                                (reaction) => reaction.emoji === emoji
                                            )
                                    )
                                    .map((emoji) => {
                                        const reaction = post.reactions?.find(
                                            (item) => item.emoji === emoji
                                        );
                                        const reactionKey = `${post.id}:${emoji}`;
                                        return (
                                            <button
                                                key={emoji}
                                                type="button"
                                                disabled={!account || pending === reactionKey}
                                                aria-label={`${emoji} 反應`}
                                                aria-pressed={reaction?.mine ?? false}
                                                title={
                                                    account
                                                        ? `以 ${emoji} 反應`
                                                        : "登入後才能使用反應"
                                                }
                                                onClick={() => toggleReaction(post, emoji)}
                                                className={twMerge(
                                                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-sans text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                                                    reaction?.mine
                                                        ? "border-accent-green-strong bg-accent-green text-ink"
                                                        : "border-ink/10 bg-surface text-copy-muted hover:bg-ink/5"
                                                )}
                                            >
                                                <span aria-hidden>{emoji}</span>
                                                <span>{reaction?.count ?? 0}</span>
                                            </button>
                                        );
                                    })}
                            </div>
                            {(canReply || post.mine) && (
                                <div className="mt-3 flex flex-wrap gap-2">
                                    {canReply && (
                                        <Button type="button" variant="secondary" size="sm" disabled={pending !== null} onClick={() => replyToPost(post)}>回覆</Button>
                                    )}
                                    {post.mine && (
                                        <>
                                            {canReply && <Button type="button" variant="secondary" size="sm" disabled={pending !== null} onClick={() => setEditing({ id: post.id, body: post.body })}>編輯</Button>}
                                            <ConfirmDialog
                                                trigger={<Button type="button" variant="secondary" size="sm" disabled={pending !== null}>收回</Button>}
                                                title={post.opening ? "收回討論串？" : "收回貼文？"}
                                                description={post.opening ? "整個討論串與其中的回覆將從公開列表移除。" : "這則貼文將從討論串移除。"}
                                                confirmLabel="確認收回"
                                                onConfirm={() => handleWithdraw(post)}
                                            />
                                        </>
                                    )}
                                </div>
                            )}
                        </Card>
                    ))}
                    {nextCursor && (
                        <Button type="button" variant="secondary" disabled={pending !== null} onClick={loadMore}>
                            載入更多貼文
                        </Button>
                    )}
                </div>
            )}

            {canReply ? (
                <form className="flex flex-col gap-3" onSubmit={handleReply}>
                    {replyTo && (
                        <div className="flex items-center gap-2">
                            <p className="min-w-0 flex-1 truncate font-sans text-sm text-copy-muted">回覆「{replyTo.body}」</p>
                            <Button type="button" variant="secondary" size="sm" disabled={pending !== null} onClick={() => setReplyTo(null)}>取消指定回覆</Button>
                        </div>
                    )}
                    <MentionTextarea
                        id={composerID}
                        aria-label="回覆內容"
                        className="min-h-24"
                        placeholder="回覆這則討論…（輸入 @ 可提及其他人）"
                        required
                        value={reply}
                        onValueChange={setReply}
                    />
                    <Button
                        type="submit"
                        size="base"
                        disabled={pending !== null || !reply.trim()}
                        className="self-end"
                    >
                        {pending === "reply" ? "送出中…" : "回覆"}
                    </Button>
                </form>
            ) : thread.locked ? (
                <Notice tone="warning">這個討論串已鎖定。</Notice>
            ) : account ? (
                <Notice tone="warning">你的帳號尚未完成身分驗證，暫時無法回覆討論。</Notice>
            ) : (
                <p className="font-sans text-sm text-copy-muted">
                    <Link href={loginHref(pathname)} className="underline">
                        登入
                    </Link>{" "}
                    後才能回覆討論。
                </p>
            )}
        </div>
    );
}

function updateReaction(post: ForumPost, emoji: string, mine: boolean): ForumPost {
    const reactions = [...(post.reactions ?? [])];
    const index = reactions.findIndex((reaction) => reaction.emoji === emoji);

    if (mine) {
        if (index === -1) {
            reactions.push({ emoji, count: 1, mine: true });
        } else {
            reactions[index] = {
                ...reactions[index],
                count: reactions[index].count + 1,
                mine: true
            };
        }
    } else if (index !== -1) {
        if (reactions[index].count <= 1) {
            reactions.splice(index, 1);
        } else {
            reactions[index] = {
                ...reactions[index],
                count: reactions[index].count - 1,
                mine: false
            };
        }
    }

    return { ...post, reactions };
}
