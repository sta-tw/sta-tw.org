"use client";

import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Input } from "./input";
import { listAllSchools, type AdmissionSchool } from "../lib/api/admissions";
import { describeError } from "../lib/describe-error";
import { useResource, type ResourceState } from "../lib/use-resource";

export interface SchoolDirectory {
    status: ResourceState<AdmissionSchool[]>["status"];
    /** Null until loaded. */
    schools: AdmissionSchool[] | null;
    /** User-facing load error, if any. */
    error: string | null;
}

interface SearchOption {
    id: string;
    name: string;
    category?: string;
    code?: string;
}

export interface SchoolOption extends SearchOption {
    category: "大專院校" | "高中職" | "其他" | "特殊選項";
    /** Official school code, also searchable. */
    code?: string;
}

// The directory is effectively static: share one request across the
// account pages (dropped on failure so a retry refetches).
let schoolsRequest: Promise<AdmissionSchool[]> | null = null;
function loadSchools() {
    schoolsRequest ??= listAllSchools()
        .then(({ data }) => data)
        .catch((cause: unknown) => {
            schoolsRequest = null;
            throw cause;
        });
    return schoolsRequest;
}

/** The admission-school directory, whose codes are used by verification. */
export function useSchoolDirectory(): SchoolDirectory {
    const { state } = useResource(loadSchools);
    return {
        status: state.status,
        schools: state.status === "ready" ? state.data : null,
        error: state.status === "error" ? describeError(state.error) : null
    };
}

export function findSchoolByName(schools: AdmissionSchool[] | null, name: string) {
    const trimmed = name.trim();
    return schools?.find((school) => school.school_name === trimmed);
}

export function findSchoolByCode(schools: AdmissionSchool[] | null, code?: string) {
    return schools?.find((school) => school.school_code === code);
}

function normalizeSearchText(value: string) {
    return value
        .normalize("NFKC")
        .toLocaleLowerCase("zh-TW")
        .replaceAll("台", "臺")
        .replace(/[^\p{L}\p{N}]/gu, "");
}

function isSubsequence(query: string, value: string) {
    const queryCharacters = [...query];
    let queryIndex = 0;
    for (const character of value) {
        if (character === queryCharacters[queryIndex]) queryIndex += 1;
        if (queryIndex === queryCharacters.length) return true;
    }
    return false;
}

function matchRank(option: SearchOption, query: string) {
    const name = normalizeSearchText(option.name);
    const code = normalizeSearchText(option.code ?? "");
    const category = normalizeSearchText(option.category ?? "");
    const candidates = [name, code, category].filter(Boolean);
    if (candidates.some((candidate) => candidate === query)) return 0;
    if (candidates.some((candidate) => candidate.startsWith(query))) return 1;
    if (candidates.some((candidate) => candidate.includes(query))) return 2;
    if (candidates.some((candidate) => isSubsequence(query, candidate))) return 3;
    return null;
}

function searchOptions<T extends SearchOption>(options: T[], value: string, showInitialOptions: boolean) {
    const query = normalizeSearchText(value);
    const specialOptions = options.filter((option) => option.category === "特殊選項");
    if (!query) return showInitialOptions ? options.slice(0, 10) : specialOptions;

    const ranked = options
        .filter((option) => option.category !== "特殊選項")
        .map((option) => ({ option, rank: matchRank(option, query) }))
        .filter((result): result is { option: T; rank: number } => result.rank !== null)
        .sort(
            (a, b) =>
                a.rank - b.rank ||
                normalizeSearchText(a.option.name).length -
                    normalizeSearchText(b.option.name).length ||
                a.option.name.localeCompare(b.option.name, "zh-Hant")
        )
        .map(({ option }) => option);
    return [...ranked.slice(0, 10), ...specialOptions];
}

/** Searchable school combobox. A value becomes canonical only after the user
 * explicitly chooses one of the suggestions. Use inside a Field. */
type PickerProps<T extends SearchOption> = {
    options: T[];
    value: string;
    selectedId: string | null;
    onChange: (name: string) => void;
    onSelect: (option: T) => void;
    disabled?: boolean;
    placeholder?: string;
};

