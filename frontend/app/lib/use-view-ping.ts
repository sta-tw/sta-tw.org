"use client";

import { useEffect } from "react";
import { recordView, type ViewTarget } from "./api/views";

/** One uninterrupted visible stretch this long counts as a view… */
const CONTINUOUS_THRESHOLD_MS = 180_000;
/** …otherwise visible time added up across interruptions has to reach this. */
const CUMULATIVE_THRESHOLD_MS = 300_000;

const STORAGE_PREFIX = "sta:view-time:";

function readStored(key: string) {
    try {
        return Number(window.sessionStorage.getItem(STORAGE_PREFIX + key)) || 0;
    } catch {
        return 0;
    }
}

function writeStored(key: string, value: number | null) {
    try {
        if (value === null) window.sessionStorage.removeItem(STORAGE_PREFIX + key);
        else window.sessionStorage.setItem(STORAGE_PREFIX + key, String(value));
    } catch {
        // Storage can be unavailable; the view then only counts within this page.
    }
}

/** Records one view of `target`/`id` after 3 minutes of continuous visible
 * time, or 5 minutes of visible time in total when the reading is broken up
 * (background tabs and leaving the page pause it; the total survives
 * navigation within the tab). Sends at most once per tab session; failures
 * are ignored. Pass a null id to skip. */
export function useViewPing(target: ViewTarget, id: string | null | undefined) {
    useEffect(() => {
        if (!id) return;
        const key = `${target}:${id}`;
        if (pinged.has(key)) return;

        let totalMs = readStored(key);
        let visibleSince: number | null = null;
        let timer: number | undefined;

        const send = () => {
            if (pinged.has(key)) return;
            pinged.add(key);
            stop();
            writeStored(key, null);
            recordView(target, id).catch(() => undefined);
        };
        const start = () => {
            if (visibleSince !== null) return;
            visibleSince = Date.now();
            const wait = Math.min(CONTINUOUS_THRESHOLD_MS, CUMULATIVE_THRESHOLD_MS - totalMs);
            timer = window.setTimeout(send, Math.max(0, wait));
        };
        const pause = () => {
            if (visibleSince === null) return;
            totalMs += Date.now() - visibleSince;
            visibleSince = null;
            window.clearTimeout(timer);
            if (!pinged.has(key)) writeStored(key, totalMs);
        };
        const stop = () => {
            pause();
            document.removeEventListener("visibilitychange", onVisibilityChange);
        };
        function onVisibilityChange() {
            if (document.visibilityState === "visible") start();
            else pause();
        }

        document.addEventListener("visibilitychange", onVisibilityChange);
        if (document.visibilityState === "visible") start();
        return stop;
    }, [target, id]);
}

/** Targets already counted in this tab since it loaded the app. */
const pinged = new Set<string>();
