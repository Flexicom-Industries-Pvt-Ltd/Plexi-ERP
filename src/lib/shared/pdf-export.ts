import { toast } from "sonner";
import { isElectron } from "@/lib/pwa/pwa-utils";

export type ReportOrientation = "portrait" | "landscape";

export interface ElectronPdfBridge {
  generatePdfFromHtml?: (
    html: string,
    fileName: string
  ) => Promise<{ ok: boolean; filePath?: string; fileName?: string; error?: string }>;
}

export interface DownloadReportPdfOptions {
  getHtml: () => string;
  fileName: string;
  title: string;
}

export type PdfDownloadOutcome = "electron" | "downloaded";

export interface VerticalBlockBound {
  top: number;
  bottom: number;
}

export interface TableRegionBound {
  top: number;
  bottom: number;
  theadTop: number;
  theadBottom: number;
}

export interface PageSliceRange {
  startY: number;
  endY: number;
  repeatingHeader?: {
    top: number;
    height: number;
  };
}

let cachedCompactLogoPromise: Promise<string | null> | null = null;

/**
 * Infers A4 orientation from `@page` CSS rule in generated print HTML.
 */
export function detectA4Orientation(html: string): ReportOrientation {
  return /@page\s*\{[^}]*size:\s*A4\s+landscape/i.test(html)
    ? "landscape"
    : "portrait";
}

/**
 * Sanitizes a document reference or filename and enforces a single `.pdf` suffix.
 */
