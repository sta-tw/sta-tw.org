"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Search } from "lucide-react";
import Button from "../../components/button";
import Checkbox from "../../components/checkbox";
import Field from "../../components/field";
import { Input, Textarea } from "../../components/input";
import Select from "../../components/select";
import { useAction } from "../../lib/use-resource";
import {
    createAccountSchoolDirectoryEntry,
    listAdminAccountSchoolDirectory,
    updateAccountSchoolDirectoryEntry,
    type AccountSchoolDirectoryEntry,
    type AccountSchoolType,
    type UnlistedSchoolSuggestion
} from "../../lib/api/school-directory";
import { useAdmin } from "../admin-context";
import {
    AdminPanel,
    AdminTable,
    Badge,
    describeError,
    ErrorText,
    LoadingState,
    Td,
    Th,
    inputClass
} from "../admin-ui";

const schoolTypeOptions = [
    { value: "university", label: "大專院校" },
    { value: "senior_high", label: "高中職" }
];

const schoolTypeLabel: Record<AccountSchoolType, string> = {
    university: "大專院校",
    senior_high: "高中職"
};

interface EditDraft {
    id: string;
    name: string;
    school_type: AccountSchoolType;
    is_active: boolean;
    reason: string;
}

export default function SchoolDirectoryView() {
    const { mfaCode } = useAdmin();
    const [entries, setEntries] = useState<AccountSchoolDirectoryEntry[] | null>(null);
    const [suggestions, setSuggestions] = useState<UnlistedSchoolSuggestion[]>([]);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [reloadVersion, setReloadVersion] = useState(0);
    const [query, setQuery] = useState("");
    const [typeFilter, setTypeFilter] = useState<"" | AccountSchoolType>("");
    const [name, setName] = useState("");
    const [schoolType, setSchoolType] = useState<AccountSchoolType>("university");
    const [createReason, setCreateReason] = useState("");
    const [createMessage, setCreateMessage] = useState<string | null>(null);
    const [edit, setEdit] = useState<EditDraft | null>(null);
    const createAction = useAction();
    const updateAction = useAction();

    const reload = useCallback(() => setReloadVersion((value) => value + 1), []);

    useEffect(() => {
        let ignore = false;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setLoading(true);
        setLoadError(null);
        listAdminAccountSchoolDirectory(mfaCode || undefined)
            .then((result) => {
                if (ignore) return;
                setEntries(result.data);
                setSuggestions(result.suggestions);
            })
            .catch((cause: unknown) => {
                if (!ignore) setLoadError(describeError(cause));
            })
            .finally(() => {
                if (!ignore) setLoading(false);
            });
        return () => {
            ignore = true;
        };
    }, [mfaCode, reloadVersion]);

    const visibleEntries = useMemo(() => {
        const normalizedQuery = query.trim().toLocaleLowerCase("zh-TW");
        return (entries ?? []).filter((entry) => {
            const matchesQuery =
                !normalizedQuery || entry.name.toLocaleLowerCase("zh-TW").includes(normalizedQuery);
            const matchesType = !typeFilter || entry.school_type === typeFilter;
            return matchesQuery && matchesType;
        });
    }, [entries, query, typeFilter]);

    async function handleCreate(event: FormEvent) {
        event.preventDefault();
        setCreateMessage(null);
        let profilesAssociated = 0;
        const ok = await createAction.run(async () => {
            const result = await createAccountSchoolDirectoryEntry(
                { name: name.trim(), school_type: schoolType, reason: createReason.trim() },
                mfaCode || undefined
            );
            profilesAssociated = result.profiles_associated;
            return result;
        });
        if (ok) {
            setName("");
            setCreateReason("");
            setCreateMessage(
                profilesAssociated
                    ? `已加入名錄，並將 ${profilesAssociated} 筆既有個人資料連結至標準校名。`
                    : "已加入名錄，目前沒有需要轉為標準校名的既有資料。"
            );
            reload();
        }
    }

    async function handleUpdate() {
        if (!edit) return;
        const ok = await updateAction.run(() =>
            updateAccountSchoolDirectoryEntry(
                edit.id,
                {
                    name: edit.name.trim(),
                    school_type: edit.school_type,
                    is_active: edit.is_active,
                    reason: edit.reason.trim()
                },
                mfaCode || undefined
            )
        );
        if (ok) {
            setEdit(null);
            reload();
        }
    }

    function applySuggestion(suggestion: UnlistedSchoolSuggestion, type: AccountSchoolType) {
        setName(suggestion.name);
        setSchoolType(type);
        document.getElementById("school-directory-new-name")?.focus();
    }

    return (
        <div className="flex flex-col gap-6">
            <header>
                <h1 className="font-serif text-3xl text-ink">學校名錄</h1>
                <p className="mt-2 max-w-3xl font-sans text-sm leading-6 text-copy-muted">
                    管理個人資料共用的大專院校與高中職名單。新增或修改名錄會寫入稽核紀錄；使用者選擇「未收錄學校」填寫的校名會彙整在下方供整理。
                </p>
            </header>

            <AdminPanel>
                <h2 className="font-serif text-xl text-ink">新增學校</h2>
                <form
                    onSubmit={handleCreate}
                    className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(12rem,1fr)]"
                >
                    <Field label="學校名稱" required>
                        <Input
                            id="school-directory-new-name"
                            value={name}
                            onChange={(event) => setName(event.target.value)}
                            maxLength={120}
                            placeholder="請輸入正式校名"
                        />
                    </Field>
                    <Field label="學校類別" required>
                        <Select
                            options={schoolTypeOptions}
                            value={schoolType}
                            onChange={(event) =>
                                setSchoolType(event.target.value as AccountSchoolType)
                            }
                        />
                    </Field>
                    <Field label="新增原因（稽核紀錄）" required className="lg:col-span-2">
                        <Textarea
                            value={createReason}
                            onChange={(event) => setCreateReason(event.target.value)}
                            maxLength={500}
                            placeholder="例如：依教育部名錄補入，或依使用者未收錄回報確認"
                        />
                    </Field>
                    <div className="flex flex-wrap items-center gap-3 lg:col-span-2">
                        <Button
                            type="submit"
                            size="base"
                            disabled={
                                createAction.pending !== null ||
                                !name.trim() ||
                                createReason.trim().length < 3
                            }
                        >
                            {createAction.pending ? "新增中…" : "新增至名錄"}
                        </Button>
                        <ErrorText>{createAction.error}</ErrorText>
                        {createMessage ? (
                            <p role="status" className="font-sans text-sm text-copy-muted">
                                {createMessage}
                            </p>
                        ) : null}
                    </div>
                </form>
            </AdminPanel>

            <AdminPanel>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                        <h2 className="font-serif text-xl text-ink">未收錄校名回報</h2>
                        <p className="mt-1 font-sans text-sm text-copy-muted">
                            依填寫校名彙整人數，僅管理員可見，不顯示提交者帳號。
                        </p>
                    </div>
                    <Badge>{suggestions.length} 個名稱</Badge>
                </div>
                {suggestions.length ? (
                    <ul className="mt-4 flex flex-col divide-y divide-ink/10">
                        {suggestions.map((suggestion) => (
                            <li
                                key={suggestion.name}
                                className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                            >
                                <div>
                                    <p className="font-sans font-medium text-ink">
                                        {suggestion.name}
                                    </p>
                                    <p className="mt-1 font-sans text-xs text-copy-muted">
                                        {suggestion.profiles_count} 筆個人資料
                                    </p>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="secondary"
                                        onClick={() => applySuggestion(suggestion, "university")}
                                    >
                                        加入大專院校
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="secondary"
                                        onClick={() => applySuggestion(suggestion, "senior_high")}
                                    >
                                        加入高中職
                                    </Button>
                                </div>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="mt-4 font-sans text-sm text-copy-muted">
                        目前沒有待整理的未收錄校名。
                    </p>
                )}
            </AdminPanel>

            <AdminPanel>
                <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                    <div>
                        <h2 className="font-serif text-xl text-ink">名錄項目</h2>
                        <p className="mt-1 font-sans text-sm text-copy-muted">
                            {entries
                                ? `共 ${entries.length} 間，搜尋結果 ${visibleEntries.length} 間。`
                                : "載入名錄中。"}
                        </p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-[minmax(14rem,1fr)_12rem]">
                        <label className="relative">
                            <span className="sr-only">搜尋學校</span>
                            <Search
                                aria-hidden
                                className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-copy-muted"
                            />
                            <input
                                className={`${inputClass} w-full pl-9`}
                                value={query}
                                onChange={(event) => setQuery(event.target.value)}
                                placeholder="搜尋校名"
                            />
                        </label>
                        <Select
                            options={schoolTypeOptions}
                            value={typeFilter}
                            onChange={(event) =>
                                setTypeFilter(event.target.value as "" | AccountSchoolType)
                            }
                            placeholder="全部類別"
                        />
                    </div>
                </div>

                {loading && entries === null ? <LoadingState label="正在載入學校名錄…" /> : null}
                {loadError ? (
                    <div className="mt-4">
                        <ErrorText>{loadError}</ErrorText>
                    </div>
                ) : null}
                {updateAction.error ? (
                    <div className="mt-4">
                        <ErrorText>{updateAction.error}</ErrorText>
                    </div>
                ) : null}
                {entries ? (
                    <div className="mt-4">
                        <AdminTable
                            minWidth={960}
                            isEmpty={!visibleEntries.length}
                            emptyLabel="找不到符合條件的學校。"
                        >
                            <tr>
                                <Th>校名</Th>
                                <Th>類別</Th>
                                <Th>狀態</Th>
                                <Th>更新時間</Th>
                                <Th>操作</Th>
                            </tr>
                            {visibleEntries.map((entry) => (
                                <tr key={entry.id}>
                                    {edit?.id === entry.id ? (
                                        <>
                                            <Td>
                                                <Input
                                                    value={edit.name}
                                                    maxLength={120}
                                                    onChange={(event) =>
                                                        setEdit({
                                                            ...edit,
                                                            name: event.target.value
                                                        })
                                                    }
                                                />
                                                <Input
                                                    className="mt-2"
                                                    value={edit.reason}
                                                    maxLength={500}
                                                    onChange={(event) =>
                                                        setEdit({
                                                            ...edit,
                                                            reason: event.target.value
                                                        })
                                                    }
                                                    placeholder="修改原因（至少 3 字）"
                                                />
                                            </Td>
                                            <Td>
                                                <Select
                                                    options={schoolTypeOptions}
                                                    value={edit.school_type}
                                                    onChange={(event) =>
                                                        setEdit({
                                                            ...edit,
                                                            school_type: event.target
                                                                .value as AccountSchoolType
                                                        })
                                                    }
                                                />
                                            </Td>
                                            <Td>
                                                <Checkbox
                                                    label={edit.is_active ? "啟用" : "停用"}
                                                    checked={edit.is_active}
                                                    onCheckedChange={(is_active) =>
                                                        setEdit({ ...edit, is_active })
                                                    }
                                                />
                                            </Td>
                                            <Td>
                                                {new Date(entry.updated_at).toLocaleDateString(
                                                    "zh-TW"
                                                )}
                                            </Td>
                                            <Td>
                                                <div className="flex gap-2">
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        disabled={
                                                            updateAction.pending !== null ||
                                                            !edit.name.trim() ||
                                                            edit.reason.trim().length < 3
                                                        }
                                                        onClick={() => void handleUpdate()}
                                                    >
                                                        儲存
                                                    </Button>
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="secondary"
                                                        onClick={() => setEdit(null)}
                                                    >
                                                        取消
                                                    </Button>
                                                </div>
                                            </Td>
                                        </>
                                    ) : (
                                        <>
                                            <Td>{entry.name}</Td>
                                            <Td>{schoolTypeLabel[entry.school_type]}</Td>
                                            <Td>
                                                <Badge
                                                    tone={entry.is_active ? "positive" : "neutral"}
                                                >
                                                    {entry.is_active ? "啟用中" : "已停用"}
                                                </Badge>
                                            </Td>
                                            <Td>
                                                {new Date(entry.updated_at).toLocaleDateString(
                                                    "zh-TW"
                                                )}
                                            </Td>
                                            <Td>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="secondary"
                                                    onClick={() =>
                                                        setEdit({ ...entry, reason: "" })
                                                    }
                                                >
                                                    編輯
                                                </Button>
                                            </Td>
                                        </>
                                    )}
                                </tr>
                            ))}
                        </AdminTable>
                    </div>
                ) : null}
            </AdminPanel>
        </div>
    );
}
