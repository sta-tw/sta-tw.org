import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { loadPortfolioPDF } from "./portfolio-pdf";

/** A region to blur, in fractions of the page size (0–1) so it stays put
 * whatever scale the page is drawn at. */
export interface RedactionRect {
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface RedactionSuggestion extends RedactionRect {
    /** What matched, shown so the user knows why it was flagged. */
    label: string;
}

export const REDACTABLE_ACCEPT =
    ".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export const isPdfFile = (file: File) =>
    file.type === "application/pdf" || /\.pdf$/i.test(file.name);

export const isRedactableImage = (file: File) =>
    IMAGE_TYPES.has(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name);

const withPdfExtension = (name: string) => name.replace(/\.[^./\\]+$/, "") + ".pdf";

function loadImage(file: File) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => {
            URL.revokeObjectURL(url);
            resolve(image);
        };
        image.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error("image could not be decoded"));
        };
        image.src = url;
    });
}

/** Wraps a photo or scan in a single-page PDF (long side 842pt, A4 height)
 * so it fits the PDF-only portfolio items. */
export async function imageToPdf(file: File): Promise<File> {
    const [{ jsPDF }, image] = await Promise.all([import("jspdf"), loadImage(file)]);
    const long = 842;
    const ratio = image.naturalWidth / image.naturalHeight;
    const width = ratio >= 1 ? long : long * ratio;
    const height = ratio >= 1 ? long / ratio : long;
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 2400 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas is unavailable");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const output = new jsPDF({
        unit: "pt",
        format: [width, height],
        orientation: width > height ? "landscape" : "portrait",
        compress: true
    });
    output.addImage(canvas.toDataURL("image/jpeg", 0.9), "JPEG", 0, 0, width, height);
    canvas.width = canvas.height = 0;
    return new File([output.output("blob")], withPdfExtension(file.name), {
        type: "application/pdf"
    });
}

export function openRedactionDocument(file: Blob): Promise<PDFDocumentProxy> {
    return file.arrayBuffer().then(loadPortfolioPDF);
}

const PATTERNS: { label: string; regex: RegExp }[] = [
    { label: "身分證／居留證號", regex: /[A-Z][1289]\d{8}/g },
    { label: "手機號碼", regex: /09\d{2}[-\s]?\d{3}[-\s]?\d{3}/g },
    { label: "電話號碼", regex: /\(?0\d{1,2}\)?[-\s]?\d{3,4}[-\s]?\d{4}/g },
    { label: "Email", regex: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g }
];

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Splits the user's keyword box ("王小明, 某某高中") into search terms. */
export const parseKeywords = (value: string) =>
    Array.from(new Set(value.split(/[,，、\s]+/).map((word) => word.trim()))).filter(
        (word) => word.length >= 2
    );

/** Flags personal data in a page's text layer. pdfjs only reports a text
 * run's overall box, so where a match sits inside it is estimated by
 * measuring the text in a generic font and scaling to the run's real width,
 * then padded. Returns [] for scans and images. */
export async function findSuggestions(
    page: PDFPageProxy,
    keywords: string[]
): Promise<RedactionSuggestion[]> {
    const { Util } = await import("pdfjs-dist");
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const patterns = [
        ...PATTERNS,
        ...keywords.map((word) => ({
            label: `關鍵字「${word}」`,
            regex: new RegExp(escapeRegExp(word), "gi")
        }))
    ];
    const measure = document.createElement("canvas").getContext("2d");
    const suggestions: RedactionSuggestion[] = [];
    for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const transform = Util.transform(viewport.transform, item.transform);
        const fontHeight = Math.hypot(transform[2], transform[3]);
        const runWidth = item.width * viewport.scale;
        if (fontHeight <= 0 || runWidth <= 0) continue;
        const left = transform[4];
        const top = transform[5] - fontHeight;
        if (measure) measure.font = `${fontHeight}px sans-serif`;
        const measured = measure?.measureText(item.str).width || item.str.length;
        // Width of item.str.slice(0, end) on the page.
        const offset = (end: number) =>
            measure
                ? (measure.measureText(item.str.slice(0, end)).width / measured) * runWidth
                : (end / item.str.length) * runWidth;
        for (const { label, regex } of patterns) {
            regex.lastIndex = 0;
            for (const match of item.str.matchAll(regex)) {
                const start = match.index ?? 0;
                const padX = fontHeight * 0.5;
                const padY = fontHeight * 0.25;
                const x = left + offset(start) - padX;
                const y = top - padY;
                const w = offset(start + match[0].length) - offset(start) + padX * 2;
                const h = fontHeight + padY * 2;
                suggestions.push({
                    id: crypto.randomUUID(),
                    label,
                    x: clamp(x / viewport.width),
                    y: clamp(y / viewport.height),
                    w: Math.min(w / viewport.width, 1 - clamp(x / viewport.width)),
                    h: Math.min(h / viewport.height, 1 - clamp(y / viewport.height))
                });
            }
        }
    }
    return suggestions;
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** Heavy blur that doesn't rely on ctx.filter (missing in older Safari):
 * shrink the region to a few pixels and blow it back up twice, then add
 * noise so the averaged blocks can't be matched back to known glyphs. */
