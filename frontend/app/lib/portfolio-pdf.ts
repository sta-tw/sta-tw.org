export async function loadPortfolioPDF(data: ArrayBuffer) {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url
    ).href;
    const task = pdfjs.getDocument({ data, isEvalSupported: false });
    try {
        return await task.promise;
    } catch (error) {
        await task.destroy();
        throw error;
    }
}

export async function compressPortfolioPDF(file: File, maxBytes: number) {
    const [{ jsPDF }, document] = await Promise.all([
        import("jspdf"),
        loadPortfolioPDF(await file.arrayBuffer())
    ]);
    const canvas = window.document.createElement("canvas");
    try {
        for (const { dpi, quality } of [
            { dpi: 150, quality: 0.8 },
            { dpi: 120, quality: 0.68 },
            { dpi: 96, quality: 0.56 }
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
                return new File([blob], file.name, { type: "application/pdf" });
            }
        }
        return null;
    } finally {
        canvas.width = canvas.height = 0;
        await document.destroy();
    }
}