export function sanitizePdfFileName(rawName: string): string {
  const cleaned = (rawName || "report")
    .trim()
    .replace(/\.pdf$/i, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const base = cleaned || "report";
  return `${base}.pdf`;
}

/**
 * Returns the clean base title without `.pdf` so browser "Print -> Save as PDF"
 * pre-fills the exact same `<name>.pdf` filename as Save PDF without `.pdf.pdf`.
 */
export function sanitizePrintDocumentTitle(rawName: string): string {
  return sanitizePdfFileName(rawName).replace(/\.pdf$/i, "");
}

/**
 * Strips scripts, resolves root-relative assets against active origin, and
 * optionally swaps `/logo.png` with a cached compact data URI for instant rendering.
 */
export function prepareIsolatedPrintHtml(
  html: string,
  origin: string,
  compactLogoDataUri?: string | null
): string {
  let prepared = html.replace(
    /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
    ""
  );

  if (compactLogoDataUri) {
    prepared = prepared.replace(
      /(src=["'])(?:https?:\/\/[^/"']+)?\/logo\.png(["'])/gi,
      `$1${compactLogoDataUri}$2`
    );
  }

  if (!origin) return prepared;
  const normalizedOrigin = origin.replace(/\/+$/, "");
  return prepared.replace(
    /src=(["'])\/(?!\/)/gi,
    `src=$1${normalizedOrigin}/`
  );
}

/**
 * Computes DOM-aware page slices so multi-page reports break cleanly between
 * table rows and summary cards, honor explicit page breaks, and reserve space
 * to repeat `<thead>` column headers on continuation pages.
 */
export function computeSafePageSlices(
  totalHeightPx: number,
  maxSliceHeightPx: number,
  indivisibleBlocks: VerticalBlockBound[],
  tableRegions: TableRegionBound[] = [],
  forcedBreakYs: number[] = []
): PageSliceRange[] {
  if (totalHeightPx <= 0 || maxSliceHeightPx <= 0) {
    return [];
  }

  const sortedBlocks = [...indivisibleBlocks]
    .filter((b) => Number.isFinite(b.top) && Number.isFinite(b.bottom) && b.bottom > b.top)
    .sort((a, b) => a.top - b.top);

  const sortedBreaks = [...forcedBreakYs]
    .filter((y) => Number.isFinite(y) && y > 0 && y < totalHeightPx)
    .sort((a, b) => a - b);

  const slices: PageSliceRange[] = [];
  let cursor = 0;

  while (cursor < totalHeightPx) {
    const isContinuationPage = slices.length > 0;
    let repeatingHeader: { top: number; height: number } | undefined;

    if (isContinuationPage) {
      const activeTable = tableRegions.find(
        (t) =>
          cursor >= t.theadBottom &&
          cursor < t.bottom - 12 &&
          t.theadBottom > t.theadTop &&
          t.theadBottom - t.theadTop < maxSliceHeightPx * 0.35
      );
      if (activeTable) {
        repeatingHeader = {
          top: Math.round(activeTable.theadTop),
          height: Math.round(activeTable.theadBottom - activeTable.theadTop),
        };
      }
    }

    const availableHeight = repeatingHeader
      ? Math.max(80, maxSliceHeightPx - repeatingHeader.height - 4)
      : maxSliceHeightPx;

    let rawEnd = Math.min(totalHeightPx, cursor + availableHeight);

    // Honor explicit CSS page-break-before inside this page span
    const nextForcedBreak = sortedBreaks.find((y) => y > cursor + 24 && y < rawEnd);
    if (nextForcedBreak !== undefined) {
      rawEnd = Math.floor(nextForcedBreak);
    }

    if (rawEnd >= totalHeightPx) {
      slices.push({ startY: cursor, endY: totalHeightPx, repeatingHeader });
      break;
    }

    let cutY = rawEnd;
    if (nextForcedBreak === undefined) {
      for (const block of sortedBlocks) {
        if (block.top < cutY && block.bottom > cutY) {
          const blockHeight = block.bottom - block.top;
          if (block.top > cursor + 24 && blockHeight < availableHeight * 0.92) {
            cutY = Math.min(cutY, Math.max(cursor + 1, Math.floor(block.top)));
          }
        }
      }
    }

    const safeEnd = cutY > cursor ? cutY : rawEnd;
    slices.push({ startY: cursor, endY: safeEnd, repeatingHeader });
    cursor = safeEnd;
  }

  return slices;
}

/**
 * Loads `/logo.png` once per session and compacts it to a lightweight PNG data URI (~8 KB)
 * so both Electron `printToPDF` (`data:text/html`) and browser `html2canvas` render crisply.
 */
async function getCompactLogoDataUri(origin: string): Promise<string | null> {
  if (typeof window === "undefined" || !origin) return null;
  if (cachedCompactLogoPromise) return cachedCompactLogoPromise;

  cachedCompactLogoPromise = new Promise<string | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timeout = window.setTimeout(() => resolve(null), 2500);

    img.onload = () => {
      window.clearTimeout(timeout);
      try {
        const maxH = 140;
        const ratio = img.naturalHeight > maxH ? maxH / img.naturalHeight : 1;
        const w = Math.max(1, Math.round(img.naturalWidth * ratio));
        const h = Math.max(1, Math.round(img.naturalHeight * ratio));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/png"));
      } catch {
        resolve(null);
      }
    };

    img.onerror = () => {
      window.clearTimeout(timeout);
      resolve(null);
    };

    img.src = `${origin.replace(/\/+$/, "")}/logo.png`;
  });

  return cachedCompactLogoPromise;
}

async function waitForIframeAssets(doc: Document): Promise<void> {
  const imgs = Array.from(doc.images || []);
  const imgPromise =
    imgs.length === 0
      ? Promise.resolve()
      : Promise.all(
          imgs.map(
            (img) =>
              img.complete ||
              new Promise<void>((resolve) => {
                img.addEventListener("load", () => resolve(), { once: true });
                img.addEventListener("error", () => resolve(), { once: true });
              })
          )
        );

  const fontPromise = doc.fonts?.ready
    ? doc.fonts.ready.then(() => undefined).catch(() => undefined)
    : Promise.resolve();

  await Promise.race([
    Promise.all([imgPromise, fontPromise]).then(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, 2000)),
  ]);
}

/**
 * Converts SVG `data:image/svg+xml` elements (e.g., verification QR codes) into
 * crisp PNG data URIs before `html2canvas` runs so browsers never omit SVG images.
 */
async function rasterizeInlineSvgImages(doc: Document): Promise<void> {
  const svgImgs = Array.from(doc.images || []).filter((img) =>
    img.src.startsWith("data:image/svg+xml")
  );
  if (svgImgs.length === 0) return;

  await Promise.all(
    svgImgs.map(
      (imgEl) =>
        new Promise<void>((resolve) => {
          const tempImg = new Image();
          tempImg.onload = () => {
            try {
              const targetW = Math.max(imgEl.clientWidth || 58, 58) * 3;
              const targetH = Math.max(imgEl.clientHeight || 58, 58) * 3;
              const canvas = doc.createElement("canvas");
              canvas.width = targetW;
              canvas.height = targetH;
              const ctx = canvas.getContext("2d");
              if (ctx) {
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(0, 0, targetW, targetH);
                ctx.drawImage(tempImg, 0, 0, targetW, targetH);
                imgEl.src = canvas.toDataURL("image/png");
              }
            } catch {
              // keep original src on fallback
            }
            resolve();
          };
          tempImg.onerror = () => resolve();
          tempImg.src = imgEl.src;
        })
    )
  );
}

