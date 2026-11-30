import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import {
    getPublishedExperienceByShortID,
    getPublishedExperienceForPage
} from "../../../lib/content-server";
import {
    experienceShortIDFromSlug,
    experienceShortIDFromUUID,
    experienceUUIDFromLegacySlug
} from "../../../lib/experience-slug";
import ExperienceView from "../experience-slug-view";

type ExperiencePageProps = {
    params: Promise<{ slug: string }>;
};

const fallbackTitle = "心得文章 | S.T.A 特殊選才資源網";

export async function generateMetadata({ params }: ExperiencePageProps): Promise<Metadata> {
    const { slug } = await params;
    const normalizedSlug = decodeRouteSlug(slug);
    const legacyID = experienceUUIDFromLegacySlug(normalizedSlug);
    const shortID = experienceShortIDFromSlug(normalizedSlug);
    if (!legacyID && !shortID) {
        return { title: fallbackTitle, robots: { index: false, follow: false } };
    }

    const experience = legacyID
        ? await getPublishedExperienceForPage(legacyID)
        : await getPublishedExperienceByShortID(shortID!);
    if (!experience) return { title: fallbackTitle, robots: { index: false, follow: false } };

    const canonicalPath = `/article/experience/${experienceShortIDFromUUID(experience.id)}/`;
    const description = experience.summary?.trim() || makeDescription(experience.body);

    return {
        title: `${experience.title} | 心得文章 | S.T.A 特殊選才資源網`,
        description,
        alternates: { canonical: canonicalPath },
        openGraph: {
            type: "article",
            locale: "zh_TW",
            siteName: "S.T.A 特殊選才資源網",
            title: experience.title,
            description,
            url: canonicalPath,
            modifiedTime: experience.updated_at
        },
        twitter: {
            card: "summary",
            title: experience.title,
            description
        }
    };
}

export default async function ExperienceArticlePage({ params }: ExperiencePageProps) {
    const { slug } = await params;
    const normalizedSlug = decodeRouteSlug(slug);
    const legacyID = experienceUUIDFromLegacySlug(normalizedSlug);
    const shortID = experienceShortIDFromSlug(normalizedSlug);
    if (!legacyID && !shortID) notFound();

    const experience = legacyID
        ? await getPublishedExperienceForPage(legacyID)
        : await getPublishedExperienceByShortID(shortID!);
    if (!experience) notFound();

    const canonicalShortID = experienceShortIDFromUUID(experience.id);
    if (normalizedSlug !== canonicalShortID) {
        permanentRedirect(`/article/experience/${canonicalShortID}/`);
    }

    return <ExperienceView experience={experience} />;
}

function decodeRouteSlug(slug: string): string {
    try {
        return decodeURIComponent(slug);
    } catch {
        return slug;
    }
}

function makeDescription(body: string): string {
    const excerpt = body.replace(/\s+/g, " ").trim();
    if (!excerpt) return "閱讀這篇特殊選才申請經驗與準備心得。";
    return excerpt.length > 160 ? `${excerpt.slice(0, 157)}…` : excerpt;
}
