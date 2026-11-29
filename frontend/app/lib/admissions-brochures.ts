import type { BrochureFilterId } from "../data/brochure-filters";
import type { Brochure, BrochureHistory, BrochureTimelineItem } from "./brochure-types";
import type { ExternalLink } from "./link-previews";
import type { AdmissionExamItem, AdmissionProgram, AdmissionTimelineEvent } from "./api/admissions";
export { displayHistoricalStatistic, isAdmissionCountExpression } from "./admissions-year";

const MISSING_VALUE = "-";

function hasValue(value: string | undefined) {
    return Boolean(value && value.trim() && value.trim() !== MISSING_VALUE);
}

function compactText(value: string) {
    return value.replace(/\s+/g, "").toLocaleLowerCase();
}

function includesAny(value: string, keywords: string[]) {
    const compact = compactText(value);
    return keywords.some((keyword) => compact.includes(compactText(keyword)));
}

function formatDate(value: string) {
    if (!hasValue(value)) return "以官方簡章公告為準";
    const parsed = new Date(`${value}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return value;
    return new Intl.DateTimeFormat("zh-TW", {
        year: "numeric",
        month: "numeric",
        day: "numeric"
    }).format(parsed);
}

function programGroup(name: string) {
    const match = name.match(/[（(]([^（）()]+)[）)]\s*$/);
    if (!match) return { department: name, group: "" };
    return {
        department: name.slice(0, match.index).trim(),
        group: match[1].trim()
    };
}

function requirementStatus(
    items: AdmissionExamItem[]
): Record<BrochureFilterId, "required" | "not-required"> {
    const examText = items.map((item) => `${item.name} ${item.description}`).join(" ");
    return {
        "skills-test": includesAny(examText, ["術科", "實作", "術科考試"])
            ? "required"
            : "not-required",
        interview: includesAny(examText, ["面試", "口試"]) ? "required" : "not-required",
        portfolio: includesAny(examText, ["作品集", "備審", "學習歷程", "學習成果"])
            ? "required"
            : "not-required"
    };
}

// Blank end_date = point-in-time; set end_date = range (same start/end date = same-day window).
// Blank start_date with a set end_date = deadline-only event (e.g. "XX截止").
function formatTimelineEventDate(event: AdmissionTimelineEvent): string {
    if (!hasValue(event.start_date)) {
        if (!hasValue(event.end_date)) {
            return "以官方簡章公告為準";
        }
        const endDatePart = formatDate(event.end_date);
        return hasValue(event.end_time) ? `${endDatePart} ${event.end_time}` : endDatePart;
    }
    const startDatePart = formatDate(event.start_date);
    const startTimePart = hasValue(event.start_time) ? event.start_time : "";
    const spans = hasValue(event.end_date);
    if (!spans) {
        return startTimePart ? `${startDatePart} ${startTimePart}` : startDatePart;
    }
    const startLabel = startTimePart ? `${startDatePart} ${startTimePart}` : startDatePart;
    if (event.end_date === event.start_date) {
        // Same-day window: skip repeating the date on the end side.
        return hasValue(event.end_time) ? `${startLabel} ～ ${event.end_time}` : startLabel;
    }
    const endDatePart = formatDate(event.end_date);
    const endLabel = hasValue(event.end_time) ? `${endDatePart} ${event.end_time}` : endDatePart;
    return `${startLabel} ～ ${endLabel}`;
}

// timeline_events (招生時程) is the single source for every schedule milestone.
function registrationTimeline(program: AdmissionProgram): BrochureTimelineItem[] {
    if (program.timeline_events.length > 0) {
        return program.timeline_events.map((event) => {
            const startDate = hasValue(event.start_date) ? event.start_date : undefined;
            const endDate = hasValue(event.end_date) ? event.end_date : undefined;
            // Older/imported deadline-only rows may store the date in
            // end_date. Normalize them to a one-day calendar event so every
            // consumer can rely on isoStart when an event has a usable date.
            const calendarStart = startDate ?? endDate;
            const calendarEnd = endDate ?? calendarStart;
            return {
                id: `timeline-${event.sort_order}`,
                title: event.name,
                date: formatTimelineEventDate(event),
                notes: hasValue(event.notes) ? event.notes : undefined,
                highlightDate:
                    (hasValue(event.notes) && event.notes.includes("順延")) ||
                    (program.program_identifier === "116-002-002" && event.name === "面試時間"),
                isoStart: calendarStart,
                isoEnd: calendarEnd
            };
        });
    }
    return [
        {
            id: "pending",
            title: "招生時程",
            date: "以官方簡章公告為準"
        }
    ];
}

/** The first schedule milestone that hasn't ended yet (by Taiwan date), or
 * null when every dated milestone is past or the schedule has no dates. */
export function nextTimelineMilestone(program: AdmissionProgram, now = new Date()) {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(now);
    const upcoming = registrationTimeline(program).find(
        (item) => item.isoEnd !== undefined && item.isoEnd >= today
    );
    return upcoming ? { title: upcoming.title, date: upcoming.date } : null;
}

// school_code+program_code stays stable across yearly 大表 re-imports, so this is
// every published academic_year row before the configured display year.
export function programHistoryFromYears(years: AdmissionProgram[]): BrochureHistory[] {
    return years.map((year) => ({
        year: `${year.academic_year}`,
        quota:
            year.admission_quota_display?.trim() ||
            (year.admission_quota > 0 ? `${year.admission_quota}` : "-"),
        applicants: hasValue(year.applicant_count) ? year.applicant_count : "-",
        secondStage: hasValue(year.interview_count) ? year.interview_count : "-",
        admitted: hasValue(year.admitted_count) ? year.admitted_count : "-",
        waitlisted: hasValue(year.waitlisted_count) ? year.waitlisted_count : "-",
        promoted: hasValue(year.promoted_count) ? year.promoted_count : "-",
        notes: hasValue(year.notes) ? year.notes : "-"
    }));
}

export function admissionProgramToBrochure(program: AdmissionProgram): Brochure {
    const { department, group } = programGroup(program.admission_program_name);
    const examNames = program.exam_items.map((item) => item.name).filter(Boolean);
    const eligibility = [
        program.special_talent_target,
        program.different_education_backgrounds,
        program.different_education_other
    ]
        .filter(hasValue)
        .join("；");
    // brochure_url is usually the admissions website, not a PDF — only label it
    // "官方招生簡章" when it actually is one.
    const brochureUrlIsPdf = /\.pdf(?:[?#].*)?$/i.test(program.brochure_url);
    const externalLinks: ExternalLink[] = hasValue(program.brochure_url)
        ? [
              {
                  url: program.brochure_url,
                  fallbackTitle: brochureUrlIsPdf ? "官方招生簡章" : "學系官方網站"
              }
          ]
        : [];
    const scheduleItems = registrationTimeline(program);

    return {
        slug: program.program_identifier,
        university: program.school_name,
        department,
        group,
        title: `${program.school_name} / ${program.admission_program_name}`,
        summary: hasValue(program.special_talent_target)
            ? program.special_talent_target
            : "請參閱當年度官方招生資料與簡章。",
        facts: [
            { label: "學年度", value: `${program.academic_year} 學年度` },
            ...(hasValue(program.admission_group)
                ? [
                      {
                          label: "學群",
                          value: hasValue(program.cross_group)
                              ? `${program.admission_group} 跨 ${program.cross_group}`
                              : program.admission_group
                      }
                  ]
                : []),
            ...(hasValue(program.admission_category)
                ? [{ label: "學類", value: program.admission_category }]
                : []),
            { label: "招生人數", value: `${program.admission_quota} 人` }
        ],
        eligibility: eligibility || "請參閱當年度官方簡章。",
        examFormat: examNames.length > 0 ? examNames.join("、") : "依官方簡章為準",
        fee: hasValue(program.registration_fee) ? program.registration_fee : "依官方簡章公告為準",
        timeline:
            scheduleItems
                .filter((item) => item.id !== "pending")
                .slice(0, 3)
                .map((item) => `${item.title}：${item.date}`)
                .join("；") || "以官方簡章公告為準",
        requirements: requirementStatus(program.exam_items),
        externalLinks,
        schoolOfficialUrl: hasValue(program.school_official_url)
            ? program.school_official_url
            : undefined,
        departmentOfficialUrl: hasValue(program.department_official_url)
            ? program.department_official_url
            : undefined,
        colleGoUrl: hasValue(program.collego_url) ? program.collego_url : undefined,
        registrationTimeline: scheduleItems,
        // Cross-year data isn't available from a single program record —
        // callers that need it fetch getAdmissionProgramHistory() separately
        // and merge it via programHistoryFromYears() (see program-view.tsx).
        history: []
    };
}

export function admissionProgramPreviewLinks(program: AdmissionProgram): ExternalLink[] {
    const brochure = admissionProgramToBrochure(program);
    const links = [
        brochure.schoolOfficialUrl
            ? { url: brochure.schoolOfficialUrl, fallbackTitle: "學校官網" }
            : null,
        brochure.departmentOfficialUrl
            ? { url: brochure.departmentOfficialUrl, fallbackTitle: "系網" }
            : null,
        brochure.colleGoUrl ? { url: brochure.colleGoUrl, fallbackTitle: "ColleGo!" } : null,
        ...brochure.externalLinks
    ].filter((link): link is ExternalLink => link !== null);
    const seenUrls = new Set<string>();

    return links.flatMap((link) => {
        try {
            const url = new URL(link.url);
            if (url.protocol !== "https:" && url.protocol !== "http:") return [];

            const normalizedUrl = url.href;
            if (seenUrls.has(normalizedUrl)) return [];
            seenUrls.add(normalizedUrl);

            return [{ ...link, url: normalizedUrl }];
        } catch {
            return [];
        }
    });
}