export default function SchoolPicker(props: PickerProps<SchoolOption>) {
    return (
        <SearchPicker
            {...props}
            placeholder={props.placeholder ?? "輸入關鍵字搜尋學校"}
            listLabel="學校推薦選項"
            emptyPrompt="輸入至少一個字，顯示推薦學校。"
            noMatches="沒有符合的學校，請調整關鍵字，或選「未收錄學校」並填寫校名。"
        />
    );
}

export function SearchPicker<T extends SearchOption>({
    options,
    value,
    selectedId,
    onChange,
    onSelect,
    disabled,
    placeholder,
    listLabel,
    emptyPrompt,
    noMatches,
    showInitialOptions = false
}: PickerProps<T> & {
    listLabel: string;
    emptyPrompt: string;
    noMatches: string;
    showInitialOptions?: boolean;
}) {
    const listId = useId();
    const rootRef = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(-1);
    const matches = useMemo(
        () => searchOptions(options, value, showInitialOptions),
        [options, value, showInitialOptions]
    );
    const activeOptionId =
        open && activeIndex >= 0 && matches[activeIndex]
            ? `${listId}-option-${activeIndex}`
            : undefined;

    function selectOption(option: T) {
        onSelect(option);
        setOpen(false);
        setActiveIndex(-1);
    }

    function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
            setActiveIndex((current) =>
                matches.length ? Math.min(current + 1, matches.length - 1) : -1
            );
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            setActiveIndex((current) =>
                matches.length ? (current < 0 ? matches.length - 1 : Math.max(current - 1, 0)) : -1
            );
        } else if (event.key === "Enter" && open) {
            event.preventDefault();
            const option = matches[activeIndex];
            if (option) selectOption(option);
        } else if (event.key === "Escape" && open) {
            event.preventDefault();
            setOpen(false);
            setActiveIndex(-1);
        }
    }

    return (
        <div
            ref={rootRef}
            className="relative"
            onBlur={(event) => {
                const relatedTarget = event.relatedTarget;
                if (relatedTarget instanceof Node && event.currentTarget.contains(relatedTarget)) {
                    return;
                }
                // Let a pointer click on a suggestion finish before hiding the list.
                window.setTimeout(() => {
                    if (!rootRef.current?.contains(document.activeElement)) setOpen(false);
                }, 0);
            }}
        >
            <Input
                role="combobox"
                aria-autocomplete="list"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-controls={open && matches.length > 0 ? listId : undefined}
                aria-activedescendant={activeOptionId}
                value={value}
                onFocus={() => setOpen(true)}
                onChange={(event) => {
                    onChange(event.target.value);
                    setOpen(true);
                    setActiveIndex(-1);
                }}
                onKeyDown={handleKeyDown}
                placeholder={placeholder}
                autoComplete="off"
                disabled={disabled}
            />
            {open && (
                <div
                    className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-[var(--radius-control)] border border-ink/15 bg-surface shadow-lg"
                >
                    {matches.length ? (
                        <ul
                            id={listId}
                            role="listbox"
                            aria-label={listLabel}
                            className="max-h-72 overflow-y-auto py-1"
                        >
                            {matches.map((option, index) => (
                                <li
                                    id={`${listId}-option-${index}`}
                                    key={option.id}
                                    role="option"
                                    aria-selected={option.id === selectedId}
                                    className={`flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 font-sans text-sm ${
                                        index === activeIndex
                                            ? "bg-ink/10 text-ink"
                                            : "text-ink hover:bg-ink/[0.05]"
                                    }`}
                                    onMouseEnter={() => setActiveIndex(index)}
                                    onMouseDown={(event) => event.preventDefault()}
                                    onClick={() => selectOption(option)}
                                >
                                    <span className="min-w-0 break-words">{option.name}</span>
                                    {option.category && (
                                        <span className="shrink-0 text-xs text-copy-muted">
                                            {option.category}
                                        </span>
                                    )}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p role="status" className="px-4 py-3 font-sans text-sm text-copy-muted">
                            {normalizeSearchText(value) ? noMatches : emptyPrompt}
                        </p>
                    )}
                </div>
            )}
        </div>
    );
}
