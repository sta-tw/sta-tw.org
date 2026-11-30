"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getCurrentAccount, type MeResult } from "./api/auth";
import { getMyProfile, getMyProfileDetails, type Profile } from "./api/profile";
import { subscribeAuthChanged } from "./auth-events";

export type CurrentAccountState = (
    | { status: "loading"; me: null }
    | { status: "anonymous"; me: null }
    | { status: "authenticated"; me: MeResult }
) & {
    /** The signed-in user's profile; null while loading, signed out, or
     * after profileError. */
    profile: Profile | null;
    profileError: unknown;
    /** Replace the cached profile after a successful edit (no refetch). */
    setProfile: (profile: Profile) => void;
    reloadProfile: () => void;
    /** Configured custom profile URL segment; null until loaded or if unset. */
    profileSlug: string | null;
    setProfileSlug: (slug: string | null) => void;
    reloadProfileSlug: () => void;
};

const CurrentAccountContext = createContext<CurrentAccountState | null>(null);

type Session =
    | { status: "loading" | "anonymous"; me: null }
    | { status: "authenticated"; me: MeResult };

type ProfileSlot = { profile: Profile | null; error: unknown };

/** Loads GET /auth/me once for the whole site (refetched whenever
 * notifyAuthChanged() fires after login/logout), then the signed-in user's
 * GET /profile so the navbar and /account share one copy. */
export function CurrentAccountProvider({ children }: { children: React.ReactNode }) {
    const [session, setSession] = useState<Session>({ status: "loading", me: null });
    const [slot, setSlot] = useState<ProfileSlot>({ profile: null, error: null });
    const [profileRequest, setProfileRequest] = useState(0);
    const [slugSlot, setSlugSlot] = useState<{ accountId: string; slug: string | null } | null>(
        null
    );
    const [slugRequest, setSlugRequest] = useState(0);

    useEffect(() => {
        let cancelled = false;
        function refresh() {
            getCurrentAccount()
                .then((me) => !cancelled && setSession({ status: "authenticated", me }))
                .catch(() => !cancelled && setSession({ status: "anonymous", me: null }));
        }
        refresh();
        const unsubscribe = subscribeAuthChanged(refresh);
        return () => {
            cancelled = true;
            unsubscribe();
        };
    }, []);

    const accountId = session.me?.account.id;
    useEffect(() => {
        if (!accountId) return;
        const controller = new AbortController();
        getMyProfile({ signal: controller.signal }).then(
            ({ data }) => setSlot({ profile: data, error: null }),
            (error: unknown) => {
                if (!controller.signal.aborted) setSlot({ profile: null, error });
            }
        );
        return () => {
            controller.abort();
            setSlot({ profile: null, error: null });
        };
    }, [accountId, profileRequest]);

    useEffect(() => {
        if (!accountId) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setSlugSlot(null);
            return;
        }
        const controller = new AbortController();
        getMyProfileDetails({ signal: controller.signal }).then(
            ({ data }) => setSlugSlot({ accountId, slug: data.profile_slug }),
            () => {
                if (!controller.signal.aborted) setSlugSlot({ accountId, slug: null });
            }
        );
        return () => controller.abort();
    }, [accountId, slugRequest]);

    const setProfile = useCallback((profile: Profile) => setSlot({ profile, error: null }), []);
    const reloadProfile = useCallback(() => setProfileRequest((value) => value + 1), []);
    const setProfileSlug = useCallback(
        (slug: string | null) => {
            if (accountId) setSlugSlot({ accountId, slug });
        },
        [accountId]
    );
    const reloadProfileSlug = useCallback(() => setSlugRequest((value) => value + 1), []);
    const profileSlug = slugSlot && slugSlot.accountId === accountId ? slugSlot.slug : null;

    const value = useMemo(
        () =>
            ({
                ...session,
                profile: slot.profile,
                profileError: slot.error,
                setProfile,
                reloadProfile,
                profileSlug,
                setProfileSlug,
                reloadProfileSlug
            }) as CurrentAccountState,
        [session, slot, profileSlug, setProfile, reloadProfile, setProfileSlug, reloadProfileSlug]
    );

    return (
        <CurrentAccountContext.Provider value={value}>{children}</CurrentAccountContext.Provider>
    );
}

export function useCurrentAccount(): CurrentAccountState {
    const value = useContext(CurrentAccountContext);
    if (!value) throw new Error("useCurrentAccount must be used inside CurrentAccountProvider");
    return value;
}
