import type { Metadata } from "next";
import AccountSettings from "../account/settings";

export const metadata: Metadata = {
    title: "第三方登入綁定 | S.T.A 特殊選才資源網",
    robots: { index: false, follow: false }
};

export default async function OAuthBindingPage({
    searchParams
}: {
    searchParams: Promise<{ oauth?: string }>;
}) {
    const params = await searchParams;
    return <AccountSettings temporary bindingSucceeded={params.oauth === "success"} />;
}
