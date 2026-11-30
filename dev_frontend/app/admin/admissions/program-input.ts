import type {
    AdminAdmissionProgram,
    AdmissionExamItem,
    AdmissionProgramInput,
    AdmissionTimelineEvent,
    BrochureUploadCandidate
} from "../../lib/api/admissions";

export function programToInput(program: AdminAdmissionProgram): AdmissionProgramInput {
    const pageMatch = program.source_locator.match(/-(\d{1,3})$/);
    return {
        academic_year: program.academic_year,
        school_code: program.school_code,
        program_code: program.program_code,
        admission_program_name: program.admission_program_name,
        admission_quota: program.admission_quota,
        admission_quota_display: program.admission_quota_display,
        exam_items: program.exam_items,
        timeline_events: program.timeline_events,
        brochure_is_tentative: program.brochure_is_tentative,
        consultation_phone: program.consultation_phone,
        consultation_email: program.consultation_email,
        consultation_contact: program.consultation_contact,
        brochure_url: program.brochure_url,
        special_talent_target: program.special_talent_target,
        different_education_backgrounds: program.different_education_backgrounds,
        different_education_other: program.different_education_other,
        notes: program.notes,
        source_page: pageMatch ? Number(pageMatch[1]) : undefined,
        registration_fee: program.registration_fee,
        exam_location: program.exam_location,
        recommendation_letter_deadline: program.recommendation_letter_deadline,
        portfolio_deadline: program.portfolio_deadline,
        checkin_waitlist_process: program.checkin_waitlist_process,
        fee_reduction_eligibility: program.fee_reduction_eligibility,
        admission_group: program.admission_group,
        cross_group: program.cross_group,
        admission_category: program.admission_category,
        priority_admission: program.priority_admission,
        portfolio_required: program.portfolio_required,
        recommendation_letter_type: program.recommendation_letter_type,
        max_applicable_programs: program.max_applicable_programs,
        applicant_count: program.applicant_count,
        interview_count: program.interview_count,
        admitted_count: program.admitted_count,
        waitlisted_count: program.waitlisted_count,
        promoted_count: program.promoted_count,
        admission_rate: program.admission_rate,
        first_stage_pass_rate: program.first_stage_pass_rate,
        competition_ratio: program.competition_ratio,
        school_official_url: program.school_official_url,
        department_official_url: program.department_official_url
    };
}

export function candidateToProgramInput(candidate: BrochureUploadCandidate): AdmissionProgramInput {
    const data: Record<string, unknown> = candidate.data;
    const rawExamItems = Array.isArray(data.exam_items) ? data.exam_items : [];
    const sourcePage =
        candidate.source_page && candidate.source_page > 0
            ? candidate.source_page
            : asNumber(data.source_page, 0) || undefined;
    const examItems = rawExamItems.filter(isRecord).map((item, index) => {
        const normalized: AdmissionExamItem = {
            name: asText(item.name, ""),
            stage: asText(item.stage, "-"),
            sort_order: asNumber(item.sort_order, index + 1) || index + 1,
            description: asText(item.description, ""),
            source_page: asText(item.source_page, sourcePage ? String(sourcePage) : "-")
        };
        const weight = asOptionalNumber(item.weight_percent);
        const multiplier = asOptionalNumber(item.multiplier);
        if (weight !== undefined) normalized.weight_percent = weight;
        if (multiplier !== undefined) normalized.multiplier = multiplier;
        return normalized;
    });
    const rawTimelineEvents = Array.isArray(data.timeline_events) ? data.timeline_events : [];
    const timelineEvents = rawTimelineEvents.filter(isRecord).map(
        (event, index): AdmissionTimelineEvent => ({
            name: asText(event.name, ""),
            start_date: asText(event.start_date),
            start_time: asText(event.start_time),
            end_date: asText(event.end_date),
            end_time: asText(event.end_time),
            sort_order: asNumber(event.sort_order, index + 1) || index + 1,
            notes: asText(event.notes)
        })
    );

    return {
        academic_year: asNumber(data.academic_year, 0),
        school_code: asCode(data.school_code),
        program_code: candidate.program_code || asCode(data.program_code),
        admission_program_name: asText(data.admission_program_name, ""),
        admission_quota: asNumber(data.admission_quota, 0),
        exam_items: examItems,
        timeline_events: timelineEvents,
        brochure_is_tentative: data.brochure_is_tentative === true,
        consultation_phone: asText(data.consultation_phone),
        consultation_email: asText(data.consultation_email),
        consultation_contact: asText(data.consultation_contact),
        brochure_url: asText(data.brochure_url),
        special_talent_target: asText(data.special_talent_target),
        different_education_backgrounds: asText(data.different_education_backgrounds),
        different_education_other: asText(data.different_education_other),
        notes: asText(data.notes),
        registration_fee: asText(data.registration_fee),
        exam_location: asText(data.exam_location),
        recommendation_letter_deadline: asText(data.recommendation_letter_deadline),
        portfolio_deadline: asText(data.portfolio_deadline),
        checkin_waitlist_process: asText(data.checkin_waitlist_process),
        fee_reduction_eligibility: asText(data.fee_reduction_eligibility),
        admission_group: asText(data.admission_group),
        cross_group: asText(data.cross_group),
        admission_category: asText(data.admission_category),
        priority_admission: asText(data.priority_admission),
        portfolio_required: asText(data.portfolio_required),
        recommendation_letter_type: asText(data.recommendation_letter_type),
        max_applicable_programs: asText(data.max_applicable_programs),
        applicant_count: asText(data.applicant_count),
        interview_count: asText(data.interview_count),
        admitted_count: asText(data.admitted_count),
        waitlisted_count: asText(data.waitlisted_count),
        promoted_count: asText(data.promoted_count),
        admission_rate: asText(data.admission_rate),
        first_stage_pass_rate: asText(data.first_stage_pass_rate),
        competition_ratio: asText(data.competition_ratio),
        school_official_url: asText(data.school_official_url),
        department_official_url: asText(data.department_official_url),
        ...(sourcePage ? { source_page: sourcePage } : {})
    };
}

