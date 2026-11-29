"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import {
    Award,
    CalendarPlus,
    CalendarSearch,
    CircleCheck,
    CircleX,
    ClipboardPenLine,
    Download,
    ExternalLink,
    Globe2
} from "lucide-react";
import Checkbox from "./checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";
import type { Brochure, BrochureFact, BrochureTimelineItem } from "../lib/brochure-types";
import type { ExternalLinkPreview } from "../lib/link-previews";
import {
    createCalendarEvents,
    getCalendarStatus,
    removeCalendarEvent,
    startCalendarLink,
    type CalendarEventInput
} from "../lib/api/calendar";
import {
    getPublishedBrochureDownloadURL,
    getPublishedBrochurePreviewURL,
    listPublishedBrochures,
    type BrochureDocument
} from "../lib/api/admissions";
import { ApiError } from "../lib/api/types";
import { displayHistoricalStatistic } from "../lib/admissions-brochures";

// A pending batch survives the redirect to Google and back (the page fully
// reloads on that round trip, so React state can't carry it) — stashed here
// right before navigating away, consumed once by the oauth=success effect
// below.
const PENDING_CALENDAR_EVENTS_KEY = "sta-pending-calendar-events";

function stashPendingCalendarEvents(events: CalendarEventInput[]) {
    try {
        sessionStorage.setItem(PENDING_CALENDAR_EVENTS_KEY, JSON.stringify(events));
    } catch {
        // Storage can throw in a private window with blocked site data —
        // the user just has to click the button again after linking, so
        // this is a convenience, not a correctness requirement.
    }
}

function takePendingCalendarEvents(): CalendarEventInput[] | null {
    try {
        const raw = sessionStorage.getItem(PENDING_CALENDAR_EVENTS_KEY);
        sessionStorage.removeItem(PENDING_CALENDAR_EVENTS_KEY);
        return raw ? (JSON.parse(raw) as CalendarEventInput[]) : null;
    } catch {
        return null;
    }
}

type BrochureDetailTabsProps = {
    brochure: Brochure;
    externalLinkPreviews: ExternalLinkPreview[];
    downloadUrl?: string;
    previewUrl?: string;
    schoolCode: string;
    /** Current/應屆 admission cycle's academic year — excluded from the
     * "歷史簡章下載" list below, since that year's brochure is already the
     * main 簡章下載 button above; "歷史" means prior cycles only. */
    currentAcademicYear: number;
    /** Extra pills appended to the download/preview row (e.g. the program
     * page's "我對此學系有興趣" toggle). */
    actions?: ReactNode;
};

const tabs = [
    { value: "overview", label: "招生資訊" },
    { value: "about", label: "關於學系" },
    { value: "registration", label: "報名資訊" },
    { value: "history", label: "歷年招生資料" }
];

