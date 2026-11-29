import type { ReactNode } from "react";
import PageHeader from "../components/page-header";

/** Heading + optional description shared by every /account sub-page. */
export default function AccountPage({
    title,
    description,
    actions,
    children
}: {
    title: string;
    description?: ReactNode;
    actions?: ReactNode;
    children: ReactNode;
}) {
    return (
        <PageHeader
            titleId="account-page-title"
            title={title}
            description={description}
            actions={actions}
        >
            {children}
        </PageHeader>
    );
}
