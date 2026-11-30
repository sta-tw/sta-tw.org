import type { Metadata } from "next";
import { AdminPageHeader } from "../admin-ui";
import ArticleOverviewImageEditor from "../article-overview-image-editor";

export const metadata: Metadata = {
    title: "廣告中心 | S.T.A 管理後台",
    robots: { index: false, follow: false }
};

export default function AdminAdvertisingPage() {
    return (
        <AdminPageHeader
            group="系統設定"
            title="廣告中心"
            description="管理文章總覽主視覺，未來可在這裡延伸廣告素材、版位與曝光設定。"
        >
            <ArticleOverviewImageEditor />
        </AdminPageHeader>
    );
}
