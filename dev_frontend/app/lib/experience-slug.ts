const EXPERIENCE_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXPERIENCE_UUID_SUFFIX_PATTERN =
    /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const EXPERIENCE_SHORT_ID_PATTERN = /^([0-9a-f]{4})-([0-9a-f]{4})$/i;

/** Format the first eight UUID hex digits as the public article path ID. */
export function experienceShortIDFromUUID(id: string): string {
    if (!EXPERIENCE_UUID_PATTERN.test(id)) {
        throw new Error("Invalid experience UUID");
    }

    const firstEight = id.replaceAll("-", "").slice(0, 8).toLowerCase();
    return `${firstEight.slice(0, 4)}-${firstEight.slice(4)}`;
}

/** Read the short ID used by the current canonical article path. */
export function experienceShortIDFromSlug(slug: string): string | null {
    const match = slug.match(EXPERIENCE_SHORT_ID_PATTERN);
    return match ? `${match[1]}-${match[2]}`.toLowerCase() : null;
}

/** Read the full UUID suffix from old title-slug and UUID article paths. */
export function experienceUUIDFromLegacySlug(slug: string): string | null {
    return slug.match(EXPERIENCE_UUID_SUFFIX_PATTERN)?.[1]?.toLowerCase() ?? null;
}
