import type { Metadata } from "next";
import StatusPage from "../components/status-page";

export const metadata: Metadata = {
    title: "預覽平台維護中 | S.T.A 特殊選才資源網",
    robots: { index: false, follow: false }
};

/** Shown by Caddy on the 特.tw preview host to visitors without a session
 * while 維護模式 is on (toggled in 管理總覽). */
export default function MaintenancePage() {
    return (
        <StatusPage
            eyebrow="預覽平台維護中"
            title="新功能正在最後調整"
            description="這裡是 S.T.A 的預覽入口，目前只開放已登入的帳號瀏覽。正式網站一切照常，歡迎先到主站查看簡章與文章；已有帳號的話，登入後就能看到預覽內容。"
            actions={[
                { label: "回到主站", href: "https://sta-tw.org/", variant: "primary" },
                { label: "登入查看預覽", href: "/login/", variant: "secondary" }
            ]}
            standaloneBrandHref="https://sta-tw.org/"
        />
    );
}
