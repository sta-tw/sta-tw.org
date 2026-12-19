"use client";

import { ChevronLeft, ChevronRight, Sparkles, Trash2, X } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import Button from "../../../components/button";
import IconButton from "../../../components/icon-button";
import { Input } from "../../../components/input";
import { ErrorText } from "../../../components/status";
import { PORTFOLIO_FILE_MAX_BYTES, portfolioItemPreviewUrl } from "../../../lib/api/portfolio";
import { formatBytes } from "../../../lib/format";
import {
    exportRedactedPdf,
    findSuggestions,
    openRedactionDocument,
    parseKeywords,
    type RedactionRect,
    type RedactionSuggestion
} from "../../../lib/portfolio-redaction";

/** What to redact: a file picked but not saved yet, or a saved item. */
export type RedactionSource = { file: File } | { itemID: string; fileName: string };

const sourceName = (source: RedactionSource) =>
    "file" in source ? source.file.name : source.fileName;

async function loadSource(source: RedactionSource) {
    if ("file" in source) return openRedactionDocument(source.file);
    const response = await fetch(portfolioItemPreviewUrl(source.itemID), {
        credentials: "include",
        cache: "no-store"
    });
    if (!response.ok) throw new Error(`preview failed: ${response.status}`);
    return openRedactionDocument(await response.blob());
}

type Rects = Record<number, RedactionRect[]>;

