import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpsRequest } from "node:https";

export type ExternalLink = {
    url: string;
    fallbackTitle?: string;
};

export type ExternalLinkPreview = {
    url: string;
    title: string;
    imageUrl?: string;
    imageIsIcon?: boolean;
    siteName: string;
};

const PREVIEW_TIMEOUT_MS = 4_000;
const DNS_TIMEOUT_MS = 1_500;
const MAX_HTML_BYTES = 192 * 1024;
const MAX_URL_LENGTH = 4_096;
const MAX_LINKS_PER_PAGE = 8;
const CACHE_TTL_MS = 6 * 60 * 60 * 1_000;
const MAX_CACHE_ENTRIES = 500;

type CachedPreview = {
    expiresAt: number;
    preview: ExternalLinkPreview;
};

const previewCache = new Map<string, CachedPreview>();
const previewRequests = new Map<string, Promise<ExternalLinkPreview>>();

export async function getExternalLinkPreviews(
    links: ExternalLink[]
): Promise<ExternalLinkPreview[]> {
    const previews = await Promise.all(
        links.slice(0, MAX_LINKS_PER_PAGE).map((link) => getExternalLinkPreview(link))
    );
    return previews.filter((preview): preview is ExternalLinkPreview => preview !== null);
}

async function getExternalLinkPreview(link: ExternalLink): Promise<ExternalLinkPreview | null> {
    let sourceUrl: URL;
    try {
        sourceUrl = new URL(link.url);
    } catch {
        return null;
    }

    if (
        (sourceUrl.protocol !== "https:" && sourceUrl.protocol !== "http:") ||
        sourceUrl.username ||
        sourceUrl.password
    ) {
        return null;
    }

    const fallback: ExternalLinkPreview = {
        url: sourceUrl.href,
        title: link.fallbackTitle ?? sourceUrl.hostname,
        imageUrl: new URL("/favicon.ico", sourceUrl.origin).href,
        imageIsIcon: true,
        siteName: sourceUrl.hostname
    };
    const cacheKey = `${sourceUrl.href}\n${fallback.title}`;
    const cached = previewCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.preview;
    if (cached) previewCache.delete(cacheKey);

    const pending = previewRequests.get(cacheKey);
    if (pending) return pending;

    const request = createExternalLinkPreview(sourceUrl, fallback)
        .then((preview) => {
            if (previewCache.size >= MAX_CACHE_ENTRIES) {
                const oldestKey = previewCache.keys().next().value;
                if (oldestKey) previewCache.delete(oldestKey);
            }
            previewCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, preview });
            return preview;
        })
        .finally(() => previewRequests.delete(cacheKey));

    previewRequests.set(cacheKey, request);
    return request;
}

async function createExternalLinkPreview(
    sourceUrl: URL,
    fallback: ExternalLinkPreview
): Promise<ExternalLinkPreview> {
    try {
        const html = await fetchPreviewHtml(sourceUrl);
        if (!html) return fallback;

        const metadata = extractMetadata(html);
        const imageUrl = toHttpsUrl(metadata.imageUrl, sourceUrl);
        const iconUrl = toHttpsUrl(metadata.iconUrl, sourceUrl);

        if (imageUrl) return { ...fallback, imageUrl, imageIsIcon: false };
        if (iconUrl) return { ...fallback, imageUrl: iconUrl, imageIsIcon: true };
        return fallback;
    } catch {
        return fallback;
    }
}

async function fetchPreviewHtml(sourceUrl: URL): Promise<string | undefined> {
    if (
        sourceUrl.protocol !== "https:" ||
        (sourceUrl.port && sourceUrl.port !== "443") ||
        sourceUrl.href.length > MAX_URL_LENGTH ||
        !isApprovedPreviewHost(sourceUrl.hostname)
    ) {
        return undefined;
    }

    const address = await resolvePublicIpv4(sourceUrl.hostname);
    if (!address) return undefined;

    return new Promise((resolve) => {
        let settled = false;
        let receivedBytes = 0;
        const chunks: Buffer[] = [];
        const finish = (html?: string) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            resolve(html);
        };
        const request = httpsRequest(
            {
                hostname: sourceUrl.hostname,
                port: 443,
                path: `${sourceUrl.pathname}${sourceUrl.search}`,
                method: "GET",
                servername: sourceUrl.hostname,
                agent: false,
                maxHeaderSize: 16 * 1024,
                lookup: (_hostname, _options, callback) => callback(null, address, 4),
                headers: {
                    Accept: "text/html,application/xhtml+xml",
                    "Accept-Encoding": "identity",
                    "User-Agent": "STA-Link-Preview/1.0"
                }
            },
            (response) => {
                response.on("error", () => finish());
                const contentType = response.headers["content-type"] ?? "";
                const contentLength = Number(response.headers["content-length"] ?? 0);
                if (
                    response.statusCode !== 200 ||
                    !/^(text\/html|application\/xhtml\+xml)(?:;|$)/i.test(contentType) ||
                    (contentLength > 0 && contentLength > MAX_HTML_BYTES)
                ) {
                    response.destroy();
                    finish();
                    return;
                }

                response.on("data", (chunk: Buffer) => {
                    receivedBytes += chunk.length;
                    if (receivedBytes > MAX_HTML_BYTES) {
                        response.destroy();
                        request.destroy();
                        finish();
                        return;
                    }
                    chunks.push(chunk);
                });
                response.on("end", () => finish(Buffer.concat(chunks).toString("utf8")));
            }
        );
        const timeout = setTimeout(() => {
            request.destroy();
            finish();
        }, PREVIEW_TIMEOUT_MS);

        request.on("error", () => finish());
        request.end();
    });
}

