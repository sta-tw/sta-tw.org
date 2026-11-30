"use client";

import { useEffect, useState } from "react";
import { Archive, ChevronDown, ChevronUp, Lock, Trash2, Unlock } from "lucide-react";
import Button from "../../components/button";
import {
    adminListForumPosts,
    adminListForumThreads,
    archiveForumPost,
    archiveForumThread,
    deleteForumPost,
    deleteForumThread,
    lockForumThread,
    unlockForumThread,
    type AdminForumPost,
    type AdminForumThread,
    type ForumPostStatus,
    type ForumThreadStatus
} from "../../lib/api/admin";
import { useAdmin } from "../admin-context";
import {
    AdminPageHeader,
    AdminPanel,
    Badge,
    type BadgeTone,
    ConfirmDialog,
    describeError,
    EmptyState,
    ErrorText,
    formatDate,
    LoadingState
} from "../admin-ui";

const threadStatusLabel: Record<ForumThreadStatus, string> = {
    published: "公開中",
    locked: "已關閉回覆",
    hidden: "已隱藏",
    removed: "已刪除",
    archived: "已封存"
};

const threadStatusTone: Record<ForumThreadStatus, BadgeTone> = {
    published: "positive",
    locked: "warning",
    hidden: "neutral",
    removed: "negative",
    archived: "warning"
};

const postStatusLabel: Record<ForumPostStatus, string> = {
    published: "公開中",
    hidden: "已隱藏",
    removed: "已刪除",
    archived: "已封存"
};

function PostRow({
    post,
    mfaCode,
    onChanged
}: {
    post: AdminForumPost;
    mfaCode: string;
    onChanged: (postId: string, status: ForumPostStatus) => void;
}) {
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const actionable = post.status === "published";

    async function confirmDelete() {
        setPending(true);
        setError(null);
        try {
            await deleteForumPost(post.id, mfaCode || undefined);
            setConfirmOpen(false);
            onChanged(post.id, "removed");
        } catch (cause) {
            setError(describeError(cause));
        } finally {
            setPending(false);
        }
    }

    async function confirmArchive() {
        setPending(true);
        setError(null);
        try {
            await archiveForumPost(post.id, mfaCode || undefined);
            setArchiveConfirmOpen(false);
            onChanged(post.id, "archived");
        } catch (cause) {
            setError(describeError(cause));
        } finally {
            setPending(false);
        }
    }

    return (
        <div className="flex flex-col gap-2 rounded-[var(--radius-control)] bg-ink/[0.03] p-4 font-sans text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 font-medium break-words text-ink">
                    {post.author_username}
                </span>
                <span className="flex flex-wrap items-center gap-2 text-copy-muted">
                    {formatDate(post.created_at)}
                    {post.status !== "published" && (
                        <Badge tone={post.status === "archived" ? "warning" : "negative"}>
                            {postStatusLabel[post.status]}
                        </Badge>
                    )}
                </span>
            </div>
            <p className="break-words whitespace-pre-wrap text-ink">{post.body}</p>
            {error && <ErrorText>{error}</ErrorText>}
            {actionable && (
                <div className="mt-1 flex flex-wrap items-center gap-3">
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="gap-1.5 whitespace-nowrap"
                        onClick={() => setArchiveConfirmOpen(true)}
                    >
                        <Archive className="size-4" aria-hidden />
                        封存
                    </Button>
                    <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        className="gap-1.5 whitespace-nowrap"
                        onClick={() => setConfirmOpen(true)}
                    >
                        <Trash2 className="size-4" aria-hidden />
                        刪除這則回覆
                    </Button>
                </div>
            )}
            <ConfirmDialog
                open={confirmOpen}
                onOpenChange={setConfirmOpen}
                title="刪除這則回覆？"
                description={`「${post.author_username}」的這則回覆將從論壇上移除，使用者將看不到內容。`}
                confirmLabel="刪除"
                pending={pending}
                onConfirm={() => void confirmDelete()}
            />
            <ConfirmDialog
                open={archiveConfirmOpen}
                onOpenChange={setArchiveConfirmOpen}
                title="封存這則回覆？"
                description="內容會從公開論壇移除，僅管理員看得到，之後無法透過介面復原為公開狀態。"
                confirmLabel="封存"
                pending={pending}
                onConfirm={() => void confirmArchive()}
            />
        </div>
    );
}

