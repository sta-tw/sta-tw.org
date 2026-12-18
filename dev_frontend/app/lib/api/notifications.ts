import { apiFetch } from "./client";

export interface Notification {
    id: string;
    kind: string;
    title: string;
    body: string;
    read_at?: string;
    created_at: string;
}

/** GET /api/v1/notifications — newest first, keyset paginated (limit 1–100,
 * default 50). An empty next_cursor means there are no more pages. */
export function listNotifications(
    options: { limit?: number; cursor?: string; signal?: AbortSignal } = {}
) {
    return apiFetch<{ data: Notification[]; next_cursor: string }>("/api/v1/notifications", {
        query: { limit: options.limit, cursor: options.cursor || undefined },
        signal: options.signal
    });
}

/** POST /api/v1/notifications/{notificationID}/read — 204. */
export function markNotificationRead(notificationID: string) {
    return apiFetch<void>(`/api/v1/notifications/${encodeURIComponent(notificationID)}/read`, {
        method: "POST"
    });
}

/** POST /api/v1/notifications/read-all */
export function markAllNotificationsRead() {
    return apiFetch<{ marked_read: number }>("/api/v1/notifications/read-all", {
        method: "POST"
    });
}

export type NotificationGroup = "personal" | "interaction";

export interface NotificationKind {
    kind: string;
    group: NotificationGroup;
    label: string;
    /** On for a new account and after 恢復預設值 (matches the backend). */
    defaultEnabled: boolean;
}

/** Every kind users can toggle — the backend's whitelist for PUT
 * /notifications/preferences (unknown keys are rejected). */
export const NOTIFICATION_KINDS: readonly NotificationKind[] = [
    {
        kind: "verification_open",
        group: "personal",
        label: "下一屆特選生身分開放申請",
        defaultEnabled: false
    },
    {
        kind: "saved_program_schedule",
        group: "personal",
        label: "已儲存的簡章校系開放／截止報名",
        defaultEnabled: false
    },
    {
        kind: "willingness",
        group: "personal",
        label: "交叉查榜填寫、錄取通知",
        defaultEnabled: true
    },
    { kind: "support", group: "personal", label: "客服回覆", defaultEnabled: true },
    {
        kind: "content_review",
        group: "personal",
        label: "文章與備審的審核結果",
        defaultEnabled: true
    },
    {
        kind: "portfolio_views",
        group: "interaction",
        label: "你的交換／公開備審達到 100、500 及 1000 次瀏覽",
        defaultEnabled: false
    },
    {
        kind: "portfolio_likes",
        group: "interaction",
        label: "有人按讚你的交換／公開備審",
        defaultEnabled: false
    },
    {
        kind: "experience_views",
        group: "interaction",
        label: "你的文章達到 100、500 及 1000 次瀏覽",
        defaultEnabled: false
    },
    {
        kind: "experience_reactions",
        group: "interaction",
        label: "有人按讚你的文章",
        defaultEnabled: false
    },
    {
        kind: "forum_replies",
        group: "interaction",
        label: "有人在你的論壇貼文留言",
        defaultEnabled: true
    },
    {
        kind: "forum_mentions",
        group: "interaction",
        label: "有人在論壇提及你",
        defaultEnabled: true
    }
];

/** Short badge text for a notification in the list. */
const KIND_BADGES: Record<string, string> = {
    verification_open: "身分申請",
    saved_program_schedule: "校系報名",
    willingness: "交叉查榜",
    support: "客服回覆",
    content_review: "審核結果",
    portfolio_views: "備審瀏覽",
    portfolio_likes: "備審按讚",
    experience_views: "文章瀏覽",
    experience_reactions: "文章按讚",
    forum_replies: "論壇留言",
    forum_mentions: "論壇提及"
};

export const notificationKindLabel = (kind: string) => KIND_BADGES[kind] ?? "系統通知";

export type NotificationChannel = "email" | "discord";

/** What PUT /notifications/preferences accepts. */
export interface NotificationPreferences {
    /** Where notifications are sent besides the site itself. Discord DMs come
     * from the 特選群 bot and need a linked Discord account. */
    channels: Record<NotificationChannel, boolean>;
    /** Per-kind on/off; the backend fills every kind in its responses. */
    kinds: Record<string, boolean>;
}

/** What GET/PUT /notifications/preferences return. */
export interface NotificationPreferencesResponse extends NotificationPreferences {
    /** Read-only: whether a Discord account is linked (with a stored ID). */
    discord_linked: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
    channels: { email: true, discord: false },
    kinds: Object.fromEntries(NOTIFICATION_KINDS.map((item) => [item.kind, item.defaultEnabled]))
};

/** GET /api/v1/notifications/preferences */
export function getNotificationPreferences(options?: { signal?: AbortSignal }) {
    return apiFetch<{ data: NotificationPreferencesResponse }>(
        "/api/v1/notifications/preferences",
        { signal: options?.signal }
    );
}

/** PUT /api/v1/notifications/preferences — 400 discord_not_linked when
 * turning Discord on without a linked account; 400 invalid_preferences for
 * an unknown kind. */
export function updateNotificationPreferences(input: NotificationPreferences) {
    return apiFetch<{ data: NotificationPreferencesResponse }>(
        "/api/v1/notifications/preferences",
        { method: "PUT", body: { channels: input.channels, kinds: input.kinds } }
    );
}
