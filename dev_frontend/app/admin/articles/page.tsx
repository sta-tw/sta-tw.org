import type { Metadata } from "next";
import ArticleModerationView from "./article-moderation-view";

export const metadata: Metadata = {
    title: "文章管理 | S.T.A 管理後台",
    robots: { index: false, follow: false }
};

export default function AdminArticlesPage() {
    return <ArticleModerationView />;
}