const DEFAULT_TIMELINE_MILESTONES = [
    "簡章公告",
    "網路報名",
    "上傳指定繳交資料",
    "特殊身分考生上傳證明期限",
    "推薦函截止",
    "二階（複試）名單公布",
    "二階（面試）",
    "錄取放榜",
    "成績複查申請期限",
    "正取生報到",
    "備取生報到",
    "開始遞補",
    "已報到生放棄資格截止",
    "備取生遞補作業截止"
];

function defaultTimelineEvents(): AdmissionTimelineEvent[] {
    return DEFAULT_TIMELINE_MILESTONES.map((name, index) => ({
        name,
        start_date: "-",
        start_time: "-",
        end_date: "-",
        end_time: "-",
        sort_order: index + 1,
        notes: "-"
    }));
}

export function emptyProgramInput(academicYear: number, schoolCode: string): AdmissionProgramInput {
    return {
        academic_year: academicYear,
        school_code: schoolCode,
        program_code: "",
        admission_program_name: "",
        admission_quota: 0,
        exam_items: [],
        timeline_events: defaultTimelineEvents(),
        brochure_is_tentative: false,
        consultation_phone: "-",
        consultation_email: "-",
        consultation_contact: "-",
        brochure_url: "-",
        special_talent_target: "-",
        different_education_backgrounds: "-",
        different_education_other: "-",
        notes: "-",
        registration_fee: "-",
        exam_location: "-",
        recommendation_letter_deadline: "-",
        portfolio_deadline: "-",
        checkin_waitlist_process: "-",
        fee_reduction_eligibility: "-",
        admission_group: "-",
        cross_group: "-",
        admission_category: "-",
        priority_admission: "-",
        portfolio_required: "-",
        recommendation_letter_type: "-",
        max_applicable_programs: "-",
        applicant_count: "-",
        interview_count: "-",
        admitted_count: "-",
        waitlisted_count: "-",
        promoted_count: "-",
        admission_rate: "-",
        first_stage_pass_rate: "-",
        competition_ratio: "-",
        school_official_url: "-",
        department_official_url: "-"
    };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asText(value: unknown, fallback = "-"): string {
    if (typeof value === "string" && value.trim() && value.trim() !== "null") {
        return value.trim();
    }
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    return fallback;
}

function asCode(value: unknown): string {
    const text = asText(value, "");
    return text === "-" ? "" : text;
}

function asNumber(value: unknown, fallback: number): number {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) {
        const parsed = Number(value.trim());
        if (Number.isFinite(parsed)) return parsed;
    }
    return fallback;
}

function asOptionalNumber(value: unknown): number | undefined {
    if (value === null || value === undefined || value === "") return undefined;
    const parsed = asNumber(value, Number.NaN);
    return Number.isFinite(parsed) ? parsed : undefined;
}