export default function RedactionDialog({
    source,
    onApply,
    onClose
}: {
    source: RedactionSource;
    onApply: (file: File) => void;
    onClose: () => void;
}) {
    const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [pageNumber, setPageNumber] = useState(1);
    const [rects, setRects] = useState<Rects>({});
    const [suggestions, setSuggestions] = useState<Record<number, RedactionSuggestion[]>>({});
    const [keywords, setKeywords] = useState("");
    const [scanning, setScanning] = useState(false);
    const [hasText, setHasText] = useState(true);
    const [exporting, setExporting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        let loaded: PDFDocumentProxy | null = null;
        loadSource(source).then(
            (pdf) => {
                if (cancelled) return void pdf.destroy();
                loaded = pdf;
                setDocument(pdf);
                void scan(pdf, []);
            },
            () => {
                if (!cancelled)
                    setLoadError("無法開啟這份檔案，請確認可以正常開啟且沒有密碼保護。");
            }
        );
        return () => {
            cancelled = true;
            void loaded?.destroy();
        };
    }, [source]);

    async function scan(pdf: PDFDocumentProxy, words: string[]) {
        setScanning(true);
        try {
            const found: Record<number, RedactionSuggestion[]> = {};
            let textFound = false;
            for (let number = 1; number <= pdf.numPages; number++) {
                const page = await pdf.getPage(number);
                const content = await page.getTextContent();
                if (content.items.some((item) => "str" in item && item.str.trim())) {
                    textFound = true;
                }
                found[number] = await findSuggestions(page, words);
            }
            setHasText(textFound);
            setSuggestions(found);
        } catch {
            setError("自動偵測失敗，仍可手動框選要遮蔽的地方。");
        } finally {
            setScanning(false);
        }
    }

    const pageRects = rects[pageNumber] ?? [];
    const pageSuggestions = suggestions[pageNumber] ?? [];
    const totalRects = Object.values(rects).reduce((sum, list) => sum + list.length, 0);
    const totalSuggestions = Object.values(suggestions).reduce((sum, list) => sum + list.length, 0);

    const addRects = (page: number, added: RedactionRect[]) =>
        setRects((current) => ({ ...current, [page]: [...(current[page] ?? []), ...added] }));

    function acceptSuggestion(page: number, suggestion: RedactionSuggestion) {
        addRects(page, [suggestion]);
        setSuggestions((current) => ({
            ...current,
            [page]: (current[page] ?? []).filter((item) => item.id !== suggestion.id)
        }));
    }

    function acceptAll() {
        setRects((current) => {
            const next = { ...current };
            for (const [page, list] of Object.entries(suggestions)) {
                next[Number(page)] = [...(next[Number(page)] ?? []), ...list];
            }
            return next;
        });
        setSuggestions({});
    }

    const removeRect = (id: string) =>
        setRects((current) => ({
            ...current,
            [pageNumber]: (current[pageNumber] ?? []).filter((rect) => rect.id !== id)
        }));

    async function apply() {
        if (!document || exporting) return;
        setExporting(true);
        setError(null);
        try {
            const file = await exportRedactedPdf(
                document,
                rects,
                sourceName(source),
                PORTFOLIO_FILE_MAX_BYTES
            );
            if (!file) {
                setError(
                    `遮蔽後的檔案超過 ${formatBytes(PORTFOLIO_FILE_MAX_BYTES)} 上限，請減少頁數後再試。`
                );
                return;
            }
            onApply(file);
        } catch {
            setError("產生遮蔽檔案時發生錯誤，請再試一次。");
        } finally {
            setExporting(false);
        }
    }

    return (
        <Dialog.Root open onOpenChange={(open) => !open && !exporting && onClose()}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[80] bg-ink/40" />
                <Dialog.Content
                    className="fixed inset-2 z-[90] flex flex-col gap-4 overflow-hidden rounded-[var(--radius-panel)] bg-surface p-4 shadow-[var(--shadow-card)] sm:inset-6 sm:p-6"
                    onPointerDownOutside={(event) => event.preventDefault()}
                >
                    <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                            <Dialog.Title className="font-sans text-xl font-medium text-ink">
                                遮蔽個資
                            </Dialog.Title>
                            <Dialog.Description className="mt-1 font-sans text-sm text-copy-muted">
                                在頁面上拖曳框出要模糊的地方。遮蔽後頁面會轉成影像，文字無法再選取；檔案只在你的瀏覽器裡處理。
                            </Dialog.Description>
                        </div>
                        <Dialog.Close asChild>
                            <IconButton
                                label="關閉"
                                icon={<X className="size-5" />}
                                className="size-10 shrink-0 text-copy-muted hover:bg-ink/5 hover:text-ink"
                                disabled={exporting}
                            />
                        </Dialog.Close>
                    </div>

                    {loadError ? (
                        <ErrorText>{loadError}</ErrorText>
                    ) : !document ? (
                        <p role="status" className="font-sans text-base text-copy-muted">
                            正在載入檔案…
                        </p>
                    ) : (
                        <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
                            <div className="flex min-h-0 flex-col gap-3">
                                <div className="min-h-0 flex-1 overflow-auto rounded-[var(--radius-small)] bg-ink/5 p-2 sm:p-4">
                                    <RedactionPage
                                        key={pageNumber}
                                        document={document}
                                        pageNumber={pageNumber}
                                        rects={pageRects}
                                        suggestions={pageSuggestions}
                                        onDraw={(rect) => addRects(pageNumber, [rect])}
                                        onRemove={removeRect}
                                        onAccept={(item) => acceptSuggestion(pageNumber, item)}
                                    />
                                </div>
                                <div className="flex items-center justify-center gap-3">
                                    <IconButton
                                        label="上一頁"
                                        icon={<ChevronLeft className="size-5" />}
                                        className="size-10 hover:bg-ink/5"
                                        disabled={pageNumber <= 1}
                                        onClick={() => setPageNumber((page) => page - 1)}
                                    />
                                    <span className="font-sans text-sm text-ink tabular-nums">
                                        第 {pageNumber} / {document.numPages} 頁
                                    </span>
                                    <IconButton
                                        label="下一頁"
                                        icon={<ChevronRight className="size-5" />}
                                        className="size-10 hover:bg-ink/5"
                                        disabled={pageNumber >= document.numPages}
                                        onClick={() => setPageNumber((page) => page + 1)}
                                    />
                                </div>
                            </div>

                            <aside className="flex min-h-0 flex-col gap-4 overflow-y-auto">
                                <section className="flex flex-col gap-2">
                                    <h3 className="font-sans text-base font-medium text-ink">
                                        自動偵測
                                    </h3>
                                    {!hasText ? (
                                        <p className="font-sans text-sm text-copy-muted">
                                            這份檔案沒有可辨識的文字（例如掃描檔或照片），請手動框選。
                                        </p>
                                    ) : (
                                        <>
                                            <p className="font-sans text-sm text-copy-muted">
                                                會找出身分證字號、手機、電話與
                                                Email。姓名、學校等請輸入關鍵字。
                                            </p>
                                            <form
                                                className="flex gap-2"
                                                onSubmit={(event) => {
                                                    event.preventDefault();
                                                    // The dialog is portaled out of the editor form in the DOM,
                                                    // but React still bubbles submit to it.
                                                    event.stopPropagation();
                                                    void scan(document, parseKeywords(keywords));
                                                }}
                                            >
                                                <Input
                                                    value={keywords}
                                                    placeholder="例如：王小明, 某某高中"
                                                    aria-label="要遮蔽的關鍵字"
                                                    onChange={(event) =>
                                                        setKeywords(event.target.value)
                                                    }
                                                />
                                                <Button
                                                    type="submit"
                                                    variant="secondary"
                                                    size="sm"
                                                    disabled={scanning}
                                                    className="shrink-0"
                                                >
                                                    搜尋
                                                </Button>
                                            </form>
                                            <p role="status" className="font-sans text-sm text-ink">
                                                {scanning
                                                    ? "偵測中…"
                                                    : totalSuggestions > 0
                                                      ? `找到 ${totalSuggestions} 處建議（虛線框），點一下即可套用。`
                                                      : "目前沒有其他建議。"}
                                            </p>
                                            {totalSuggestions > 0 && !scanning && (
                                                <Button
                                                    type="button"
                                                    variant="secondary"
                                                    size="sm"
                                                    className="gap-2 self-start"
                                                    onClick={acceptAll}
                                                >
                                                    <Sparkles aria-hidden className="size-4" />
                                                    全部套用
                                                </Button>
                                            )}
                                        </>
                                    )}
                                </section>

                                <section className="flex flex-col gap-2 border-t border-ink/10 pt-4">
                                    <h3 className="font-sans text-base font-medium text-ink">
                                        遮蔽區塊
                                    </h3>
                                    <p className="font-sans text-sm text-copy-muted">
                                        全部 {totalRects} 處，這一頁 {pageRects.length}{" "}
                                        處。點選框上的 ✕ 可移除。
                                    </p>
                                    {pageRects.length > 0 && (
                                        <Button
                                            type="button"
                                            variant="secondary"
                                            size="sm"
                                            className="gap-2 self-start"
                                            onClick={() =>
                                                setRects((current) => ({
                                                    ...current,
                                                    [pageNumber]: []
                                                }))
                                            }
                                        >
                                            <Trash2 aria-hidden className="size-4" />
                                            清除這一頁
                                        </Button>
                                    )}
                                </section>
                            </aside>
                        </div>
                    )}

                    <div className="flex flex-col gap-3 border-t border-ink/10 pt-4">
                        <ErrorText>{error}</ErrorText>
                        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                            <Dialog.Close asChild>
                                <Button variant="secondary" size="base" disabled={exporting}>
                                    取消
                                </Button>
                            </Dialog.Close>
                            <Button
                                type="button"
                                size="base"
                                disabled={!document || exporting || totalRects === 0}
                                onClick={apply}
                            >
                                {exporting ? "處理中…" : "套用遮蔽"}
                            </Button>
                        </div>
                    </div>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}