/**
 * Works around `html2canvas` 1.4.1's `rowspan` + `border-collapse` header occlusion bug
 * where a second `<thead> <tr>` background color paints over row-1 `rowspan="2"` cells.
 */
function normalizeTableHeadersForCapture(doc: Document): void {
  const win = doc.defaultView;
  if (!win) return;

  const theadRows = Array.from(doc.querySelectorAll("thead tr")) as HTMLElement[];
  for (const tr of theadRows) {
    const trStyle = win.getComputedStyle(tr);
    const trBg = tr.style.backgroundColor || trStyle.backgroundColor;
    const hasOpaqueBg =
      Boolean(trBg) &&
      trBg !== "transparent" &&
      trBg !== "rgba(0, 0, 0, 0)";

    if (hasOpaqueBg) {
      const cells = Array.from(tr.children) as HTMLElement[];
      for (const cell of cells) {
        const cellBg = cell.style.backgroundColor || win.getComputedStyle(cell).backgroundColor;
        if (!cellBg || cellBg === "transparent" || cellBg === "rgba(0, 0, 0, 0)") {
          cell.style.backgroundColor = trBg;
        }
      }
      tr.style.backgroundColor = "transparent";
    }
  }

  const rowspanCells = Array.from(
    doc.querySelectorAll("thead th[rowspan], thead td[rowspan]")
  ) as HTMLElement[];
  for (const cell of rowspanCells) {
    cell.style.position = "relative";
    cell.style.zIndex = "2";
    cell.style.overflow = "visible";
  }
}

/**
 * Neutralizes Tailwind CSS Preflight's global `img { display: block }` ONLY on
 * `html2canvas`'s hidden 1x1 `FontMetrics` measurement `<img>` injected into
 * the parent `document.body`. Without this, `img` wraps to a new line below
 * `<span>Hidden Text</span>` and shifts every text baseline in PDFs downward.
 */
async function withCleanHtml2CanvasFontMetrics<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof document === "undefined" || !document.head) {
    return fn();
  }
  const styleEl = document.createElement("style");
  styleEl.id = "plexi-h2c-fontmetrics-fix";
  styleEl.textContent = `
    body > div[style*="visibility: hidden"][style*="white-space: nowrap"] > img[width="1"][height="1"],
    img[src^="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"] {
      display: inline !important;
    }
  `;
  document.head.appendChild(styleEl);
  try {
    return await fn();
  } finally {
    styleEl.remove();
  }
}

const CAPTURE_NORMALIZATION_STYLE = `
<style id="plexi-pdf-capture-normalize">
  .no-print { display: none !important; }
  html, body {
    background: #ffffff !important;
    height: auto !important;
    min-height: 0 !important;
    overflow: visible !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
</style>`;

/**
 * Lazily renders standalone print HTML into an A4 PDF File with full-width table fit,
 * unclipped rowspan headers, repeating multi-page table headers, and crisp QR/logo assets.
 */
