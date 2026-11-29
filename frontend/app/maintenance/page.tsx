import type { Metadata } from "next";
import StatusPage from "../components/status-page";

export const metadata: Metadata = {
    title: "維護中 | S.T.A 特殊選才資源網",
    robots: { index: false, follow: false }
};

/** Shown by Caddy on the 特.tw preview host to visitors without a session
 * while 維護模式 is on (toggled in 管理總覽). Only admins sign in there, so
 * the copy does not mention logging in. */
export default function MaintenancePage() {
    return (
        <StatusPage
            eyebrow="維護中"
            title="功能開發與維護中"
            description="這個入口目前正在進行功能開發與維護，暫不開放瀏覽。請由主入口進入平臺，所有服務都照常運作。"
            actions={[{ label: "前往主入口", href: "https://sta-tw.org/", variant: "primary" }]}
            standaloneBrandHref="https://sta-tw.org/"
        />
    );
}