const MIN_FRACTION = 0.005;

function RedactionPage({
    document,
    pageNumber,
    rects,
    suggestions,
    onDraw,
    onRemove,
    onAccept
}: {
    document: PDFDocumentProxy;
    pageNumber: number;
    rects: RedactionRect[];
    suggestions: RedactionSuggestion[];
    onDraw: (rect: RedactionRect) => void;
    onRemove: (id: string) => void;
    onAccept: (suggestion: RedactionSuggestion) => void;
}) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const surfaceRef = useRef<HTMLDivElement>(null);
    const [ratio, setRatio] = useState<number | null>(null);
    const [draft, setDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(
        null
    );

    useEffect(() => {
        let cancelled = false;
        let task: { cancel: () => void } | null = null;
        void document.getPage(pageNumber).then(async (page) => {
            if (cancelled || !canvasRef.current) return;
            const points = page.getViewport({ scale: 1 });
            const scale = Math.min(2, 1600 / Math.max(points.width, points.height));
            const viewport = page.getViewport({ scale });
            const canvas = canvasRef.current;
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            setRatio(points.width / points.height);
            const render = page.render({ canvas, viewport, background: "white" });
            task = render;
            await render.promise.catch(() => undefined);
        });
        return () => {
            cancelled = true;
            task?.cancel();
        };
    }, [document, pageNumber]);

    function point(event: PointerEvent<HTMLDivElement>) {
        const box = surfaceRef.current!.getBoundingClientRect();
        return {
            x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)),
            y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height))
        };
    }

    function finish() {
        if (!draft) return;
        const rect = {
            id: crypto.randomUUID(),
            x: Math.min(draft.x0, draft.x1),
            y: Math.min(draft.y0, draft.y1),
            w: Math.abs(draft.x1 - draft.x0),
            h: Math.abs(draft.y1 - draft.y0)
        };
        setDraft(null);
        if (rect.w > MIN_FRACTION && rect.h > MIN_FRACTION) onDraw(rect);
    }

    const box = (rect: { x: number; y: number; w: number; h: number }) => ({
        left: `${rect.x * 100}%`,
        top: `${rect.y * 100}%`,
        width: `${rect.w * 100}%`,
        height: `${rect.h * 100}%`
    });

    return (
        <div
            className="relative mx-auto w-full max-w-3xl shadow-[var(--shadow-card)]"
            style={ratio ? { aspectRatio: String(ratio) } : undefined}
        >
            <canvas ref={canvasRef} aria-hidden className="block h-full w-full bg-white" />
            <div
                ref={surfaceRef}
                role="application"
                aria-label={`第 ${pageNumber} 頁，拖曳框選要遮蔽的範圍`}
                className="absolute inset-0 cursor-crosshair touch-none select-none"
                onPointerDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    const { x, y } = point(event);
                    setDraft({ x0: x, y0: y, x1: x, y1: y });
                }}
                onPointerMove={(event) => {
                    if (!draft) return;
                    const { x, y } = point(event);
                    setDraft({ ...draft, x1: x, y1: y });
                }}
                onPointerUp={finish}
                onPointerCancel={() => setDraft(null)}
            >
                {rects.map((rect) => (
                    <div
                        key={rect.id}
                        className="absolute border border-ink/60 bg-ink/10 backdrop-blur-md"
                        style={box(rect)}
                    >
                        <button
                            type="button"
                            aria-label="移除這個遮蔽區塊"
                            className="absolute -top-3 -right-3 flex size-6 cursor-pointer items-center justify-center rounded-full bg-ink text-surface focus-ring"
                            onClick={() => onRemove(rect.id)}
                        >
                            <X aria-hidden className="size-3.5" />
                        </button>
                    </div>
                ))}
                {suggestions.map((item) => (
                    <button
                        key={item.id}
                        type="button"
                        title={`${item.label}：點一下套用`}
                        aria-label={`套用建議：${item.label}`}
                        className="absolute cursor-pointer border-2 border-dashed border-danger bg-danger/10 focus-ring hover:bg-danger/20"
                        style={box(item)}
                        onClick={() => onAccept(item)}
                    />
                ))}
                {draft && (
                    <div
                        className="pointer-events-none absolute border-2 border-ink bg-ink/10"
                        style={box({
                            x: Math.min(draft.x0, draft.x1),
                            y: Math.min(draft.y0, draft.y1),
                            w: Math.abs(draft.x1 - draft.x0),
                            h: Math.abs(draft.y1 - draft.y0)
                        })}
                    />
                )}
            </div>
        </div>
    );
}
