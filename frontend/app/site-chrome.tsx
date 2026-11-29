"use client";

import { usePathname } from "next/navigation";
import Footer from "./components/footer";
import Navbar from "./components/navbar";
import { CurrentAccountProvider } from "./lib/current-account";

export default function SiteChrome({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const isAdminRoute = pathname === "/admin" || pathname.startsWith("/admin/");
    // The preview host's maintenance page stands alone: its nav would only
    // lead back to the maintenance page.
    const bare =
        isAdminRoute || pathname === "/maintenance" || pathname.startsWith("/maintenance/");

    return (
        <CurrentAccountProvider>
            {!bare ? <Navbar /> : null}
            {children}
            {!bare ? <Footer /> : null}
        </CurrentAccountProvider>
    );
}
