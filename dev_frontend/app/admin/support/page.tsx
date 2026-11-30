import type { Metadata } from "next";
import SupportTicketsView from "./support-tickets-view";

export const metadata: Metadata = {
    title: "客服單 | S.T.A 管理後台",
    robots: { index: false, follow: false }
};

export default function AdminSupportPage() {
    return <SupportTicketsView />;
}