export function blurRegion(canvas: HTMLCanvasElement, rect: RedactionRect) {
    const context = canvas.getContext("2d");
    if (!context) return;
    const x = Math.floor(rect.x * canvas.width);
    const y = Math.floor(rect.y * canvas.height);
    const w = Math.ceil(rect.w * canvas.width);
    const h = Math.ceil(rect.h * canvas.height);
    if (w < 1 || h < 1) return;
    const block = Math.max(16, 0.75 * Math.min(w, h));
    const small = document.createElement("canvas");
    small.width = Math.max(1, Math.round(w / block));
    small.height = Math.max(1, Math.round(h / block));
    const smallContext = small.getContext("2d");
    if (!smallContext) return;
    smallContext.imageSmoothingEnabled = true;
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    for (let pass = 0; pass < 2; pass++) {
        smallContext.clearRect(0, 0, small.width, small.height);
        smallContext.drawImage(canvas, x, y, w, h, 0, 0, small.width, small.height);
        context.drawImage(small, 0, 0, small.width, small.height, x, y, w, h);
    }
    const pixels = context.getImageData(x, y, w, h);
    const data = pixels.data;
    for (let index = 0; index < data.length; index += 4) {
        const noise = (Math.random() - 0.5) * 48;
        data[index] = data[index] + noise;
        data[index + 1] = data[index + 1] + noise;
        data[index + 2] = data[index + 2] + noise;
    }
    context.putImageData(pixels, x, y);
    small.width = small.height = 0;
}

/** Rasterizes every page, blurs the marked regions and writes an image-only
 * PDF — no text layer survives, so the blurred text can't be copied out.
 * Steps down in resolution until the result fits maxBytes; null if not. */
export async function exportRedactedPdf(
    document: PDFDocumentProxy,
    rects: Record<number, RedactionRect[]>,
    fileName: string,
    maxBytes: number
): Promise<File | null> {
    const { jsPDF } = await import("jspdf");
    const canvas = window.document.createElement("canvas");
    try {
        for (const { dpi, quality } of [
            { dpi: 150, quality: 0.85 },
            { dpi: 120, quality: 0.7 },
            { dpi: 96, quality: 0.58 }
        ]) {
            const output = new jsPDF({ unit: "pt", compress: true, putOnlyUsedFonts: true });
            for (let number = 1; number <= document.numPages; number++) {
                const page = await document.getPage(number);
                const points = page.getViewport({ scale: 1 });
                const scale = Math.min(dpi / 72, 2400 / Math.max(points.width, points.height));
                const viewport = page.getViewport({ scale });
                canvas.width = Math.ceil(viewport.width);
                canvas.height = Math.ceil(viewport.height);
                await page.render({ canvas, viewport, background: "white" }).promise;
                for (const rect of rects[number] ?? []) blurRegion(canvas, rect);
                output.addPage(
                    [points.width, points.height],
                    points.width > points.height ? "landscape" : "portrait"
                );
                output.addImage(
                    canvas.toDataURL("image/jpeg", quality),
                    "JPEG",
                    0,
                    0,
                    points.width,
                    points.height
                );
                page.cleanup();
            }
            output.deletePage(1);
            const blob = output.output("blob");
            if (blob.size <= maxBytes) {
                return new File([blob], withPdfExtension(fileName), { type: "application/pdf" });
            }
        }
        return null;
    } finally {
        canvas.width = canvas.height = 0;
    }
}
