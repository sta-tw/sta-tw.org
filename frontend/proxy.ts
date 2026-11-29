import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
    if (process.env.NODE_ENV !== "production") {
        return NextResponse.next();
    }

    const nonce = randomBytes(16).toString("base64");
    const csp = [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}' https://www.googletagmanager.com https://challenges.cloudflare.com https://static.cloudflareinsights.com https://*.clarity.ms`,
        `style-src 'self' 'nonce-${nonce}'`,
        "style-src-attr 'unsafe-inline'",
        "img-src 'self' data: blob: https:",
        "font-src 'self' data:",
        "connect-src 'self' https://www.googletagmanager.com https://www.google-analytics.com https://analytics.google.com https://region1.google-analytics.com https://stats.g.doubleclick.net https://challenges.cloudflare.com https://cloudflareinsights.com https://*.clarity.ms https://c.bing.com",
        "frame-src 'self' blob: https://challenges.cloudflare.com",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        "upgrade-insecure-requests"
    ].join("; ");

    const requestHeaders = new Headers(request.headers);
    requestHeaders.delete("x-nonce");
    requestHeaders.set("x-nonce", nonce);
    requestHeaders.set("Content-Security-Policy", csp);

    const response = NextResponse.next({
        request: { headers: requestHeaders }
    });
    response.headers.set("Content-Security-Policy", csp);
    response.headers.set(
        "Cache-Control",
        "private, no-store, no-cache, max-age=0, must-revalidate"
    );
    response.headers.set("Cloudflare-CDN-Cache-Control", "no-store");
    return response;
}

export const config = {
    // Exclude only known static files. Dynamic routes may contain dots in
    // their parameters, so a generic extension check would skip their CSP.
    matcher: [
        "/((?!api/|_next/static(?:/|$)|_next/image(?:/|$)|(?:favicon\\.ico|logo\\.svg|green-circle\\.svg|globe\\.svg|file\\.svg|window\\.svg|vercel\\.svg|next\\.svg|llms\\.txt|sitemap\\.xml|robots\\.txt|articlemain/(?:article-overview\\.png|sta-coming-soon\\.webp)|features/(?:feature-community\\.webp|discord-admission\\.webp)|login/(?:discord\\.svg|google\\.svg|ntu-campus\\.jpg|credits\\.md))$).*)"
    ]
};
