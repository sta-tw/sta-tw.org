import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const frontendRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const outputDirectory = mkdtempSync(join(tmpdir(), "sta-admissions-year-"));

try {
    const sourcePath = join(frontendRoot, "app/lib/admissions-year.ts");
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

    const compiledModulePath = join(outputDirectory, "admissions-year.cjs");
    writeFileSync(compiledModulePath, compilation.outputText);
    const require = createRequire(import.meta.url);
    const {
        admissionAcademicYears,
        displayHistoricalStatistic,
        displayRecordStatistic,
        parseDisplayLatestAcademicYear,
        secondStageRecordValue
    } = require(compiledModulePath);

    assert.equal(parseDisplayLatestAcademicYear({ data: { academic_year: 117 } }), 117);
    assert.equal(parseDisplayLatestAcademicYear({ data: { academic_year: 0 } }), 0);
    for (const value of [-1, 99, 1000, 117.5, "117", null]) {
        assert.throws(() => parseDisplayLatestAcademicYear({ data: { academic_year: value } }));
    }

    assert.deepEqual(
        admissionAcademicYears(117),
        [117, 116, 115, 114, 113, 112, 111, 110, 109, 108, 107, 106, 105, 104]
    );
    assert.deepEqual(admissionAcademicYears(103), []);
    assert.deepEqual(admissionAcademicYears(0), []);
    assert.deepEqual(admissionAcademicYears(1000), []);

    assert.equal(displayRecordStatistic("", 117, 117), "尚未公告");
    assert.equal(displayRecordStatistic("—", 116, 117), "暫無資料");
    assert.equal(displayRecordStatistic("20+5", 116, 117), "20+5");
    assert.equal(displayRecordStatistic("-", 116, 0), "暫無資料");
    assert.equal(secondStageRecordValue("-", "面試人數：16；合併計算"), "16");
    assert.equal(secondStageRecordValue("尚未公告", "筆試人數:3人"), "3");
    assert.equal(secondStageRecordValue("12", "面試人數：16"), "12");
    assert.equal(secondStageRecordValue("-", "面試日期：11月16日"), "-");

    // The displayed boundary comes from the configured year, even when the
    // requested program route points at an older academic year.
    assert.equal(displayHistoricalStatistic("尚未公告", 116, 117), "無資料");
    assert.equal(displayHistoricalStatistic("20+5", 116, 117), "20+5");
    assert.equal(displayHistoricalStatistic("無遞補", 116, 117), "無遞補");
    assert.equal(displayHistoricalStatistic("尚未公告", 117, 117), "尚未公告");
    assert.equal(displayHistoricalStatistic("120", 115, 0), "無資料");

    // A stale program route keeps its own row year, while historical display
    // uses the server-configured site-wide boundary.
    const staleRouteProgram = { academic_year: 116 };
    assert.equal(
        displayHistoricalStatistic("尚未公告", staleRouteProgram.academic_year, 117),
        "無資料"
    );

    const serverSourcePath = join(frontendRoot, "app/lib/admissions-server.ts");
    const serverCompilation = ts.transpileModule(readFileSync(serverSourcePath, "utf8"), {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022
        },
        fileName: serverSourcePath,
        reportDiagnostics: true
    });
    if (serverCompilation.diagnostics?.length) {
        throw new Error(
            ts.formatDiagnostics(serverCompilation.diagnostics, {
                getCanonicalFileName: (fileName) => fileName,
                getCurrentDirectory: () => frontendRoot,
                getNewLine: () => "\n"
            })
        );
    }
    writeFileSync(join(outputDirectory, "admissions-year.js"), compilation.outputText);
    const serverModulePath = join(outputDirectory, "admissions-server.js");
    writeFileSync(serverModulePath, serverCompilation.outputText);

    const previousApiBaseUrl = process.env.STA_INTERNAL_API_BASE_URL;
    const previousFetch = globalThis.fetch;
    process.env.STA_INTERNAL_API_BASE_URL = "http://admissions-api.test";
    const serverRequire = createRequire(import.meta.url);
    delete require.cache[serverRequire.resolve(serverModulePath)];
    const { getDisplayLatestAcademicYearForPage } = serverRequire(serverModulePath);
    try {
        let request;
        globalThis.fetch = async (input, init) => {
            request = { url: String(input), init };
            return new Response(JSON.stringify({ data: { academic_year: 117 } }), {
                status: 200,
                headers: { "Content-Type": "application/json" }
            });
        };
        const siteWideLatestYear = await getDisplayLatestAcademicYearForPage();
        assert.equal(siteWideLatestYear, 117);
        assert.equal(
            request.url,
            "http://admissions-api.test/api/v1/admissions/display-latest-year"
        );
        assert.equal(request.init.cache, "no-store");
        assert.equal(request.init.headers.Accept, "application/json");

        globalThis.fetch = async () =>
            new Response(JSON.stringify({ data: { academic_year: "117" } }), {
                status: 200,
                headers: { "Content-Type": "application/json" }
            });
        await assert.rejects(getDisplayLatestAcademicYearForPage(), /response is invalid/);

        globalThis.fetch = async () => new Response("{}", { status: 503 });
        await assert.rejects(getDisplayLatestAcademicYearForPage(), /503/);

        // The stale row remains 116; server-fetched 117 remains the history cap.
        assert.equal(
            displayHistoricalStatistic(
                "尚未公告",
                staleRouteProgram.academic_year,
                siteWideLatestYear
            ),
            "無資料"
        );
    } finally {
        globalThis.fetch = previousFetch;
        if (previousApiBaseUrl === undefined) {
            delete process.env.STA_INTERNAL_API_BASE_URL;
        } else {
            process.env.STA_INTERNAL_API_BASE_URL = previousApiBaseUrl;
        }
    }

    process.stdout.write("admissions-year contracts passed\n");
} finally {
    rmSync(outputDirectory, { recursive: true, force: true });
}
