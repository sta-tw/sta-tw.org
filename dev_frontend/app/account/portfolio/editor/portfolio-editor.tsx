"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { EyeOff, FileText, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Button from "../../../components/button";
import Field, { FieldGroup } from "../../../components/field";
import FileUpload from "../../../components/file-upload";
import IconButton from "../../../components/icon-button";
import { Input } from "../../../components/input";
import RadioGroup from "../../../components/radio-group";
import SchoolPicker, {
    findSchoolByName,
    SearchPicker,
    useSchoolDirectory,
    type SchoolOption
} from "../../../components/school-picker";
import Select from "../../../components/select";
import { ErrorText, Resource } from "../../../components/status";
import { listAdmissionPrograms } from "../../../lib/api/admissions";
import {
    getMyPortfolio,
    PORTFOLIO_FILE_MAX_BYTES,
    PORTFOLIO_ITEM_LIMIT,
    PORTFOLIO_ITEM_NAME_MAX_LENGTH,
    savePortfolio,
    submitPortfolio,
    type Portfolio,
    type PortfolioItem,
    type PortfolioVisibility
} from "../../../lib/api/portfolio";
import { useCurrentAccount } from "../../../lib/current-account";
import { currentRocYear, formatBytes, formatDateTime, rocYearOptions } from "../../../lib/format";
import { compressPortfolioPDF } from "../../../lib/portfolio-pdf";
import {
    imageToPdf,
    isPdfFile,
    isRedactableImage,
    REDACTABLE_ACCEPT
} from "../../../lib/portfolio-redaction";
import { useAction, useResource } from "../../../lib/use-resource";
import AccountPage from "../../account-page";
import SubmitReviewDialog from "../submit-review-dialog";
import RedactionDialog, { type RedactionSource } from "./redaction-dialog";

const OVERVIEW_HREF = "/account/portfolio/";
const maxSizeLabel = formatBytes(PORTFOLIO_FILE_MAX_BYTES);

// Seniors share past years too, so offer a few years back.
const yearOptions = rocYearOptions({
    from: currentRocYear() - 5,
    to: currentRocYear() + 1,
    suffix: " 學年度"
});

type DraftItem = {
    /** Stable React key; equals the saved item id for existing items. */
    key: string;
    existing?: PortfolioItem;
    name: string;
    file?: File;
    /** Set once the current file was produced by the redaction editor. */
    redacted?: boolean;
};

const blankItem = (): DraftItem => ({ key: crypto.randomUUID(), name: "" });

export default function PortfolioEditor() {
    const id = useSearchParams().get("id")?.trim() ?? "";
    const load = useCallback(
        (signal: AbortSignal) =>
            id ? getMyPortfolio(id, { signal }).then(({ data }) => data) : Promise.resolve(null),
        [id]
    );
    const { state, reload } = useResource(load);

    return (
        <AccountPage
            title={id ? "編輯備審" : "新增備審"}
            description="一份備審對應一個申請校系，可以放入多個 PDF 檔案。"
        >
            <Resource state={state} reload={reload}>
                {(portfolio) => <EditorForm key={portfolio?.id ?? "new"} portfolio={portfolio} />}
            </Resource>
        </AccountPage>
    );
}