function ThreadRow({
    thread,
    mfaCode,
    onChanged
}: {
    thread: AdminForumThread;
    mfaCode: string;
    onChanged: () => void;
}) {
    const [expanded, setExpanded] = useState(false);
    const [posts, setPosts] = useState<AdminForumPost[] | null>(null);
    const [postsError, setPostsError] = useState<string | null>(null);
    const [postsLoading, setPostsLoading] = useState(false);
    const [actionPending, setActionPending] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
    const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);

    async function toggle() {
        if (expanded) {
            setExpanded(false);
            return;
        }
        setExpanded(true);
        if (posts) return;
        setPostsLoading(true);
        setPostsError(null);
        try {
            const response = await adminListForumPosts(thread.id, mfaCode || undefined);
            setPosts(response.data);
        } catch (cause) {
            setPostsError(describeError(cause));
        } finally {
            setPostsLoading(false);
        }
    }

    async function toggleLock() {
        setActionPending(true);
        setActionError(null);
        try {
            if (thread.status === "locked") {
                await unlockForumThread(thread.id, mfaCode || undefined);
            } else {
                await lockForumThread(thread.id, mfaCode || undefined);
            }
            onChanged();
        } catch (cause) {
            setActionError(describeError(cause));
        } finally {
            setActionPending(false);
        }
    }

    async function confirmDeleteThread() {
        setActionPending(true);
        setActionError(null);
        try {
            await deleteForumThread(thread.id, mfaCode || undefined);
            setDeleteConfirmOpen(false);
            onChanged();
        } catch (cause) {
            setActionError(describeError(cause));
        } finally {
            setActionPending(false);
        }
    }

    async function confirmArchiveThread() {
        setActionPending(true);
        setActionError(null);
        try {
            await archiveForumThread(thread.id, mfaCode || undefined);
            setArchiveConfirmOpen(false);
            onChanged();
        } catch (cause) {
            setActionError(describeError(cause));
        } finally {
            setActionPending(false);
        }
    }

    const removed = thread.status === "removed";
    const archived = thread.status === "archived";
    const locked = thread.status === "locked";

    return (
        <AdminPanel className="p-0">
            <div className="flex flex-col gap-4 p-4 sm:p-5 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <h2 className="min-w-0 font-sans text-lg font-medium break-words text-ink">
                            {thread.title}
                        </h2>
                        <Badge tone={threadStatusTone[thread.status]}>
                            {threadStatusLabel[thread.status]}
                        </Badge>
                    </div>
                    <p className="mt-1 font-sans text-sm text-copy-muted">
                        發文者：{thread.author_username}・{formatDate(thread.created_at)}
                    </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-3">
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="gap-1.5 whitespace-nowrap"
                        aria-expanded={expanded}
                        onClick={toggle}
                    >
                        查看內容
                        {expanded ? (
                            <ChevronUp className="size-4" aria-hidden />
                        ) : (
                            <ChevronDown className="size-4" aria-hidden />
                        )}
                    </Button>
                    {!removed && !archived && (
                        <>
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                className="gap-1.5 whitespace-nowrap"
                                disabled={actionPending}
                                onClick={() => void toggleLock()}
                            >
                                {locked ? (
                                    <>
                                        <Unlock className="size-4" aria-hidden />
                                        重新開放回覆
                                    </>
                                ) : (
                                    <>
                                        <Lock className="size-4" aria-hidden />
                                        關閉回覆
                                    </>
                                )}
                            </Button>
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                className="gap-1.5 whitespace-nowrap"
                                onClick={() => setArchiveConfirmOpen(true)}
                            >
                                <Archive className="size-4" aria-hidden />
                                封存
                            </Button>
                            <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                className="gap-1.5 whitespace-nowrap"
                                onClick={() => setDeleteConfirmOpen(true)}
                            >
                                <Trash2 className="size-4" aria-hidden />
                                刪除討論串
                            </Button>
                        </>
                    )}
                </div>
            </div>

            {actionError && (
                <div className="px-4 pb-4 sm:px-5">
                    <ErrorText>{actionError}</ErrorText>
                </div>
            )}

            {expanded && (
                <div className="border-t border-ink/10 p-4 sm:p-5">
                    {postsLoading ? (
                        <LoadingState />
                    ) : postsError ? (
                        <ErrorText>{postsError}</ErrorText>
                    ) : (posts ?? []).length === 0 ? (
                        <EmptyState label="這則討論串還沒有回覆。" />
                    ) : (
                        <div className="flex flex-col gap-3">
                            {(posts ?? []).map((post) => (
                                <PostRow
                                    key={post.id}
                                    post={post}
                                    mfaCode={mfaCode}
                                    onChanged={(postId, status) =>
                                        setPosts((prev) =>
                                            prev
                                                ? prev.map((p) =>
                                                      p.id === postId ? { ...p, status } : p
                                                  )
                                                : prev
                                        )
                                    }
                                />
                            ))}
                        </div>
                    )}
                </div>
            )}

            <ConfirmDialog
                open={deleteConfirmOpen}
                onOpenChange={setDeleteConfirmOpen}
                title="刪除這個討論串？"
                description={`「${thread.title}」整串討論（含所有回覆）將從論壇上移除，使用者將看不到內容。`}
                confirmLabel="刪除"
                pending={actionPending}
                onConfirm={() => void confirmDeleteThread()}
            />
            <ConfirmDialog
                open={archiveConfirmOpen}
                onOpenChange={setArchiveConfirmOpen}
                title="封存這個討論串？"
                description={`「${thread.title}」整串討論會從公開論壇移除，僅管理員看得到，之後無法透過介面復原為公開狀態。`}
                confirmLabel="封存"
                pending={actionPending}
                onConfirm={() => void confirmArchiveThread()}
            />
        </AdminPanel>
    );
}

