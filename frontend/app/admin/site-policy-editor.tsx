"use client";

import { useEffect, useMemo, useState } from "react";
import Button from "../components/button";
import { Card } from "../components/card";
import Field from "../components/field";
import { Textarea } from "../components/input";
import { PolicyMarkdownPreview } from "../components/policy-document";
import { StatusBadge, StatusText } from "../components/status";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/tabs";
import { getAdminSitePolicies, setAdminSitePolicy } from "../lib/api/admin";
import type { SitePolicyKey } from "../lib/api/site-policies";
import { policyDocumentToMarkdown, privacyPolicy, serviceTermsPolicy } from "../lib/site-policies";
import { useAdmin } from "./admin-context";
import { describeError, ErrorText, LoadingState } from "./admin-ui";

const policyDefaults = {
    terms: serviceTermsPolicy,
    privacy: privacyPolicy
} as const;

const defaultValues = {
    terms: policyDocumentToMarkdown(serviceTermsPolicy),
    privacy: policyDocumentToMarkdown(privacyPolicy)
} satisfies Record<SitePolicyKey, string>;

const policyOptions: Array<{ key: SitePolicyKey; label: string; description: string }> = [
    {
        key: "terms",
        label: "服務條款",
        description: "帳號、平台服務、用戶內容與違規處置規範。"
    },
    {
        key: "privacy",
        label: "隱私權政策",
        description: "資料蒐集、利用、安全措施與使用者權利。"
    }
];

export default function SitePolicyEditor() {
    const { mfaCode } = useAdmin();
    const [activePolicy, setActivePolicy] = useState<SitePolicyKey>("terms");
    const [values, setValues] = useState<Record<SitePolicyKey, string>>(defaultValues);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    useEffect(() => {
        let ignore = false;
        getAdminSitePolicies(mfaCode || undefined)
            .then((response) => {
                if (ignore) return;
                setValues({
                    terms: response.data.terms.value.trim()
                        ? response.data.terms.value
                        : defaultValues.terms,
                    privacy: response.data.privacy.value.trim()
                        ? response.data.privacy.value
                        : defaultValues.privacy
                });
            })
            .catch((cause) => {
                if (!ignore) setError(describeError(cause));
            })
            .finally(() => {
                if (!ignore) setLoading(false);
            });
        return () => {
            ignore = true;
        };
    }, [mfaCode]);

    const activeOption =
        policyOptions.find((option) => option.key === activePolicy) ?? policyOptions[0];
    const activeValue = values[activePolicy];
    const activeDefault = policyDefaults[activePolicy];
    const preview = useMemo(
        () => <PolicyMarkdownPreview markdown={activeValue} fallback={activeDefault} />,
        [activeDefault, activeValue]
    );

    function updateValue(value: string) {
        setValues((current) => ({ ...current, [activePolicy]: value }));
        setNotice(null);
    }

    async function savePolicy() {
        if (!activeValue.trim() || saving) return;
        setSaving(true);
        setError(null);
        setNotice(null);
        try {
            const response = await setAdminSitePolicy(
                activePolicy,
                activeValue,
                mfaCode || undefined
            );
            setValues((current) => ({ ...current, [activePolicy]: response.value }));
            setNotice(activeOption.label + "已儲存，前台重新整理後會讀取最新內容。");
        } catch (cause) {
            setError(describeError(cause));
        } finally {
            setSaving(false);
        }
    }

    return (
        <Card
            title="政策內容"
            description="直接編輯服務條款或隱私權政策，預覽會即時更新。內容支援 Markdown 標題、粗體、連結與清單。"
            actions={<StatusBadge>管理員限定</StatusBadge>}
        >
            <Tabs
                value={activePolicy}
                onValueChange={(value) => {
                    setActivePolicy(value as SitePolicyKey);
                    setError(null);
                    setNotice(null);
                }}
                className="mt-6 flex flex-col gap-5"
            >
                <TabsList aria-label="政策文章">
                    {policyOptions.map((option) => (
                        <TabsTrigger key={option.key} value={option.key}>
                            {option.label}
                        </TabsTrigger>
                    ))}
                </TabsList>
                {policyOptions.map((option) => (
                    <TabsContent
                        key={option.key}
                        value={option.key}
                        className="flex flex-col gap-5"
                    >
                        <p className="font-sans text-sm text-copy-muted">{option.description}</p>
                        {loading ? (
                            <LoadingState label="載入政策內容中…" />
                        ) : (
                            <div className="grid min-w-0 gap-5 lg:grid-cols-2">
                                <Field
                                    label="編輯內容"
                                    hint={`${activeValue.length.toLocaleString("zh-TW")} 字元`}
                                >
                                    <Textarea
                                        value={activeValue}
                                        onChange={(event) => updateValue(event.target.value)}
                                        className="min-h-[28rem] font-mono text-sm leading-6"
                                        spellCheck={false}
                                    />
                                </Field>
                                <div className="flex min-w-0 flex-col gap-2">
                                    <h3 className="font-sans text-base font-medium text-ink">
                                        即時預覽
                                    </h3>
                                    <div className="min-w-0">{preview}</div>
                                </div>
                            </div>
                        )}
                    </TabsContent>
                ))}
            </Tabs>

            <div className="mt-5 flex flex-col gap-3">
                <ErrorText>{error}</ErrorText>
                <StatusText tone="success">{notice}</StatusText>
            </div>

            <div className="mt-5 flex justify-end">
                <Button
                    type="button"
                    size="base"
                    onClick={() => void savePolicy()}
                    disabled={loading || saving || !activeValue.trim()}
                >
                    {saving ? "儲存中…" : "儲存這篇政策"}
                </Button>
            </div>
        </Card>
    );
}