function EditorForm({ portfolio }: { portfolio: Portfolio | null }) {
    const router = useRouter();
    const { me } = useCurrentAccount();
    const directory = useSchoolDirectory();
    const [year, setYear] = useState(portfolio ? String(portfolio.academic_year) : "");
    const [school, setSchool] = useState(portfolio?.school_name ?? "");
    const [program, setProgram] = useState(portfolio?.program_name ?? "");
    const [visibility, setVisibility] = useState<PortfolioVisibility>(
        portfolio?.visibility ?? "private"
    );
    const [items, setItems] = useState<DraftItem[]>(
        portfolio?.items.map((item) => ({ key: item.id, existing: item, name: item.name })) ?? [
            blankItem()
        ]
    );
    const [showErrors, setShowErrors] = useState(false);
    // Set once a new portfolio is created, so a retry after a failed submit
    // updates it instead of creating a second one.
    const [savedID, setSavedID] = useState(portfolio?.id);
    const { pending, error, setError, run } = useAction();
    const saving = pending !== null;

    const verified =
        me?.account.identity_status === "student" || me?.account.identity_status === "senior";
    const selectedSchool = findSchoolByName(directory.schools, school);
    const programs = usePrograms(selectedSchool?.school_code);
    const programOptions = useMemo(() => programs.map((name) => ({ id: name, name })), [programs]);
    const schoolOptions = useMemo<SchoolOption[]>(
        () =>
            (directory.schools ?? []).map((item) => ({
                id: item.school_code,
                code: item.school_code,
                name: item.school_name,
                category: "大專院校" as const
            })),
        [directory.schools]
    );

    const errors = {
        year: year ? null : "請選擇申請學年度。",
        school: school.trim() ? null : "請輸入學校名稱。",
        program: program.trim() ? null : "請輸入系所名稱。",
        items: items.map((item) => ({
            name: item.name.trim() ? null : "請輸入項目名稱。",
            file: item.file || item.existing ? null : "請上傳 PDF 或圖片檔案。"
        }))
    };
    const valid =
        !errors.year &&
        !errors.school &&
        !errors.program &&
        errors.items.every((item) => !item.name && !item.file);
    const shown = (message: string | null) => (showErrors ? message : null);

    const activeCompression = useRef<string | null>(null);
    const [compressing, setCompressing] = useState<string | null>(null);
    const [redacting, setRedacting] = useState<{ key: string; source: RedactionSource } | null>(
        null
    );

    const updateItem = (key: string, update: Partial<DraftItem>) =>
        setItems((current) =>
            current.map((item) => (item.key === key ? { ...item, ...update } : item))
        );

    async function pickFile(key: string, picked: File) {
        if (activeCompression.current || saving) return;
        const image = isRedactableImage(picked);
        if (!isPdfFile(picked) && !image) return setError("只能上傳 PDF 或 JPG、PNG、WebP 圖片。");
        setError(null);
        activeCompression.current = key;
        setCompressing(key);
        let file = picked;
        try {
            if (image) file = await imageToPdf(picked);
        } catch {
            setError("這張圖片無法讀取，請換一張或先轉成 PDF。");
            activeCompression.current = null;
            setCompressing(null);
            return;
        }
        if (file.size <= PORTFOLIO_FILE_MAX_BYTES) {
            updateItem(key, { file, redacted: false });
            activeCompression.current = null;
            setCompressing(null);
            return;
        }
        try {
            const compressed = await compressPortfolioPDF(file, PORTFOLIO_FILE_MAX_BYTES);
            if (compressed) updateItem(key, { file: compressed, redacted: false });
            else setError(`PDF 自動壓縮後仍超過 ${maxSizeLabel} 上限。`);
        } catch {
            setError("這份 PDF 無法自動壓縮，請確認檔案可開啟且沒有密碼保護。");
        } finally {
            activeCompression.current = null;
            setCompressing(null);
        }
    }

    function openRedaction(item: DraftItem) {
        if (activeCompression.current || saving) return;
        if (item.file) setRedacting({ key: item.key, source: { file: item.file } });
        else if (item.existing)
            setRedacting({
                key: item.key,
                source: { itemID: item.existing.id, fileName: item.existing.file_name }
            });
    }

    function save(submit: boolean) {
        if (activeCompression.current || saving || redacting) return;
        setShowErrors(true);
        if (!valid) return;
        void run(async () => {
            const { data } = await savePortfolio(
                {
                    academic_year: Number(year),
                    school_name: school,
                    program_name: program,
                    visibility,
                    items: items.map((item) => ({
                        id: item.existing?.id,
                        name: item.name,
                        file: item.file
                    }))
                },
                savedID
            );
            setSavedID(data.id);
            // Files are stored now; keep the saved items so a retry doesn't
            // upload them again.
            setItems(data.items.map((item) => ({ key: item.id, existing: item, name: item.name })));
            if (submit) await submitPortfolio(data.id);
            router.push(OVERVIEW_HREF);
        });
    }

    const shared = visibility !== "private";
    const reviewed = portfolio?.review_status === "approved" && shared;

    return (
        <form
            noValidate
            className="flex flex-col gap-8"
            onSubmit={(event) => {
                event.preventDefault();
                save(false);
            }}
        >
            <section aria-label="申請校系" className="flex flex-col gap-5">
                <div className="grid gap-5 sm:grid-cols-[12rem_minmax(0,1fr)]">
                    <Field label="申請學年度" required error={shown(errors.year)}>
                        <Select
                            value={year}
                            placeholder="請選擇"
                            options={yearOptions}
                            onChange={(event) => setYear(event.target.value)}
                        />
                    </Field>
                    <Field
                        label="學校名稱"
                        required
                        error={shown(errors.school ?? directory.error)}
                    >
                        <SchoolPicker
                            options={schoolOptions}
                            value={school}
                            selectedId={selectedSchool?.school_code ?? null}
                            onChange={setSchool}
                            onSelect={(option) => setSchool(option.name)}
                        />
                    </Field>
                </div>
                <Field
                    label="系所名稱"
                    required
                    hint={programs.length > 0 ? "可從建議中選擇，或直接輸入。" : undefined}
                    error={shown(errors.program)}
                >
                    <SearchPicker
                        value={program}
                        options={programOptions}
                        selectedId={program}
                        onChange={setProgram}
                        onSelect={(option) => setProgram(option.name)}
                        placeholder="例如「資訊工程學系」"
                        listLabel="系所推薦選項"
                        emptyPrompt="可直接輸入系所名稱。"
                        noMatches="沒有符合的系所，可直接使用輸入的名稱。"
                        showInitialOptions
                    />
                </Field>
            </section>

            {/* The divider is on a wrapper: on the fieldset it would cross the legend. */}
            <div className="border-t border-ink/10 pt-6">
                <FieldGroup label="分享範圍" required>
                    <RadioGroup
                        value={visibility}
                        onValueChange={(value) => setVisibility(value as PortfolioVisibility)}
                        options={[
                            {
                                value: "private",
                                label: "私人",
                                description: "只有自己看得到，不需要審核。"
                            },
                            {
                                value: "exchange",
                                label: "交換備審",
                                disabled: !verified,
                                description: verified ? (
                                    "同一屆且已通過身分驗證的交換參與者可以瀏覽，需經審核。"
                                ) : (
                                    <>
                                        需先
                                        <Link
                                            href="/account/verification"
                                            className="mx-1 text-ink underline underline-offset-4"
                                        >
                                            完成身分驗證
                                        </Link>
                                        才能交換。
                                    </>
                                )
                            },
                            {
                                value: "public",
                                label: "公開備審",
                                description: "所有人都能預覽與下載，需經審核。"
                            },
                            {
                                value: "public_exchange",
                                label: "公開並參與交換",
                                disabled: !verified,
                                description: "上傳一次即可公開，審核通過後也可參與同屆交換。"
                            }
                        ]}
                    />
                    {reviewed && (
                        <p className="font-sans text-sm text-copy-muted">
                            已分享的備審修改後需要重新送審，審核通過前其他人看不到這份備審。
                        </p>
                    )}
                </FieldGroup>
            </div>

            <section aria-labelledby="portfolio-items" className="flex flex-col gap-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-ink/10 pt-6">
                    <h2 id="portfolio-items" className="font-sans text-xl font-medium text-ink">
                        檔案
                    </h2>
                    <p className="font-sans text-sm text-copy-muted">
                        每個項目上傳一個 PDF 或圖片（圖片會轉成 PDF），單檔上限 {maxSizeLabel}
                        。超過時會自動將頁面轉成影像壓縮。上傳前可用「遮蔽個資」模糊姓名、身分證字號等資料。
                    </p>
                </div>
                {compressing && <p role="status">正在處理檔案…</p>}
                {redacting && (
                    <RedactionDialog
                        source={redacting.source}
                        onClose={() => setRedacting(null)}
                        onApply={(file) => {
                            updateItem(redacting.key, { file, redacted: true });
                            setRedacting(null);
                        }}
                    />
                )}
                <ol className="flex flex-col gap-4">
                    {items.map((item, index) => (
                        <ItemFields
                            key={item.key}
                            index={index}
                            item={item}
                            errors={showErrors ? errors.items[index] : undefined}
                            disabled={saving || compressing !== null}
                            removable={items.length > 1 && !compressing}
                            onRename={(name) => updateItem(item.key, { name })}
                            onPickFile={(file) => pickFile(item.key, file)}
                            onRedact={() => openRedaction(item)}
                            onRemove={() =>
                                setItems((current) =>
                                    current.filter((other) => other.key !== item.key)
                                )
                            }
                        />
                    ))}
                </ol>
                {items.length < PORTFOLIO_ITEM_LIMIT && (
                    <button
                        type="button"
                        onClick={() => setItems((current) => [...current, blankItem()])}
                        className="flex h-12 cursor-pointer items-center justify-center gap-2 rounded-[var(--radius-panel)] border border-dashed border-ink/25 font-sans text-base text-ink focus-ring transition-colors hover:border-ink/45 hover:bg-ink/5"
                    >
                        <Plus aria-hidden className="size-5" />
                        新增一個項目
                    </button>
                )}
            </section>

            <div className="flex flex-col gap-3 border-t border-ink/10 pt-6">
                <ErrorText>{error}</ErrorText>
                {showErrors && !valid && (
                    <ErrorText>還有欄位沒有填寫完成，請檢查上方標示的項目。</ErrorText>
                )}
                <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                    <Button asChild variant="secondary" size="base">
                        <Link href={OVERVIEW_HREF}>取消</Link>
                    </Button>
                    {shared ? (
                        <>
                            <Button
                                type="submit"
                                variant="secondary"
                                size="base"
                                disabled={saving || compressing !== null}
                            >
                                儲存草稿
                            </Button>
                            <SubmitReviewDialog
                                trigger={
                                    <Button
                                        type="button"
                                        size="base"
                                        disabled={saving || compressing !== null}
                                        onClick={(event) => {
                                            // Point out missing fields instead of
                                            // opening the checklist.
                                            if (!valid) {
                                                event.preventDefault();
                                                setShowErrors(true);
                                            }
                                        }}
                                    >
                                        {saving ? "處理中…" : "儲存並送出審核"}
                                    </Button>
                                }
                                onConfirm={() => save(true)}
                            />
                        </>
                    ) : (
                        <Button type="submit" size="base" disabled={saving || compressing !== null}>
                            {saving ? "儲存中…" : "儲存"}
                        </Button>
                    )}
                </div>
            </div>
        </form>
    );
}

