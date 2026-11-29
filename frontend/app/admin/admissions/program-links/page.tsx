import type { Metadata } from "next";
import ProgramLinksView from "./program-links-view";

export const metadata: Metadata = {
    title: "校系連結 | S.T.A 管理後台",
    robots: { index: false, follow: false }
};

export default function ProgramLinksPage() {
    return <ProgramLinksView />;
}
