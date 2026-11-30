import type { Metadata } from "next";
import PortfolioReviewView from "./portfolio-review-view";

export const metadata: Metadata = {
    title: "備審審核 | S.T.A 管理後台",
    robots: { index: false, follow: false }
};

export default function AdminPortfoliosPage() {
    return <PortfolioReviewView />;
}