export default function ForumModerationView() {
    const { mfaCode } = useAdmin();
    const [threads, setThreads] = useState<AdminForumThread[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    async function load() {
        setLoading(true);
        setError(null);
        try {
            const response = await adminListForumThreads(undefined, mfaCode || undefined);
            setThreads(response.data);
        } catch (cause) {
            setError(describeError(cause));
        } finally {
            setLoading(false);
        }
    }

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mfaCode]);

    return (
        <div className="flex flex-col gap-6 sm:gap-8">
            <AdminPageHeader
                group="內容審核"
                title="論壇管理"
                description="發文與回覆已限制為通過身分驗證的帳號，每則討論串與回覆都記錄了發文者帳號，方便追查不當言論。「關閉回覆」會保留討論串內容但停止接受新回覆；「刪除」會把內容從公開論壇上移除；「封存」同樣會下架內容，僅管理員看得到，且無法透過介面復原。"
            />

            {error && <ErrorText>{error}</ErrorText>}
            {loading && !threads ? (
                <LoadingState />
            ) : (threads ?? []).length === 0 ? (
                <AdminPanel>
                    <EmptyState label="目前還沒有任何討論串。" />
                </AdminPanel>
            ) : (
                <div className="flex flex-col gap-3">
                    {(threads ?? []).map((thread) => (
                        <ThreadRow
                            key={thread.id}
                            thread={thread}
                            mfaCode={mfaCode || ""}
                            onChanged={load}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}
