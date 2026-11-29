import type { Metadata } from "next";
import { Noto_Sans_TC, Noto_Serif_TC } from "next/font/google";
import { headers } from "next/headers";
import Script from "next/script";
import "./globals.css";
import CspNonceProvider from "./components/csp-nonce-provider";
import SiteChrome from "./site-chrome";

const notoSansTC = Noto_Sans_TC({
    variable: "--font-noto-sans-tc",
    subsets: ["latin"],
    weight: ["400", "500", "700"]
});

// Weight 600 was dropped: nothing in the app pairs font-serif with
// font-semibold (the one font-semibold usage renders in the default sans
// face instead), so it was pure dead weight — roughly half of this
// typeface's @font-face declarations (~100KB) with zero visual difference.
const notoSerifTC = Noto_Serif_TC({
    variable: "--font-noto-serif-tc",
    subsets: ["latin"],
    weight: ["400"]
});

export const metadata: Metadata = {
    metadataBase: new URL("https://sta-tw.org"),
    title: "S.T.A 特殊選才資源網",
    description: "特殊選才資源網 - 提供文章與簡章搜尋等服務"
};

export default async function RootLayout({
    children
}: Readonly<{
    children: React.ReactNode;
}>) {
    const nonce = (await headers()).get("x-nonce") ?? undefined;

    return (
        <html
            lang="zh-TW"
            className={`${notoSansTC.variable} ${notoSerifTC.variable} h-full antialiased`}
            suppressHydrationWarning
        >
            {/* suppressHydrationWarning above only covers this <html> tag's own
                attributes: it silences the harmless mismatch some browser
                extensions (e.g. Immersive Translate) cause by injecting a
                data-* attribute here before React hydrates. It does not hide
                real hydration bugs elsewhere in the tree. */}
            <body className="flex min-h-full flex-col" suppressHydrationWarning>
                <Script
                    src="https://www.googletagmanager.com/gtag/js?id=G-GWKZZZZPMC"
                    strategy="afterInteractive"
                    nonce={nonce}
                />
                <Script id="gtag-init" strategy="afterInteractive" nonce={nonce}>
                    {`
                        window.dataLayer = window.dataLayer || [];
                        function gtag(){dataLayer.push(arguments);}
                        gtag('js', new Date());
                        gtag('config', 'G-GWKZZZZPMC');
                    `}
                </Script>
                <Script id="clarity-init" strategy="afterInteractive" nonce={nonce}>
                    {`
                        (function(c,l,a,r,i,t,y){
                            c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
                            t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
                            t.nonce=${JSON.stringify(nonce ?? "")};
                            y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
                        })(window, document, "clarity", "script", "zdhr3f0221");
                    `}
                </Script>
                <CspNonceProvider nonce={nonce ?? null}>
                    <SiteChrome>{children}</SiteChrome>
                </CspNonceProvider>
            </body>
        </html>
    );
}
