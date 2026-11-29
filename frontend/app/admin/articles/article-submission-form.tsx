"use client";

import { useState, type FormEvent } from "react";
import Button from "../../components/button";
import { Card } from "../../components/card";
import Field from "../../components/field";
import { Input, Textarea } from "../../components/input";
import { StatusText } from "../../components/status";
import { createExperience, submitExperienceRevision } from "../../lib/api/content";
import { describeError, ErrorText } from "../admin-ui";

export default function ArticleSubmissionForm({
    onClose,
    onSubmitted,
    onDraftCreated
}: {
    onClose: () => void;
    onSubmitted: () => void;
    onDraftCreated: () => void;
}) {
    const [title, setTitle] = useState("");
    const [authorType, setAuthorType] = useState("");
    const [admissionOutcome, setAdmissionOutcome] = useState("");
    const [body, setBody] = useState("");
    const [draftRevisionID, setDraftRevisionID] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (saving) return;

        setError(null);
        setNotice(null);

        if (!draftRevisionID) {
            if (!title.trim() || !body.trim()) {
                setError("請填寫文章標題和內容。");
                return;
            }
            const encoder = new TextEncoder();
            if (encoder.encode(title).length > 300 || encoder.encode(body).length > 500_000) {
                setError("標題或內文超過系統允許的長度。");
                return;
            }
        }

        setSaving(true);
        let revisionID = draftRevisionID;
        try {
            if (!revisionID) {
                const created = await createExperience({
                    title: title.trim(),
                    body: body.trim(),
                    author_type: authorType.trim(),
                    admission_outcome: admissionOutcome.trim(),
                    tags: [],
                    summary: "",
                    thumbnail: { source: "body" }
                });
                revisionID = created.data.current_revision_id;
                setDraftRevisionID(revisionID);
            }

            await submitExperienceRevision(revisionID);
            setDraftRevisionID(null);
            setTitle("");
            setAuthorType("");
            setAdmissionOutcome("");
            setBody("");
            setNotice("文章已送交審核，管理員確認上架後才會公開。");
            onSubmitted();
        } catch (cause) {
            setError(describeError(cause));
            if (revisionID) {
                setNotice("草稿已建立；可重新送審，或切換到「草稿」篩選後再操作。");
                onDraftCreated();
            }
        } finally {
            setSaving(false);
        }
    }

    const draftSaved = Boolean(draftRevisionID);

    return (
        <Card
            title="新增心得文章"
            description="送出後會進入待審核清單。文章經管理員確認上架後，才會出現在公開的心得文章區。"
            actions={
                <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                    關閉
                </Button>
            }
        >
            <form className="mt-5 flex flex-col gap-5" onSubmit={handleSubmit}>
                <Field label="文章標題" required={!draftSaved}>
                    <Input
                        compact
                        value={title}
                        onChange={(event) => setTitle(event.target.value)}
                        disabled={saving || draftSaved}
                        maxLength={300}
                    />
                </Field>

                <div className="grid gap-5 sm:grid-cols-2">
                    <Field label="作者身分（選填）">
                        <Input
                            compact
                            value={authorType}
                            onChange={(event) => setAuthorType(event.target.value)}
                            placeholder="例如：特殊選才申請者"
                            disabled={saving || draftSaved}
                        />
                    </Field>
                    <Field label="申請結果（選填）">
                        <Input
                            compact
                            value={admissionOutcome}
                            onChange={(event) => setAdmissionOutcome(event.target.value)}
                            placeholder="例如：錄取○○大學"
                            disabled={saving || draftSaved}
                        />
                    </Field>
                </div>

                <Field label="文章內容" required={!draftSaved}>
                    <Textarea
                        className="min-h-72 text-sm"
                        value={body}
                        onChange={(event) => setBody(event.target.value)}
                        disabled={saving || draftSaved}
                    />
                </Field>

                {error ? <ErrorText>{error}</ErrorText> : null}
                <StatusText>{notice}</StatusText>

                <div className="flex flex-wrap gap-3">
                    <Button type="submit" size="sm" disabled={saving}>
                        {saving
                            ? draftSaved
                                ? "送審中…"
                                : "建立並送審中…"
                            : draftSaved
                              ? "重新送審"
                              : "送交審核"}
                    </Button>
                    {draftSaved ? (
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={onDraftCreated}
                        >
                            前往草稿清單
                        </Button>
                    ) : null}
                </div>
            </form>
        </Card>
    );
}
