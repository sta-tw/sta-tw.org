"use client";

import { usePathname } from "next/navigation";
import Footer from "./components/footer";
import Navbar from "./components/navbar";
import { CurrentAccountProvider } from "./lib/current-account";

export default function SiteChrome({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const isAdminRoute = pathname === "/admin" || pathname.startsWith("/admin/");
    const isDataReportRoute = pathname === "/report-data" || pathname.startsWith("/report-data/");

    return (
        <CurrentAccountProvider>
            {!isAdminRoute && !isDataReportRoute ? <Navbar /> : null}
            {children}
            {!isAdminRoute ? <Footer /> : null}
        </CurrentAccountProvider>
    );
}