async function resolvePublicIpv4(hostname: string): Promise<string | undefined> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
        const addresses = await Promise.race([
            lookup(hostname, { all: true, family: 4, verbatim: true }),
            new Promise<never>((_, reject) => {
                timeout = setTimeout(
                    () => reject(new Error("DNS lookup timed out")),
                    DNS_TIMEOUT_MS
                );
            })
        ]);
        if (addresses.length === 0 || addresses.some(({ address }) => !isPublicIpv4(address))) {
            return undefined;
        }
        return addresses[0].address;
    } catch {
        return undefined;
    } finally {
        if (timeout) clearTimeout(timeout);
    }
}

function isApprovedPreviewHost(hostname: string) {
    const host = hostname.toLocaleLowerCase().replace(/\.$/, "");
    return (
        isIP(host) === 0 &&
        host.length <= 253 &&
        !host.includes("..") &&
        ((host.endsWith(".edu.tw") && host !== "edu.tw") ||
            (host.endsWith(".gov.tw") && host !== "gov.tw"))
    );
}

function isPublicIpv4(address: string) {
    const octets = address.split(".").map(Number);
    if (
        octets.length !== 4 ||
        octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
    ) {
        return false;
    }

    const [first, second, third] = octets;
    if (
        first === 0 ||
        first === 10 ||
        first === 127 ||
        first >= 224 ||
        (first === 100 && second >= 64 && second <= 127) ||
        (first === 169 && second === 254) ||
        (first === 172 && second >= 16 && second <= 31) ||
        (first === 192 && (second === 0 || second === 168)) ||
        (first === 192 && second === 88 && third === 99) ||
        (first === 198 && (second === 18 || second === 19 || (second === 51 && third === 100))) ||
        (first === 203 && second === 0 && third === 113)
    ) {
        return false;
    }
    return true;
}

function extractMetadata(html: string) {
    const metadata: Record<string, string> = {};
    for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
        const attributes = parseAttributes(tag);
        const key = (attributes.property ?? attributes.name)?.toLocaleLowerCase();
        const value = attributes.content;
        if (key && value && !metadata[key]) metadata[key] = value;
    }

    let iconUrl: string | undefined;
    for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
        const attributes = parseAttributes(tag);
        const rel = attributes.rel?.toLocaleLowerCase().split(/\s+/) ?? [];
        if (
            attributes.href &&
            rel.some((name) => ["icon", "shortcut", "apple-touch-icon"].includes(name))
        ) {
            iconUrl = attributes.href;
            break;
        }
    }

    return {
        imageUrl:
            metadata["og:image:secure_url"] ?? metadata["og:image"] ?? metadata["twitter:image"],
        iconUrl
    };
}

function parseAttributes(tag: string) {
    const attributes: Record<string, string> = {};
    const attributePattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let match: RegExpExecArray | null;
    while ((match = attributePattern.exec(tag))) {
        const value = match[2] ?? match[3] ?? match[4];
        if (value !== undefined)
            attributes[match[1].toLocaleLowerCase()] = decodeHtmlEntities(value);
    }
    return attributes;
}

function decodeHtmlEntities(value: string) {
    return value
        .replace(/&amp;/gi, "&")
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">");
}

function toHttpsUrl(value: string | undefined, baseUrl: URL) {
    if (!value) return undefined;
    try {
        const url = new URL(value, baseUrl);
        if (
            url.protocol !== "https:" ||
            url.username ||
            url.password ||
            (url.port && url.port !== "443") ||
            url.href.length > MAX_URL_LENGTH ||
            isIP(url.hostname) !== 0
        ) {
            return undefined;
        }
        return url.href;
    } catch {
        return undefined;
    }
}
