import type { Metadata } from "next";
import ApplicationsView from "./applications-view";

export const metadata: Metadata = {
    title: "交叉查榜 | S.T.A 管理後台",
    robots: { index: false, follow: false }
};

export default function AdminApplicationsPage() {
    return <ApplicationsView />;
}
