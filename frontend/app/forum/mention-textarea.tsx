"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ComponentPropsWithoutRef } from "react";
import { twMerge } from "tailwind-merge";
import { Textarea } from "../components/input";
import { listMentionSuggestions, type MentionSuggestion } from "../lib/api/forum";

/** `@` is a mention trigger only at the start of the text or after a character
 * that cannot belong to a username (so `a@b.com` never opens the list). */
const mentionTokenPattern = /(?:^|[^A-Za-z0-9_.@-])@([A-Za-z0-9_.-]{0,32})$/;
const debounceMs = 200;
// Mirror the backend's ParseMentions: it ignores fenced blocks (an unclosed
// fence runs to the end of the text) and single-line inline code spans.
const fencedCodePattern = /```[\s\S]*?(?:```|$)/g;
const inlineCodePattern = /`[^`\n]*`/g;

function isInsideCode(text: string, index: number): boolean {
    for (const match of text.matchAll(fencedCodePattern)) {
        const from = match.index ?? 0;
        if (index >= from && index < from + match[0].length) return true;
    }
    // Blank out fences (keeping newlines and offsets) before looking for spans.
    const masked = text.replace(fencedCodePattern, (block) => block.replace(/[^\n]/g, " "));
    for (const match of masked.matchAll(inlineCodePattern)) {
        const from = match.index ?? 0;
        if (index >= from && index < from + match[0].length) return true;
    }
    return false;
}

interface MentionToken {
    /** Index of the `@` character. */
    start: number;
    /** Caret position (end of the typed query). */
    end: number;
    query: string;
}

function findMentionToken(text: string, caret: number): MentionToken | null {
    const before = text.slice(0, caret);
    const match = mentionTokenPattern.exec(before);
    if (!match) return null;
    const query = match[1];
    const start = caret - query.length - 1;
    if (isInsideCode(text, start)) return null;
    return { start, end: caret, query };
}

interface MentionTextareaProps
    extends Omit<ComponentPropsWithoutRef<"textarea">, "value" | "onChange"> {
    value: string;
    onValueChange: (value: string) => void;
}

/** A Textarea that suggests accounts after an `@`. Suggestion failures are
 * silent: typing and submitting never depend on them. */
export default function MentionTextarea({
    value,
    onValueChange,
    className,
    onKeyDown,
    onKeyUp,
    onClick,
    onBlur,
    onCompositionStart,
    onCompositionEnd,
    ...props
}: MentionTextareaProps) {
    const listId = useId();
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const composingRef = useRef(false);
    const pendingCaretRef = useRef<number | null>(null);
    const dismissedStartRef = useRef<number | null>(null);
    const [token, setToken] = useState<MentionToken | null>(null);
    const listPointerRef = useRef(false);
    // Removes the one-shot window listeners registered by a press on the list.
    const releaseListeners = useRef<(() => void) | null>(null);
    useEffect(() => () => releaseListeners.current?.(), []);
    // Results are tagged with the query they answer, so a result for "al" is
    // never shown (or selectable) once the text has moved on to "alx".
    const [result, setResult] = useState<{ query: string; items: MentionSuggestion[] } | null>(
        null
    );
    const [active, setActive] = useState(0);

    const query = token?.query ?? null;
    const items = result && result.query === query ? result.items : [];

    // Debounced lookup; cleanup aborts the previous request so a slow, stale
    // response can never replace the result for the current query.
    useEffect(() => {
        if (query === null) return;
        const controller = new AbortController();
        const timer = window.setTimeout(() => {
            listMentionSuggestions(query, controller.signal)
                .then(({ data }) => {
                    if (controller.signal.aborted) return;
                    setResult({ query, items: data });
                    setActive(0);
                })
                .catch(() => {
                    if (!controller.signal.aborted) setResult({ query, items: [] });
                });
        }, debounceMs);
        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [query]);

    // Restore the caret after a programmatic value change.
    useLayoutEffect(() => {
        const caret = pendingCaretRef.current;
        const element = textareaRef.current;
        if (caret === null || !element) return;
        pendingCaretRef.current = null;
        element.setSelectionRange(caret, caret);
    }, [value]);

    const close = useCallback(() => {
        setToken(null);
        setResult(null);
    }, []);

    const sync = useCallback(
        (element: HTMLTextAreaElement) => {
            textareaRef.current = element;
            if (composingRef.current) return;
            const next =
                element.selectionStart === element.selectionEnd
                    ? findMentionToken(element.value, element.selectionStart)
                    : null;
            if (!next) {
                dismissedStartRef.current = null;
                close();
                return;
            }
            if (dismissedStartRef.current === next.start) return;
            setToken(next);
        },
        [close]
    );

    function select(item: MentionSuggestion) {
        const element = textareaRef.current;
        if (!token || !element) return;
        // Replace `@query` plus the run of username characters directly right of
        // the caret (caret inside `@al|ice`). Interior periods belong to the
        // username, but periods ending the run are sentence punctuation: they
        // are kept and placed before the added space (`@al|ice.` -> `@alice. `).
        let runEnd = token.end;
        while (runEnd < value.length && /[A-Za-z0-9_.-]/.test(value[runEnd])) runEnd++;
        let end = runEnd;
        while (end > token.end && value[end - 1] === ".") end--;
        const insertion = `@${item.username}${value.slice(end, runEnd)} `;
        const next = value.slice(0, token.start) + insertion + value.slice(runEnd);
        pendingCaretRef.current = token.start + insertion.length;
        dismissedStartRef.current = null;
        close();
        onValueChange(next);
        element.focus();
    }

    const open = token !== null && items.length > 0;
    const activeIndex = Math.min(active, Math.max(items.length - 1, 0));
    const activeId = open ? `${listId}-option-${activeIndex}` : undefined;

    return (
        <div className="relative">
            <Textarea
                {...props}
                value={value}
                className={className}
                aria-autocomplete="list"
                aria-controls={open ? listId : undefined}
                aria-activedescendant={activeId}
                onChange={(event) => {
                    onValueChange(event.target.value);
                    sync(event.target);
                }}
                onKeyUp={(event) => {
                    onKeyUp?.(event);
                    // Caret moves (arrows, Home/End) do not fire onChange; the
                    // navigation keys handled below must not re-sync.
                    if (open && ["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(event.key))
                        return;
                    sync(event.currentTarget);
                }}
                onClick={(event) => {
                    onClick?.(event);
                    sync(event.currentTarget);
                }}
                onCompositionStart={(event) => {
                    onCompositionStart?.(event);
                    composingRef.current = true;
                }}
                onCompositionEnd={(event) => {
                    onCompositionEnd?.(event);
                    composingRef.current = false;
                    sync(event.currentTarget);
                }}
                onKeyDown={(event) => {
                    onKeyDown?.(event);
                    if (event.defaultPrevented || !open || event.nativeEvent.isComposing) return;
                    if (event.key === "ArrowDown") {
                        event.preventDefault();
                        setActive((activeIndex + 1) % items.length);
                    } else if (event.key === "ArrowUp") {
                        event.preventDefault();
                        setActive((activeIndex - 1 + items.length) % items.length);
                    } else if (
                        (event.key === "Enter" || event.key === "Tab") &&
                        !event.shiftKey &&
                        !event.ctrlKey &&
                        !event.metaKey &&
                        !event.altKey
                    ) {
                        event.preventDefault();
                        select(items[activeIndex]);
                    } else if (event.key === "Escape") {
                        event.preventDefault();
                        dismissedStartRef.current = token?.start ?? null;
                        close();
                    }
                }}
                onBlur={(event) => {
                    onBlur?.(event);
                    // Pressing the list's scrollbar/padding must not dismiss it.
                    if (listPointerRef.current) {
                        event.currentTarget.focus();
                        return;
                    }
                    close();
                }}
            />
            {open ? (
                <ul
                    id={listId}
                    role="listbox"
                    aria-label="可提及的帳號"
                    // Keep focus in the textarea for every press inside the list
                    // (scrollbar, padding, options); the flag covers browsers that
                    // blur anyway.
                    onMouseDown={(event) => {
                        event.preventDefault();
                        listPointerRef.current = true;
                        // Released outside the list, cancelled, or the pointer left
                        // the browser window: clear at the window level so a later
                        // real blur is not swallowed.
                        releaseListeners.current?.();
                        const clear = () => {
                            listPointerRef.current = false;
                            window.removeEventListener("pointerup", clear, true);
                            window.removeEventListener("pointercancel", clear, true);
                            window.removeEventListener("blur", clear, true);
                            releaseListeners.current = null;
                        };
                        window.addEventListener("pointerup", clear, true);
                        window.addEventListener("pointercancel", clear, true);
                        window.addEventListener("blur", clear, true);
                        releaseListeners.current = clear;
                    }}
                    className="absolute top-full right-0 left-0 z-20 mt-1 max-h-64 overflow-y-auto rounded-[var(--radius-control)] border border-ink/10 bg-surface py-1 shadow-[var(--shadow-card)]"
                >
                    {items.map((item, index) => (
                        <li
                            key={item.username}
                            id={`${listId}-option-${index}`}
                            role="option"
                            aria-selected={index === activeIndex}
                            // click (not mousedown) so dragging the scrollbar or
                            // scrolling by touch never selects an option.
                            onClick={() => select(item)}
                            onMouseEnter={() => setActive(index)}
                            className={twMerge(
                                "flex cursor-pointer items-baseline gap-2 px-4 py-2 font-sans text-sm",
                                index === activeIndex ? "bg-ink/5" : undefined
                            )}
                        >
                            <span className="min-w-0 truncate font-medium text-ink">
                                {item.display_name || item.username}
                            </span>
                            <span className="min-w-0 shrink-0 truncate text-copy-muted">
                                @{item.username}
                            </span>
                        </li>
                    ))}
                </ul>
            ) : null}
            <span role="status" aria-live="polite" className="sr-only">
                {open ? `${items.length} 個候選` : ""}
            </span>
        </div>
    );
}
