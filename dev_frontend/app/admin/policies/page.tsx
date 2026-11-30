import type { Metadata } from "next";
import { AdminPageHeader } from "../admin-ui";
import SitePolicyEditor from "../site-policy-editor";

export const metadata: Metadata = {
    title: "條款維護 | S.T.A 管理後台",
    robots: { index: false, follow: false }
};

export default function AdminPoliciesPage() {
    return (
        <AdminPageHeader
            group="系統設定"
            title="條款維護"
            description="集中管理服務條款與隱私權政策，更新後會同步套用到前台公開頁面。"
        >
            <SitePolicyEditor />
        </AdminPageHeader>
    );
}
