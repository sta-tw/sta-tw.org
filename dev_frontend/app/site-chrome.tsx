"use client";

import { usePathname } from "next/navigation";
import Footer from "./components/footer";
import Navbar from "./components/navbar";
import { CurrentAccountProvider } from "./lib/current-account";

export default function SiteChrome({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const isAdminRoute = pathname === "/admin" || pathname.startsWith("/admin/");

    return (
        <CurrentAccountProvider>
            {/* data-site-chrome: hidden by CSS on standalone pages (globals.css).
                The preview host serves the maintenance page under any URL, so
                the pathname cannot decide this. */}
            {!isAdminRoute ? (
                <div className="contents" data-site-chrome>
                    <Navbar />
                </div>
            ) : null}
            {children}
            {!isAdminRoute ? (
                <div className="contents" data-site-chrome>
                    <Footer />
                </div>
            ) : null}
        </CurrentAccountProvider>
    );
}
