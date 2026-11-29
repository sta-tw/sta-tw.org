import type { Metadata } from "next";
import AccountSettings from "./settings";

export const metadata: Metadata = {
    title: "帳號設定 | S.T.A 特殊選才資源網"
};

export default async function AccountPage({
    searchParams
}: {
    searchParams: Promise<{ oauth?: string }>;
}) {
    const params = await searchParams;
    return <AccountSettings bindingSucceeded={params.oauth === "success"} />;
}
