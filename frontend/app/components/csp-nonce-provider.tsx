"use client";

import { createContext, useContext, type ReactNode } from "react";

const CspNonceContext = createContext<string | null>(null);

export default function CspNonceProvider({
    nonce,
    children
}: {
    nonce: string | null;
    children: ReactNode;
}) {
    return <CspNonceContext.Provider value={nonce}>{children}</CspNonceContext.Provider>;
}

export function useCspNonce() {
    return useContext(CspNonceContext);
}