export async function generatePdfFileFromHtml(
  html: string,
  fileName: string
): Promise<File> {
  const safeName = sanitizePdfFileName(fileName);
  const orientation = detectA4Orientation(html);
  const baseWidthPx = orientation === "landscape" ? 1123 : 794;
  const baseHeightPx = orientation === "landscape" ? 794 : 1123;

  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas"),
    import("jspdf"),
  ]);

  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.position = "fixed";
  iframe.style.left = "-10000px";
  iframe.style.top = "0";
  iframe.style.width = `${baseWidthPx}px`;
  iframe.style.height = `${baseHeightPx}px`;
  iframe.style.border = "0";
  iframe.style.opacity = "0";
  iframe.style.pointerEvents = "none";

  document.body.appendChild(iframe);

  try {
    const iframeDoc = iframe.contentDocument;
    if (!iframeDoc) {
      throw new Error("Unable to initialize PDF capture frame");
    }

    const withNormalizedCss = /<\/head>/i.test(html)
      ? html.replace(/<\/head>/i, `${CAPTURE_NORMALIZATION_STYLE}\n</head>`)
      : `${CAPTURE_NORMALIZATION_STYLE}\n${html}`;

    iframeDoc.open();
    iframeDoc.write(withNormalizedCss);
    iframeDoc.close();

    await waitForIframeAssets(iframeDoc);
    await rasterizeInlineSvgImages(iframeDoc);
    normalizeTableHeadersForCapture(iframeDoc);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    const targetBody = iframeDoc.body;
    targetBody.style.margin = "0";
    targetBody.style.background = "#ffffff";

    // Apply compact balanced margin only if template relies purely on @page margins
    const iframeWin = iframeDoc.defaultView || window;
    const computedPadTop = parseFloat(iframeWin.getComputedStyle(targetBody).paddingTop || "0") || 0;
    if (computedPadTop < 4) {
      targetBody.style.padding = "8px";
    }

    // Expand capture width cleanly to match wide multi-column tables so right columns never clip
    const captureWidth = Math.max(
      baseWidthPx,
      targetBody.scrollWidth,
      iframeDoc.documentElement.scrollWidth
    );
    iframe.style.width = `${captureWidth}px`;
    targetBody.style.width = `${captureWidth}px`;

    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    const contentHeight = Math.max(
      targetBody.scrollHeight,
      iframeDoc.documentElement.scrollHeight
    );
    iframe.style.height = `${contentHeight}px`;

    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    // Measure indivisible DOM blocks, table regions, and explicit page breaks before capture
    const bodyRect = targetBody.getBoundingClientRect();
    const cssBlocks: VerticalBlockBound[] = Array.from(
      targetBody.querySelectorAll(
        "tr, .section-title, .kpi-table, .sign-table, .signatures-container, .plexi-doc-control-footer, .side-card, .header-container, .company-header"
      )
    ).map((el) => {
      const r = el.getBoundingClientRect();
      return {
        top: Math.max(0, r.top - bodyRect.top),
        bottom: Math.max(0, r.bottom - bodyRect.top),
      };
    });

    const tableRegions: TableRegionBound[] = Array.from(targetBody.querySelectorAll("table"))
      .map((table) => {
        const thead = table.querySelector("thead");
        if (!thead) return null;
        const tr = table.getBoundingClientRect();
        const hr = thead.getBoundingClientRect();
        return {
          top: Math.max(0, tr.top - bodyRect.top),
          bottom: Math.max(0, tr.bottom - bodyRect.top),
          theadTop: Math.max(0, hr.top - bodyRect.top),
          theadBottom: Math.max(0, hr.bottom - bodyRect.top),
        };
      })
      .filter((t): t is TableRegionBound => t !== null && t.theadBottom > t.theadTop);

    const forcedBreaks: number[] = [];
    for (const el of Array.from(targetBody.querySelectorAll("*")) as HTMLElement[]) {
      const st = iframeWin.getComputedStyle(el);
      if (st.breakBefore === "page" || st.pageBreakBefore === "always") {
        const top = Math.max(0, el.getBoundingClientRect().top - bodyRect.top);
        if (top > 24) forcedBreaks.push(top);
      }
    }

    const canvas = await withCleanHtml2CanvasFontMetrics(() =>
      html2canvas(targetBody, {
        scale: 2,
        useCORS: true,
        backgroundColor: "#ffffff",
        width: captureWidth,
        windowWidth: captureWidth,
        height: contentHeight,
        windowHeight: contentHeight,
        logging: false,
      })
    );

    const pdf = new jsPDF({
      orientation,
      unit: "mm",
      format: "a4",
      compress: true,
    });

    const pageWidthMm = pdf.internal.pageSize.getWidth();
    const pageHeightMm = pdf.internal.pageSize.getHeight();
    const marginMm = 4;
    const printableWidthMm = pageWidthMm - marginMm * 2;
    const printableHeightMm = pageHeightMm - marginMm * 2;

    const renderedHeightMm = (canvas.height * printableWidthMm) / canvas.width;

    // Fit cleanly onto 1 A4 page when no explicit page breaks exist and within compact tolerance
    if (forcedBreaks.length === 0 && renderedHeightMm <= printableHeightMm * 1.04) {
      const imgData = canvas.toDataURL("image/png");
      const targetHeightMm = Math.min(renderedHeightMm, printableHeightMm);
      const targetWidthMm = (canvas.width * targetHeightMm) / canvas.height;
      const offsetX = marginMm + Math.max(0, (printableWidthMm - targetWidthMm) / 2);
      pdf.addImage(
        imgData,
        "PNG",
        offsetX,
        marginMm,
        targetWidthMm,
        targetHeightMm,
        undefined,
        "FAST"
      );
    } else {
      const pxPerMm = canvas.width / printableWidthMm;
      const maxSliceHeightPx = Math.floor(printableHeightMm * pxPerMm);
      const cssToCanvasScale = canvas.width / captureWidth;
      const scaledBlocks = cssBlocks.map((b) => ({
        top: b.top * cssToCanvasScale,
        bottom: b.bottom * cssToCanvasScale,
      }));
      const scaledTables = tableRegions.map((t) => ({
        top: t.top * cssToCanvasScale,
        bottom: t.bottom * cssToCanvasScale,
        theadTop: t.theadTop * cssToCanvasScale,
        theadBottom: t.theadBottom * cssToCanvasScale,
      }));
      const scaledBreaks = forcedBreaks.map((y) => y * cssToCanvasScale);

      const slices = computeSafePageSlices(
        canvas.height,
        maxSliceHeightPx,
        scaledBlocks,
        scaledTables,
        scaledBreaks
      );

      slices.forEach((slice, pageIndex) => {
        const headerPx = slice.repeatingHeader?.height || 0;
        const bodyChunkPx = Math.max(1, Math.round(slice.endY - slice.startY));
        const totalSlicePx = headerPx + bodyChunkPx;

        const sliceCanvas = document.createElement("canvas");
        sliceCanvas.width = canvas.width;
        sliceCanvas.height = totalSlicePx;
        const ctx = sliceCanvas.getContext("2d");
        if (ctx) {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);

          if (slice.repeatingHeader && headerPx > 0) {
            ctx.drawImage(
              canvas,
              0,
              slice.repeatingHeader.top,
              canvas.width,
              headerPx,
              0,
              0,
              canvas.width,
              headerPx
            );
          }

          ctx.drawImage(
            canvas,
            0,
            Math.round(slice.startY),
            canvas.width,
            bodyChunkPx,
            0,
            headerPx,
            canvas.width,
            bodyChunkPx
          );
        }

        if (pageIndex > 0) pdf.addPage();
        const chunkHeightMm = totalSlicePx / pxPerMm;
        pdf.addImage(
          sliceCanvas.toDataURL("image/png"),
          "PNG",
          marginMm,
          marginMm,
          printableWidthMm,
          chunkHeightMm,
          undefined,
          "FAST"
        );
      });
    }

    const pdfBlob = pdf.output("blob");
    return new File([pdfBlob], safeName, { type: "application/pdf" });
  } finally {
    iframe.remove();
  }
}