export default function BrochureDetailTabs({
    brochure,
    externalLinkPreviews,
    downloadUrl,
    previewUrl,
    schoolCode,
    currentAcademicYear,
    actions
}: BrochureDetailTabsProps) {
    const [activeTab, setActiveTab] = useState("overview");

    useEffect(() => {
        const requestedTab = new URLSearchParams(window.location.search).get("tab");
        if (requestedTab && tabs.some((tab) => tab.value === requestedTab)) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setActiveTab(requestedTab);
        }
    }, []);

    return (
        <Tabs value={activeTab} onValueChange={setActiveTab} className="mt-7 sm:mt-9">
            <TabsList aria-label="簡章內容">
                {tabs.map((tab) => (
                    <TabsTrigger key={tab.value} value={tab.value}>
                        {tab.label}
                    </TabsTrigger>
                ))}
            </TabsList>

            <div className="mt-4 flex flex-wrap gap-2 sm:mt-5">
                {downloadUrl ? (
                    <a
                        href={downloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full bg-accent-yellow/75 px-3 font-sans text-sm font-medium whitespace-nowrap text-ink focus-ring transition-colors hover:bg-accent-yellow"
                    >
                        <Download aria-hidden className="h-4 w-4 shrink-0" />
                        簡章下載
                    </a>
                ) : (
                    <button
                        type="button"
                        disabled
                        title="目前沒有已上架的簡章檔案"
                        className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full bg-ink/10 px-3 font-sans text-sm font-medium whitespace-nowrap text-ink/50"
                    >
                        <Download aria-hidden className="h-4 w-4 shrink-0" />
                        尚未提供下載
                    </button>
                )}
                {previewUrl ? (
                    <a
                        href={previewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full border border-ink/15 bg-surface px-3 font-sans text-sm font-medium whitespace-nowrap text-ink focus-ring transition-colors hover:bg-ink/5"
                    >
                        <ExternalLink aria-hidden className="h-4 w-4 shrink-0" />
                        簡章預覽
                    </a>
                ) : null}
                {actions}
            </div>

            <TabsContent value="overview">
                <OverviewTab brochure={brochure} />
            </TabsContent>
            <TabsContent value="about">
                <ExternalLinksTab previews={externalLinkPreviews} />
            </TabsContent>
            <TabsContent value="registration">
                <RegistrationTab brochure={brochure} />
            </TabsContent>
            <TabsContent value="history">
                <HistoryTab
                    brochure={brochure}
                    schoolCode={schoolCode}
                    currentAcademicYear={currentAcademicYear}
                />
            </TabsContent>
        </Tabs>
    );
}

function OverviewTab({ brochure }: Pick<BrochureDetailTabsProps, "brochure">) {
    return (
        <div className="mt-8 space-y-7 sm:mt-10 sm:space-y-8">
            <dl className="flex flex-wrap gap-x-8 gap-y-4 sm:gap-x-10">
                {brochure.facts.map((fact) => (
                    <Fact key={fact.label} {...fact} compact />
                ))}
            </dl>
            <dl className="space-y-5 sm:space-y-6">
                <Fact label="考試項目" value={brochure.examFormat} />
                <Fact label="報名費用" value={brochure.fee} />
                <Fact
                    label="報名時程"
                    value={
                        <>
                            詳見「報名資訊」頁面
                            <span className="sm:hidden">，手機版介面請右滑</span>
                        </>
                    }
                />
            </dl>
        </div>
    );
}

function ExternalLinksTab({ previews }: { previews: ExternalLinkPreview[] }) {
    if (previews.length === 0) {
        return (
            <div className="mt-8 rounded-[var(--radius-panel)] border border-dashed border-ink/20 bg-surface/55 px-5 py-10 text-center sm:mt-10">
                <p className="font-sans text-base text-ink/65">目前沒有可用的相關連結。</p>
            </div>
        );
    }

    return (
        <div className="mt-8 flex flex-col gap-6 sm:mt-10">
            <ul className="space-y-4 sm:space-y-5">
                {previews.map((preview) => (
                    <li key={preview.url}>
                        <a
                            href={preview.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="group grid overflow-hidden rounded-[var(--radius-panel)] border border-ink/10 bg-surface/80 focus-ring transition-[border-color,box-shadow,transform] hover:-translate-y-0.5 hover:border-ink/25 hover:shadow-[var(--shadow-card)] sm:grid-cols-[14rem_minmax(0,1fr)]"
                        >
                            <PreviewThumbnail
                                key={`${preview.url}:${preview.imageUrl ?? ""}`}
                                imageUrl={preview.imageUrl}
                                imageIsIcon={preview.imageIsIcon}
                            />
                            <div className="min-w-0 p-5 sm:p-6">
                                <p className="font-sans text-sm text-ink/55">{preview.siteName}</p>
                                <h2 className="mt-2 flex items-start gap-2 font-sans text-xl leading-snug font-medium text-ink sm:text-2xl">
                                    <span>{preview.title}</span>
                                    <ExternalLink
                                        aria-hidden
                                        className="mt-1 h-4 w-4 shrink-0 text-ink/55"
                                    />
                                </h2>
                            </div>
                        </a>
                    </li>
                ))}
            </ul>
        </div>
    );
}

function PreviewThumbnail({ imageUrl, imageIsIcon }: { imageUrl?: string; imageIsIcon?: boolean }) {
    const [imageFailed, setImageFailed] = useState(false);

    return (
        <div className="relative min-h-40 bg-accent-green/60 sm:min-h-full">
            {imageUrl && !imageFailed ? (
                <Image
                    src={imageUrl}
                    alt=""
                    fill
                    sizes="(min-width: 640px) 224px, 100vw"
                    unoptimized
                    referrerPolicy="no-referrer"
                    className={imageIsIcon ? "object-contain p-8" : "object-cover"}
                    onError={() => setImageFailed(true)}
                />
            ) : (
                <div className="absolute inset-0 flex items-center justify-center text-ink/30">
                    <Globe2 aria-hidden className="h-12 w-12" />
                </div>
            )}
        </div>
    );
}

function RegistrationTab({ brochure }: Pick<BrochureDetailTabsProps, "brochure">) {
    const items = brochure.registrationTimeline;
    const [checked, setChecked] = useState<Record<string, boolean>>({});
    const [busy, setBusy] = useState(false);
    const [calendarAdded, setCalendarAdded] = useState(false);
    const [feedback, setFeedback] = useState<{
        tone: "success" | "error" | "info";
        text: string;
    } | null>(null);
    const calendarAddedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Which of this programme's timeline items already have a Google
    // Calendar event on file for this account — drives "已加入 / 移除"
    // instead of the add checkbox for items already there.
    const [linkedItemIds, setLinkedItemIds] = useState<Set<string>>(new Set());
    const [removingId, setRemovingId] = useState<string | null>(null);
    const temporalStates = useMemo(() => computeTimelineTemporalStates(items), [items]);

    useEffect(() => {
        return () => {
            if (calendarAddedTimerRef.current) {
                clearTimeout(calendarAddedTimerRef.current);
            }
        };
    }, []);

    function showCalendarAddedState() {
        setCalendarAdded(true);
        if (calendarAddedTimerRef.current) {
            clearTimeout(calendarAddedTimerRef.current);
        }
        calendarAddedTimerRef.current = setTimeout(() => {
            setCalendarAdded(false);
            calendarAddedTimerRef.current = null;
        }, 3000);
    }

    function externalId(item: BrochureTimelineItem) {
        return `${brochure.slug}:${item.id}`;
    }

    function refreshLinkedStatus() {
        getCalendarStatus()
            .then((status) => {
                const prefix = `${brochure.slug}:`;
                const linked = (status.linked_event_ids ?? [])
                    .filter((id) => id.startsWith(prefix))
                    .map((id) => id.slice(prefix.length));
                setLinkedItemIds(new Set(linked));
            })
            .catch(() => {
                // Not logged in, or the check failed — just leave nothing
                // marked as linked; the add flow's own 401/428 handling
                // covers those cases when the visitor actually tries to add.
            });
    }

    // Deferred a tick, same reasoning as the oauth=success effect below:
    // setState inside refreshLinkedStatus's .then() must not run synchronously
    // within this effect's own commit.
    useEffect(() => {
        void Promise.resolve().then(refreshLinkedStatus);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [brochure.slug]);

    function toggle(id: string) {
        setChecked((prev) => ({ ...prev, [id]: !prev[id] }));
    }

    function buildEvents(): CalendarEventInput[] {
        const checkedIds = Object.keys(checked).filter((id) => checked[id]);
        const selected = items.filter(
            (item) =>
                !linkedItemIds.has(item.id) &&
                (checkedIds.length > 0 ? checkedIds.includes(item.id) : true) &&
                item.isoStart
        );
        const details = `${brochure.university} ${brochure.department}\n${brochure.externalLinks[0]?.url ?? ""}`;
        return selected.flatMap((item) => {
            const start = item.isoStart;
            if (!start) return [];
            return [
                {
                    title: `${brochure.university} ${brochure.department} - ${item.title}`,
                    iso_start: start,
                    iso_end: item.isoEnd ?? start,
                    details,
                    external_id: externalId(item)
                }
            ];
        });
    }

    async function submitEvents(events: CalendarEventInput[]) {
        setBusy(true);
        setFeedback(null);
        try {
            const result = await createCalendarEvents(events);
            setFeedback({
                tone: "success",
                text: `已新增 ${result.created} 筆到你的 Google 日曆。`
            });
            if (result.created > 0) {
                showCalendarAddedState();
            } else {
                setCalendarAdded(false);
            }
            if (result.created === events.length) {
                const prefix = `${brochure.slug}:`;
                setLinkedItemIds((prev) => {
                    const next = new Set(prev);
                    for (const event of events) {
                        if (event.external_id?.startsWith(prefix)) {
                            next.add(event.external_id.slice(prefix.length));
                        }
                    }
                    return next;
                });
            } else {
                // A partial batch: we don't know which ones actually landed,
                // so re-fetch the real state from the server instead of
                // guessing at it.
                refreshLinkedStatus();
            }
        } catch (cause) {
            if (cause instanceof ApiError && cause.status === 401) {
                setFeedback({
                    tone: "info",
                    text: "請先登入 S.T.A 帳號，才能使用「新增至日曆」。"
                });
                return;
            }
            if (cause instanceof ApiError && cause.status === 428) {
                stashPendingCalendarEvents(events);
                try {
                    const returnTo = `${window.location.pathname}${window.location.search}`;
                    const { authorization_url } = await startCalendarLink(returnTo);
                    window.location.href = authorization_url;
                } catch {
                    setFeedback({ tone: "error", text: "無法啟動 Google 授權流程，請稍後再試。" });
                }
                return;
            }
            setFeedback({ tone: "error", text: "新增至日曆失敗，請稍後再試。" });
        } finally {
            setBusy(false);
        }
    }

    async function removeEvent(item: BrochureTimelineItem) {
        setRemovingId(item.id);
        setFeedback(null);
        try {
            await removeCalendarEvent(externalId(item));
            setLinkedItemIds((prev) => {
                const next = new Set(prev);
                next.delete(item.id);
                return next;
            });
            setChecked((prev) => ({ ...prev, [item.id]: false }));
            setFeedback({ tone: "success", text: "已從你的 Google 日曆移除。" });
        } catch (cause) {
            if (cause instanceof ApiError && cause.status === 404) {
                // Already gone (removed by hand in Google Calendar, say) —
                // just drop the stale "linked" state locally too.
                setLinkedItemIds((prev) => {
                    const next = new Set(prev);
                    next.delete(item.id);
                    return next;
                });
                return;
            }
            setFeedback({ tone: "error", text: "移除失敗，請稍後再試。" });
        } finally {
            setRemovingId(null);
        }
    }

    // A visitor who just came back from the Google consent screen has a
    // pending batch stashed before the redirect; this page reloaded fresh
    // (the OAuth round trip is a full navigation), so re-check status and
    // resubmit automatically instead of making them click the button again.
    useEffect(() => {
        if (new URLSearchParams(window.location.search).get("oauth") !== "success") return;
        const pending = takePendingCalendarEvents();
        if (!pending || pending.length === 0) return;
        // Deferred a tick so the setState calls inside submitEvents don't
        // run synchronously within this effect's own commit.
        void Promise.resolve().then(() => submitEvents(pending));
        // submitEvents intentionally captures the current brochure and page
        // state for this one OAuth return navigation.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    function handleAddToCalendar() {
        const events = buildEvents();
        if (events.length === 0) return;
        void submitEvents(events);
    }

    return (
        <section className="mt-8 max-w-2xl sm:mt-10" aria-labelledby="admission-timeline-title">
            <div className="flex flex-col gap-4 border-b border-ink/10 pb-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h2
                        id="admission-timeline-title"
                        className="font-sans text-xl font-medium text-ink sm:text-2xl"
                    >
                        招生時程
                    </h2>
                    <p className="mt-1 font-sans text-sm text-ink/60">
                        勾選重要日期後點「新增至日曆」，即可將時程新增至 Google
                        日曆（未勾選則加入全部）；已加入的項目可點「移除」即可自日曆刪除。第一次使用需經
                        Google 帳號授權程序。
                    </p>
                </div>
                <button
                    type="button"
                    onClick={handleAddToCalendar}
                    disabled={busy}
                    className="inline-flex h-10 w-fit shrink-0 cursor-pointer items-center gap-2 rounded-full bg-accent-yellow px-3.5 font-sans text-sm font-medium whitespace-nowrap text-ink focus-ring transition-colors hover:bg-accent-yellow-deep disabled:cursor-not-allowed disabled:opacity-60"
                >
                    <CalendarPlus aria-hidden className="h-4 w-4 shrink-0" />
                    {busy ? "處理中…" : calendarAdded ? "已新增至日曆" : "新增至日曆"}
                </button>
            </div>

            {feedback && (
                <p
                    className={`mt-3 font-sans text-sm ${
                        feedback.tone === "success"
                            ? "text-disabled"
                            : feedback.tone === "error"
                              ? "text-danger"
                              : "text-ink/70"
                    }`}
                    role="status"
                >
                    {feedback.text}
                </p>
            )}

            <ol className="relative mt-7 ml-10 border-l border-ink/20 sm:mt-9 sm:ml-12">
                {items.map((item) => (
                    <TimelineItem
                        key={item.id}
                        item={item}
                        checked={Boolean(checked[item.id])}
                        onToggle={() => toggle(item.id)}
                        linked={linkedItemIds.has(item.id)}
                        removing={removingId === item.id}
                        onRemove={() => void removeEvent(item)}
                        temporalState={temporalStates.get(item.id) ?? "future"}
                    />
                ))}
            </ol>
        </section>
    );
}

// Each item is colored relative to today rather than by what kind of
// milestone it is: white/gray for something already over, yellow for
// whichever not-yet-over item is happening/coming up soonest (the "current"
// stage — there's only ever one), green for everything further out. An
// item with no resolvable date can't be placed in time, so it defaults to
// "future" rather than implying it's already done.
type TimelineTemporalState = "past" | "current" | "future";

const timelineTemporalClassName: Record<TimelineTemporalState, string> = {
    past: "border-ink/25 bg-surface text-ink/70",
    current: "border-accent-yellow-deep bg-accent-yellow text-ink",
    future: "border-accent-green-strong bg-accent-green text-ink"
};

// The icon, unlike the color, is about *what kind* of milestone this is
// rather than when it falls — a past registration deadline and a past
// interview date are both "over", but they're different kinds of "over".
// A past item always gets the same dedicated icon regardless of category,
// since by then which stage it belonged to matters less than "this part is
// done"; a not-yet-over item's icon depends on which of the three stages a
// brochure's schedule naturally falls into.
type TimelineCategory = "registration" | "assessment" | "admission";

// Checked in this order (most specific first) since a title can contain
// more than one keyword family — e.g. "成績複查申請期限" mentions 成績 (an
// assessment-flavored word) but is really a post-admission administrative
// step, so admission keywords are matched before assessment ones.
const ADMISSION_CATEGORY_KEYWORDS = [
    "放榜",
    "錄取",
    "正取",
    "備取",
    "報到",
    "遞補",
    "放棄",
    "資格",
    "成績複查"
];
const ASSESSMENT_CATEGORY_KEYWORDS = [
    "複試",
    "初試",
    "面試",
    "筆試",
    "口試",
    "名單",
    "術科",
    "考試"
];

function classifyTimelineCategory(title: string): TimelineCategory {
    if (ADMISSION_CATEGORY_KEYWORDS.some((keyword) => title.includes(keyword))) return "admission";
    if (ASSESSMENT_CATEGORY_KEYWORDS.some((keyword) => title.includes(keyword)))
        return "assessment";
    return "registration";
}

const timelineCategoryIcon: Record<TimelineCategory, typeof Award> = {
    registration: ClipboardPenLine,
    assessment: CalendarSearch,
    admission: Award
};

function computeTimelineTemporalStates(
    items: BrochureTimelineItem[]
): Map<string, TimelineTemporalState> {
    const todayISO = new Date().toISOString().slice(0, 10);
    const states = new Map<string, TimelineTemporalState>();
    // Ties (same start) all become "current" together — e.g. 網路報名 and
    // 繳費時間 sharing the same opening date/time should both read as
    // happening-now, not arbitrarily pick whichever came first in the list.
    let currentIds: string[] = [];
    let currentStart: string | null = null;
    for (const item of items) {
        const end = item.isoEnd ?? item.isoStart;
        if (!end) continue;
        if (end < todayISO) {
            states.set(item.id, "past");
            continue;
        }
        states.set(item.id, "future");
        // An already-ongoing range (isoStart in the past, isoEnd not yet)
        // has the smallest isoStart of any not-yet-over item, so it always
        // wins this comparison and correctly becomes "current" ahead of
        // anything that hasn't started yet.
        const start = item.isoStart ?? end;
        if (currentStart === null || start < currentStart) {
            currentStart = start;
            currentIds = [item.id];
        } else if (start === currentStart) {
            currentIds.push(item.id);
        }
    }
    for (const id of currentIds) states.set(id, "current");
    return states;
}

function TimelineItem({
    item,
    checked,
    onToggle,
    linked,
    removing,
    onRemove,
    temporalState
}: {
    item: BrochureTimelineItem;
    checked: boolean;
    onToggle: () => void;
    linked: boolean;
    removing: boolean;
    onRemove: () => void;
    temporalState: TimelineTemporalState;
}) {
    const className = timelineTemporalClassName[temporalState];
    const Icon =
        temporalState === "past"
            ? CircleCheck
            : timelineCategoryIcon[classifyTimelineCategory(item.title)];

    return (
        <li className="relative pb-7 pl-8 last:pb-0 sm:pb-8 sm:pl-10">
            {linked ? (
                <button
                    type="button"
                    onClick={onRemove}
                    disabled={removing}
                    aria-label={`從日曆移除 ${item.title}`}
                    title="從 Google 日曆移除"
                    className="absolute top-3 -left-[3.3rem] flex h-4 w-4 cursor-pointer items-center justify-center text-ink/50 transition-colors hover:text-danger disabled:cursor-not-allowed disabled:opacity-40 sm:-left-[3.8rem]"
                >
                    <CircleX aria-hidden className="h-4 w-4" />
                </button>
            ) : (
                <Checkbox
                    id={`timeline-${item.id}`}
                    checked={checked}
                    onCheckedChange={onToggle}
                    disabled={!item.isoStart}
                    className="absolute top-2.5 -left-[3.425rem] sm:-left-[3.925rem]"
                />
            )}
            <label
                htmlFor={`timeline-${item.id}`}
                className="absolute top-0 -left-5 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border bg-surface sm:-left-6 sm:h-12 sm:w-12"
            >
                <span
                    className={`flex h-8 w-8 items-center justify-center rounded-full ${className}`}
                >
                    <Icon aria-hidden className="h-5 w-5" />
                </span>
                <span className="sr-only">選擇 {item.title}</span>
            </label>
            <div className="min-w-0 pt-1.5 sm:pt-2">
                <h3 className="font-sans text-base leading-snug font-medium text-ink sm:text-lg">
                    {item.title}
                </h3>
                <p
                    className={`mt-1 font-sans text-sm leading-relaxed sm:text-base ${
                        item.highlightDate ? "font-semibold text-[#ED756A]" : "text-ink/70"
                    }`}
                >
                    {item.date}
                </p>
                {item.notes && (
                    <p className="mt-1 font-sans text-sm leading-relaxed text-ink/55 sm:text-base">
                        {item.notes}
                    </p>
                )}
                {linked && (
                    <p className="mt-1 font-sans text-xs text-disabled">
                        {removing ? "移除中…" : "已加入 Google 日曆"}
                    </p>
                )}
            </div>
        </li>
    );
}

function HistoryTab({
    brochure,
    schoolCode,
    currentAcademicYear
}: Pick<BrochureDetailTabsProps, "brochure" | "schoolCode" | "currentAcademicYear">) {
    return (
        <div className="mt-8 flex flex-col gap-8 sm:mt-10">
            {brochure.history.length === 0 ? (
                <div className="rounded-[var(--radius-panel)] border border-dashed border-ink/20 bg-surface/55 px-5 py-10 text-center">
                    <p className="font-sans text-base text-ink/65">
                        目前沒有可公開的歷年招生資料。
                    </p>
                </div>
            ) : (
                <div className="overflow-x-auto rounded-[var(--radius-small)] border border-ink/15 bg-surface/65">
                    <table className="w-full min-w-180 border-collapse text-center font-sans text-sm sm:text-base">
                        <caption className="sr-only">歷年招生資料</caption>
                        <thead className="bg-ink/3 font-medium text-ink">
                            <tr className="divide-x divide-ink/15">
                                <th scope="col" className="px-4 py-3 font-medium">
                                    年份
                                </th>
                                <th scope="col" className="px-4 py-3 font-medium">
                                    招生人數
                                </th>
                                <th scope="col" className="px-4 py-3 font-medium">
                                    報名人數
                                </th>
                                <th scope="col" className="px-4 py-3 font-medium">
                                    正取人數
                                </th>
                                <th scope="col" className="px-4 py-3 font-medium">
                                    備取人數
                                </th>
                                <th scope="col" className="px-4 py-3 font-medium">
                                    最終遞補人數
                                </th>
                                <th scope="col" className="px-4 py-3 font-medium">
                                    備註
                                </th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-ink/15 text-ink/75">
                            {brochure.history.map((row) => {
                                const academicYear = Number(row.year);
                                const displayStatistic = (value: string) =>
                                    displayHistoricalStatistic(
                                        value,
                                        academicYear,
                                        currentAcademicYear
                                    );
                                return (
                                    <tr key={row.year} className="divide-x divide-ink/15">
                                        <td className="px-4 py-3">{row.year}</td>
                                        <td className="px-4 py-3">{displayStatistic(row.quota)}</td>
                                        <td className="px-4 py-3">
                                            {displayStatistic(row.applicants)}
                                        </td>
                                        <td className="px-4 py-3">
                                            {displayStatistic(row.admitted)}
                                        </td>
                                        <td className="px-4 py-3">
                                            {displayStatistic(row.waitlisted)}
                                        </td>
                                        <td className="px-4 py-3">
                                            {displayStatistic(row.promoted)}
                                        </td>
                                        <td className="px-4 py-3">{row.notes}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            <HistoricalBrochuresList
                schoolCode={schoolCode}
                currentAcademicYear={currentAcademicYear}
            />
        </div>
    );
}

// 學校的簡章 PDF 依學年度分開存放，不會被隔年上傳的新簡章覆蓋，因此可以逐年預覽或下載。
function HistoricalBrochuresList({
    schoolCode,
    currentAcademicYear
}: {
    schoolCode: string;
    currentAcademicYear: number;
}) {
    const [documents, setDocuments] = useState<BrochureDocument[] | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        listPublishedBrochures(schoolCode, { signal: controller.signal })
            .then((response) => {
                if (!controller.signal.aborted) {
                    setDocuments(
                        response.data.filter((item) => item.academic_year < currentAcademicYear)
                    );
                }
            })
            .catch(() => {
                if (!controller.signal.aborted) setDocuments([]);
            });
        return () => controller.abort();
    }, [schoolCode, currentAcademicYear]);

    if (documents === null || documents.length === 0) return null;

    return (
        <div>
            <h3 className="font-sans text-lg font-medium text-ink">歷屆簡章</h3>
            <ul className="mt-4 divide-y divide-ink/10 border-y border-ink/10">
                {documents.map((item) => (
                    <li
                        key={item.academic_year}
                        className="flex flex-wrap items-center justify-between gap-3 py-3"
                    >
                        <span className="font-sans text-sm font-medium text-ink">
                            {item.academic_year} 學年度簡章
                        </span>
                        <span className="flex items-center gap-4 font-sans text-sm">
                            <a
                                href={getPublishedBrochurePreviewURL(
                                    item.academic_year,
                                    schoolCode
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={`inline-flex items-center gap-1 font-bold text-ink underline underline-offset-4 focus-ring hover:text-ink/70`}
                            >
                                <ExternalLink aria-hidden className="size-4" />
                                預覽
                            </a>
                            <a
                                href={getPublishedBrochureDownloadURL(
                                    item.academic_year,
                                    schoolCode
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={`inline-flex items-center gap-1 font-bold text-ink underline underline-offset-4 focus-ring hover:text-ink/70`}
                            >
                                <Download aria-hidden className="size-4" />
                                下載
                            </a>
                        </span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

function Fact({ label, value, compact = false }: BrochureFact & { compact?: boolean }) {
    return (
        <div
            className={
                compact
                    ? "flex items-center gap-3"
                    : "flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-4"
            }
        >
            <dt className="w-fit shrink-0 rounded-[var(--radius-small)] bg-accent-green/55 px-2 py-1 font-sans text-base font-medium text-ink">
                {label}
            </dt>
            <dd className="min-w-0 font-sans text-base leading-7 text-ink/85">{value}</dd>
        </div>
    );
}
