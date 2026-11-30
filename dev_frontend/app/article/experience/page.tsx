import { notFound, permanentRedirect } from "next/navigation";
import {
    getPublishedExperienceByShortID,
    getPublishedExperienceForPage
} from "../../lib/content-server";
import {
    experienceShortIDFromSlug,
    experienceShortIDFromUUID,
    experienceUUIDFromLegacySlug
} from "../../lib/experience-slug";

type LegacyExperiencePageProps = {
    searchParams: Promise<{ id?: string | string[] }>;
};

/** Permanently forward old ?id= links to the short UUID article path. */
export default async function LegacyExperienceArticlePage({
    searchParams
}: LegacyExperiencePageProps) {
    const { id: rawID } = await searchParams;
    const value = typeof rawID === "string" ? rawID.trim() : "";
    const legacyID = experienceUUIDFromLegacySlug(value);
    const shortID = experienceShortIDFromSlug(value);

    if (!legacyID && !shortID) notFound();

    const experience = legacyID
        ? await getPublishedExperienceForPage(legacyID)
        : await getPublishedExperienceByShortID(shortID!);
    if (!experience) notFound();

    permanentRedirect(`/article/experience/${experienceShortIDFromUUID(experience.id)}/`);
}