function triggerBrowserDownload(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * Exports any ERP print preview report directly as a properly named A4 PDF file:
 * - Electron: uses Chromium native `printToPDF` -> Downloads/<docRef>.pdf (revealed in Explorer).
 * - Web Browser: renders unbroken A4 PDF via `generatePdfFileFromHtml` -> browser download `<docRef>.pdf`.
 */
export async function downloadReportPdf(
  options: DownloadReportPdfOptions
): Promise<PdfDownloadOutcome> {
  const rawHtml = options.getHtml();
  const safeName = sanitizePdfFileName(options.fileName);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const compactLogo = await getCompactLogoDataUri(origin);
  const preparedHtml = prepareIsolatedPrintHtml(rawHtml, origin, compactLogo);

  const electronBridge =
    typeof window !== "undefined"
      ? (window as unknown as { electron?: ElectronPdfBridge }).electron
      : undefined;

  if (isElectron() && electronBridge?.generatePdfFromHtml) {
    const result = await electronBridge.generatePdfFromHtml(preparedHtml, safeName);
    if (!result?.ok) {
      throw new Error(result?.error || "Failed to save PDF");
    }

    toast.success(`PDF saved (${result.fileName || safeName})`, {
      description: `Saved to Downloads as ${result.fileName || safeName}.`,
    });
    return "electron";
  }

  const pdfFile = await generatePdfFileFromHtml(preparedHtml, safeName);
  triggerBrowserDownload(pdfFile);

  toast.success(`PDF downloaded (${pdfFile.name})`);
  return "downloaded";
}
