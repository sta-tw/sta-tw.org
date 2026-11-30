import type { Metadata } from "next";
import VerificationReviewView from "./verification-review-view";

export const metadata: Metadata = {
    title: "身份驗證 | S.T.A 管理後台",
    robots: { index: false, follow: false }
};

export default function AdminVerificationPage() {
    return <VerificationReviewView />;
}