function ItemFields({
    index,
    item,
    errors,
    removable,
    disabled,
    onRename,
    onPickFile,
    onRedact,
    onRemove
}: {
    index: number;
    item: DraftItem;
    errors?: { name: string | null; file: string | null };
    removable: boolean;
    disabled: boolean;
    onRename: (name: string) => void;
    onPickFile: (file: File) => void;
    onRedact: () => void;
    onRemove: () => void;
}) {
    const label = `項目 ${index + 1}`;
    const current = item.file
        ? {
              name: item.file.name,
              size: item.file.size,
              note: item.redacted ? "已遮蔽個資，尚未儲存" : "尚未儲存"
          }
        : item.existing && {
              name: item.existing.file_name,
              size: item.existing.file_size_bytes,
              note: `上傳於 ${formatDateTime(item.existing.updated_at)}`
          };

    return (
        <li className="flex flex-col gap-4 rounded-[var(--radius-panel)] border border-ink/10 bg-surface p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
                <h3 className="font-sans text-base font-medium text-ink">{label}</h3>
                {removable && (
                    <IconButton
                        type="button"
                        label={`移除${label}`}
                        icon={<Trash2 className="size-5" />}
                        className="size-10 text-copy-muted hover:bg-ink/5 hover:text-ink"
                        onClick={onRemove}
                    />
                )}
            </div>
            <Field label="項目名稱" required error={errors?.name}>
                <Input
                    value={item.name}
                    maxLength={PORTFOLIO_ITEM_NAME_MAX_LENGTH}
                    placeholder={`例如「自傳」，限 ${PORTFOLIO_ITEM_NAME_MAX_LENGTH} 字`}
                    onChange={(event) => onRename(event.target.value)}
                />
            </Field>
            <Field label="檔案" required error={errors?.file}>
                <div className="flex flex-col gap-3">
                    {current && (
                        <p className="flex min-w-0 items-center gap-2 font-sans text-sm text-copy-muted">
                            <FileText aria-hidden className="size-4 shrink-0" />
                            <span className="min-w-0 truncate text-ink">{current.name}</span>
                            <span className="shrink-0">
                                · {formatBytes(current.size)} · {current.note}
                            </span>
                        </p>
                    )}
                    <div className="flex flex-wrap items-center gap-3">
                        <FileUpload
                            accept={REDACTABLE_ACCEPT}
                            disabled={disabled}
                            label={current ? "更換檔案" : "上傳 PDF 或圖片"}
                            onFileSelected={onPickFile}
                        />
                        {current && (
                            <Button
                                type="button"
                                variant="secondary"
                                size="base"
                                disabled={disabled}
                                className="gap-2"
                                onClick={onRedact}
                            >
                                <EyeOff aria-hidden className="size-5" />
                                遮蔽個資
                            </Button>
                        )}
                    </div>
                </div>
            </Field>
        </li>
    );
}

/** Program names a school currently publishes, for suggestions only. */
function usePrograms(schoolCode?: string) {
    const [programs, setPrograms] = useState<{ code: string; names: string[] } | null>(null);
    useEffect(() => {
        if (!schoolCode) return;
        const controller = new AbortController();
        listAdmissionPrograms({ schoolCode, limit: 200, signal: controller.signal }).then(
            ({ data }) =>
                setPrograms({
                    code: schoolCode,
                    names: Array.from(new Set(data.map((item) => item.admission_program_name)))
                }),
            // Suggestions are optional; free text still works.
            () => undefined
        );
        return () => controller.abort();
    }, [schoolCode]);
    return useMemo(
        () => (programs && programs.code === schoolCode ? programs.names : []),
        [programs, schoolCode]
    );
}
