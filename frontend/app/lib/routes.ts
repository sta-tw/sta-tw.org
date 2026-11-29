/** Links to the site's dynamic pages. Every path ends in "/" to match
 * next.config's trailingSlash: true (no redirect hop). */

import { experienceShortIDFromUUID } from "./experience-slug";

export { loginHref } from "./login-redirect";

/** A brochure program page. */
export function programHref(identifier: string) {
    return `/bochures/program/${encodeURIComponent(identifier)}/`;
}

/** A published experience article at its canonical short-ID path; the
 * legacy ?id= page only remains as a redirect. */
export function experienceHref(id: string) {
    try {
        return `/article/experience/${experienceShortIDFromUUID(id)}/`;
    } catch {
        return `/article/experience/?id=${encodeURIComponent(id)}`;
    }
}

/** Someone's public profile, addressed by their configured custom slug. */
export function userHref(segment: string) {
    return `/user/${encodeURIComponent(segment)}/`;
}

/** The article overview (/articlemain), optionally filtered by tag/search. */
export function articleOverviewHref({ tag, q }: { tag?: string; q?: string } = {}) {
    const params = new URLSearchParams();
    if (tag) params.set("tag", tag);
    if (q) params.set("q", q);
    const query = params.toString();
    return query ? `/articlemain/?${query}` : "/articlemain/";
}

/** The article editor; without an id it starts a new article. */
export function experienceEditorHref(id?: string) {
    return id
        ? `/account/articles/editor/?id=${encodeURIComponent(id)}`
        : "/account/articles/editor/";
}

/** The portfolio editor; without an id it starts a new portfolio. */
export function portfolioEditorHref(id?: string) {
    return id
        ? `/account/portfolio/editor/?id=${encodeURIComponent(id)}`
        : "/account/portfolio/editor/";
}
