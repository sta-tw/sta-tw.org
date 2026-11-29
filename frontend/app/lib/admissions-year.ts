const MISSING_RECORD_STATISTICS = new Set(["", "-", "—", "待統計", "尚未公告", "暫無資料"]);

export function parseDisplayLatestAcademicYear(payload: unknown): number {
    if (!payload || typeof payload !== "object") {
        throw new Error("Display latest academic year response is invalid");
    }

    const data = (payload as { data?: unknown }).data;
    if (!data || typeof data !== "object") {
        throw new Error("Display latest academic year response is invalid");
    }

    const academicYear = (data as { academic_year?: unknown }).academic_year;
    if (
        typeof academicYear !== "number" ||
        !Number.isSafeInteger(academicYear) ||
        (academicYear !== 0 && (academicYear < 100 || academicYear > 999))
    ) {
        throw new Error("Display latest academic year response is invalid");
    }

    return academicYear;
}

export function admissionAcademicYears(displayLatestAcademicYear: number): number[] {
    const firstYear = 104;
    if (
        !Number.isSafeInteger(displayLatestAcademicYear) ||
        displayLatestAcademicYear < firstYear ||
        displayLatestAcademicYear > 999
    ) {
        return [];
    }

    return Array.from(
        { length: displayLatestAcademicYear - firstYear + 1 },
        (_, index) => displayLatestAcademicYear - index
    );
}

export function displayRecordStatistic(
    value: string | number | undefined,
    academicYear: number,
    displayLatestAcademicYear: number
): string {
    const text = String(value ?? "").trim();
    if (!MISSING_RECORD_STATISTICS.has(text)) return text;

    return displayLatestAcademicYear > 0 && academicYear >= displayLatestAcademicYear
        ? "尚未公告"
        : "暫無資料";
}

export function secondStageRecordValue(
    value: string | undefined,
    notes: string | undefined
): string {
    const current = (value ?? "").trim();
    if (!MISSING_RECORD_STATISTICS.has(current)) return current;

    const match = (notes ?? "").match(
        /(?:二階(?:段)?|第二階段|面試|筆試|口試|複試|術科)(?:通過|參加|應試|甄試)?人數\s*[:：]\s*(\d+(?:\s*[+/]\s*\d+)*)/
    );
    return match ? match[1].replace(/\s+/g, "") : current;
}

export function isAdmissionCountExpression(value: string): boolean {
    return /^\d+(?:[+/]\d+)*$/.test(value.trim());
}

export function displayHistoricalStatistic(
    value: string,
    academicYear: number,
    displayLatestAcademicYear: number
): string {
    if (displayLatestAcademicYear === 0) return "無資料";
    if (academicYear >= displayLatestAcademicYear) return value;

    const normalized = value.trim();
    return isAdmissionCountExpression(normalized) || normalized === "無遞補"
        ? normalized
        : "無資料";
}
