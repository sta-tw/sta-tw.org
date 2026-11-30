import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const frontendRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const outputDirectory = mkdtempSync(join(tmpdir(), "sta-program-input-"));

try {
    const sourcePath = join(frontendRoot, "app/admin/admissions/program-input.ts");
    const source = readFileSync(sourcePath, "utf8");
    const compilation = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022
        },
        fileName: sourcePath,
        reportDiagnostics: true
    });
    if (compilation.diagnostics?.length) {
        throw new Error(
            ts.formatDiagnostics(compilation.diagnostics, {
                getCanonicalFileName: (fileName) => fileName,
                getCurrentDirectory: () => frontendRoot,
                getNewLine: () => "\n"
            })
        );
    }
    const compiledModulePath = join(outputDirectory, "program-input.cjs");
    writeFileSync(compiledModulePath, compilation.outputText);

    const require = createRequire(import.meta.url);
    const { candidateToProgramInput, emptyProgramInput, programToInput } = require(
        compiledModulePath
    );

    const inputFields = {
        academic_year: 116,
        school_code: "A001",
        program_code: "P023",
        admission_program_name: "測試學系（特殊選才）",
        admission_quota: 25,
        admission_quota_display: "20+5",
        exam_items: [
            {
                name: "面試",
                stage: "二階",
                sort_order: 1,
                description: "口試",
                source_page: "7",
                weight_percent: 40
            }
        ],
        timeline_events: [
            {
                name: "網路報名",
                start_date: "2026-09-01",
                start_time: "09:00",
                end_date: "2026-09-10",
                end_time: "17:00",
                sort_order: 1,
                notes: "線上辦理"
            }
        ],
        brochure_is_tentative: true,
        consultation_phone: "02-1234-5678",
        consultation_email: "admissions@example.test",
        consultation_contact: "招生組",
        brochure_url: "https://example.test/admissions",
        special_talent_target: "特殊專長",
        different_education_backgrounds: "多元學習",
        different_education_other: "其他背景",
        notes: "備註文字",
        registration_fee: "800 元",
        exam_location: "校本部",
        recommendation_letter_deadline: "2026-09-08",
        portfolio_deadline: "2026-09-10",
        checkin_waitlist_process: "依公告辦理",
        fee_reduction_eligibility: "符合條件者",
        admission_group: "人文",
        cross_group: "社會",
        admission_category: "歷史",
        priority_admission: "優先順序",
        portfolio_required: "需要",
        recommendation_letter_type: "教師推薦",
        max_applicable_programs: "3 校系",
        applicant_count: "120",
        interview_count: "30",
        admitted_count: "10",
        waitlisted_count: "5",
        promoted_count: "2",
        admission_rate: "8.3%",
        first_stage_pass_rate: "25%",
        competition_ratio: "4.8",
        school_official_url: "https://example.test/school",
        department_official_url: "https://example.test/department"
    };
    const program = {
        ...inputFields,
        program_identifier: "116-A001-P023",
        school_name: "測試大學",
        willingness_values: [100],
        source_locator: "upload-page-7",
        review_status: "published",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-02T00:00:00Z"
    };

    assert.deepEqual(programToInput(program), { ...inputFields, source_page: 7 });
    assert.equal(programToInput(program).admission_quota_display, "20+5");

    const candidateWithFallbackPage = candidateToProgramInput({
        program_code: "",
        data: { source_page: "9" }
    });
    assert.equal(candidateWithFallbackPage.source_page, 9);
    assert.equal(candidateWithFallbackPage.school_code, "");

    const candidateWithMissingValues = candidateToProgramInput({
        program_code: "",
        data: {}
    });
    assert.equal(candidateWithMissingValues.academic_year, 0);
    assert.equal(candidateWithMissingValues.admission_program_name, "");
    assert.equal(candidateWithMissingValues.admission_quota, 0);
    assert.equal(candidateWithMissingValues.cross_group, "-");
    assert.equal(candidateWithMissingValues.notes, "-");
    assert.equal(candidateWithMissingValues.brochure_is_tentative, false);
    assert.deepEqual(candidateWithMissingValues.exam_items, []);
    assert.deepEqual(candidateWithMissingValues.timeline_events, []);
    assert.equal(Object.hasOwn(candidateWithMissingValues, "source_page"), false);

    const firstDefault = emptyProgramInput(116, "A001");
    const secondDefault = emptyProgramInput(116, "A001");
    assert.equal(firstDefault.academic_year, 116);
    assert.equal(firstDefault.school_code, "A001");
    assert.equal(firstDefault.cross_group, "-");
    assert.notStrictEqual(firstDefault.exam_items, secondDefault.exam_items);
    assert.notStrictEqual(firstDefault.timeline_events, secondDefault.timeline_events);
    assert.notStrictEqual(firstDefault.timeline_events[0], secondDefault.timeline_events[0]);
    firstDefault.timeline_events[0].name = "測試變更";
    assert.equal(secondDefault.timeline_events[0].name, "簡章公告");

    process.stdout.write("program-input contracts passed\n");
} finally {
    rmSync(outputDirectory, { recursive: true, force: true });
}
