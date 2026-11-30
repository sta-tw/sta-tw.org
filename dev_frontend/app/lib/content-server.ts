import "server-only";
import { cache } from "react";
import type { Experience } from "./api/content";

const API_BASE_URL = (
    process.env.STA_INTERNAL_API_BASE_URL ||
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    "http://localhost:8080"
).replace(/\/$/, "");

/** Load a published article on the server so search engines receive its content and metadata. */
export const getPublishedExperienceForPage = cache(
    async (experienceID: string): Promise<Experience | null> => {
        const response = await fetch(
            `${API_BASE_URL}/api/v1/experiences/${encodeURIComponent(experienceID)}`,
            {
                headers: { Accept: "application/json" },
                cache: "no-store"
            }
        );

        if (response.status === 400 || response.status === 404) return null;
        if (!response.ok) {
            throw new Error(`Failed to load published experience (${response.status})`);
        }

        const payload = (await response.json()) as { data: Experience };
        return payload.data;
    }
);

/** Resolve an eight-character public article ID without guessing on collisions. */
export const getPublishedExperienceByShortID = cache(
    async (shortID: string): Promise<Experience | null> => {
        const compactShortID = shortID.replaceAll("-", "").toLowerCase();
        if (!/^[0-9a-f]{8}$/.test(compactShortID)) return null;

        let cursor: string | undefined;
        const visitedCursors = new Set<string>();
        let match: Experience | null = null;

        do {
            const query = new URLSearchParams({ limit: "100" });
            if (cursor) query.set("cursor", cursor);

            const response = await fetch(`${API_BASE_URL}/api/v1/experiences?${query}`, {
                headers: { Accept: "application/json" },
                cache: "no-store"
            });

            if (response.status === 400 || response.status === 404) return null;
            if (!response.ok) {
                throw new Error(`Failed to resolve published experience (${response.status})`);
            }

            const page = (await response.json()) as {
                data: Experience[];
                next_cursor?: string;
            };

            for (const experience of page.data) {
                const compactID = experience.id.replaceAll("-", "").toLowerCase();
                if (!compactID.startsWith(compactShortID)) continue;
                if (match && match.id !== experience.id) return null;
                match = experience;
            }

            cursor = page.next_cursor || undefined;
            if (cursor) {
                if (visitedCursors.has(cursor)) {
                    throw new Error("Published experience pagination cursor repeated");
                }
                visitedCursors.add(cursor);
            }
        } while (cursor);

        return match;
    }
);
