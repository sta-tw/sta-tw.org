import type { Metadata } from "next";
import SchoolDirectoryView from "./school-directory-view";

export const metadata: Metadata = {
    title: "學校名錄 | S.T.A 管理後台",
    robots: { index: false, follow: false }
};

export default function SchoolDirectoryPage() {
    return <SchoolDirectoryView />;
}
