"use client";

import { useState, type FormEvent } from "react";
import Button from "../../components/button";
import { createExperience, submitExperienceRevision } from "../../lib/api/content";
import { AdminPanel, describeError, ErrorText, inputClass, textareaClass } from "../admin-ui";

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
        <AdminPanel>
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h2 className="font-serif text-2xl text-ink">新增心得文章</h2>
                    <p className="mt-2 max-w-3xl font-sans text-sm leading-6 text-copy-muted">
                        送出後會進入待審核清單。文章經管理員確認上架後，才會出現在公開的心得文章區。
                    </p>
                </div>
                <Button
                    type="button"
                    variant="secondary"
                    className="h-10 px-4 font-sans text-sm"
                    onClick={onClose}
                >
                    關閉
                </Button>
            </div>

            <form className="mt-5 flex flex-col gap-4" onSubmit={handleSubmit}>
                <label className="flex flex-col gap-2 font-sans text-sm text-ink">
                    文章標題 <span className="text-red-700">必填</span>
                    <input
                        className={inputClass}
                        value={title}
                        onChange={(event) => setTitle(event.target.value)}
                        disabled={saving || draftSaved}
                        maxLength={300}
                        required={!draftSaved}
                    />
                </label>

                <div className="grid gap-4 sm:grid-cols-2">
                    <label className="flex flex-col gap-2 font-sans text-sm text-ink">
                        作者身分（選填）
                        <input
                            className={inputClass}
                            value={authorType}
                            onChange={(event) => setAuthorType(event.target.value)}
                            placeholder="例如：特殊選才申請者"
                            disabled={saving || draftSaved}
                        />
                    </label>
                    <label className="flex flex-col gap-2 font-sans text-sm text-ink">
                        申請結果（選填）
                        <input
                            className={inputClass}
                            value={admissionOutcome}
                            onChange={(event) => setAdmissionOutcome(event.target.value)}
                            placeholder="例如：錄取○○大學"
                            disabled={saving || draftSaved}
                        />
                    </label>
                </div>

                <label className="flex flex-col gap-2 font-sans text-sm text-ink">
                    文章內容 <span className="text-red-700">必填</span>
                    <textarea
                        className={`${textareaClass} min-h-72`}
                        value={body}
                        onChange={(event) => setBody(event.target.value)}
                        disabled={saving || draftSaved}
                        required={!draftSaved}
                    />
                </label>

                {error ? <ErrorText>{error}</ErrorText> : null}
                {notice ? (
                    <p className="font-sans text-sm leading-6 text-copy-muted" role="status">
                        {notice}
                    </p>
                ) : null}

                <div className="flex flex-wrap gap-2">
                    <Button type="submit" className="h-10 px-4 font-sans text-sm" disabled={saving}>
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
                            className="h-10 px-4 font-sans text-sm"
                            onClick={onDraftCreated}
                        >
                            前往草稿清單
                        </Button>
                    ) : null}
                </div>
            </form>
        </AdminPanel>
    );
}
