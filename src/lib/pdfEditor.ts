import * as pdfjs from "pdfjs-dist";
import type { PDFPageProxy, PageViewport } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import workerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { PDFDocument, PDFFont, StandardFonts, rgb } from "pdf-lib";

pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;

/** Pages are rasterised at this scale (relative to 72dpi PDF points) for crisp display. */
export const RENDER_SCALE = 2;

export type FontFamily = "sans" | "serif" | "mono";

export interface EditableText {
  id: string;
  pageIndex: number;
  original: string;
  text: string;
  /** Baseline origin in PDF user space (points, bottom-left origin). */
  x: number;
  y: number;
  /** Original text run width in points. */
  width: number;
  fontSize: number;
  fontFamily: FontFamily;
  bold: boolean;
  italic: boolean;
  /** Hex colours sampled from the rendered page. */
  color: string;
  bgColor: string;
  isNew: boolean;
  deleted: boolean;
  /** True once the user changed text or style; untouched items are left alone on export. */
  modified: boolean;
}

export interface EditorPage {
  index: number;
  /** Page size in CSS px at scale 1 (== PDF points for unrotated pages). */
  width: number;
  height: number;
  imageUrl: string;
  viewport: PageViewport;
}

export interface LoadedPdf {
  bytes: Uint8Array;
  pages: EditorPage[];
  items: EditableText[];
}

const toHex = (r: number, g: number, b: number) =>
  "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");

export const hexToRgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

/**
 * Guess text + background colour for a box on the rendered canvas: the background is the
 * most common pixel, the text colour is the pixel that differs from it the most.
 */
function sampleColors(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): { color: string; bgColor: string } {
  const fallback = { color: "#000000", bgColor: "#ffffff" };
  const sx = Math.max(0, Math.floor(x));
  const sy = Math.max(0, Math.floor(y));
  const sw = Math.min(ctx.canvas.width - sx, Math.ceil(w));
  const sh = Math.min(ctx.canvas.height - sy, Math.ceil(h));
  if (sw <= 0 || sh <= 0) return fallback;

  const { data } = ctx.getImageData(sx, sy, sw, sh);
  const counts = new Map<number, number>();
  for (let i = 0; i < data.length; i += 4) {
    // Quantise so anti-aliasing noise doesn't split the background vote.
    const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let bgKey = 0;
  let best = -1;
  counts.forEach((c, k) => {
    if (c > best) {
      best = c;
      bgKey = k;
    }
  });
  const bg = [((bgKey >> 10) & 31) << 3, ((bgKey >> 5) & 31) << 3, (bgKey & 31) << 3];

  let fg = [0, 0, 0];
  let maxDist = -1;
  for (let i = 0; i < data.length; i += 4) {
    const d =
      Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]);
    if (d > maxDist) {
      maxDist = d;
      fg = [data[i], data[i + 1], data[i + 2]];
    }
  }
  // Snap near-white backgrounds to pure white so cover boxes don't look grey.
  const bgHex = bg.every((v) => v >= 240) ? "#ffffff" : toHex(bg[0] + 4, bg[1] + 4, bg[2] + 4);
  return { color: toHex(fg[0], fg[1], fg[2]), bgColor: bgHex };
}

function fontInfo(page: PDFPageProxy, fontName: string, styleFamily?: string) {
  let realName = "";
  try {
    // Available once the page has been rendered.
    if (page.commonObjs.has(fontName)) realName = page.commonObjs.get(fontName)?.name ?? "";
  } catch {
    /* font not loaded */
  }
  const n = `${realName} ${styleFamily ?? ""}`.toLowerCase();
  const fontFamily: FontFamily = /courier|mono/.test(n)
    ? "mono"
    : /times|serif|georgia|garamond|cambria/.test(n) && !/sans/.test(n)
      ? "serif"
      : "sans";
  return {
    fontFamily,
    bold: /bold|black|heavy|semibold|demi/.test(n),
    italic: /italic|oblique/.test(n),
  };
}

let idCounter = 0;
export const newId = () => `t${Date.now().toString(36)}${(idCounter++).toString(36)}`;

export async function loadPdf(
  file: File,
  onProgress?: (page: number, total: number) => void,
): Promise<LoadedPdf> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  // pdf.js transfers the buffer to its worker, so hand it a copy.
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;

  const pages: EditorPage[] = [];
  const items: EditableText[] = [];

  for (let i = 0; i < doc.numPages; i++) {
    onProgress?.(i + 1, doc.numPages);
    const page = await doc.getPage(i + 1);
    const viewport = page.getViewport({ scale: 1 });
    const renderViewport = page.getViewport({ scale: RENDER_SCALE });

    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(renderViewport.width);
    canvas.height = Math.floor(renderViewport.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    await page.render({ canvasContext: ctx, viewport: renderViewport }).promise;

    const content = await page.getTextContent();
    for (const raw of content.items) {
      const item = raw as TextItem;
      if (!("str" in item) || !item.str.trim()) continue;
      const [a, b, , , e, f] = item.transform;
      const fontSize = Math.hypot(a, b) || item.height || 10;
      const [vx, vy] = viewport.convertToViewportPoint(e, f);
      const { color, bgColor } = sampleColors(
        ctx,
        vx * RENDER_SCALE,
        (vy - fontSize) * RENDER_SCALE,
        Math.max(item.width, 1) * RENDER_SCALE,
        fontSize * 1.2 * RENDER_SCALE,
      );
      items.push({
        id: newId(),
        pageIndex: i,
        original: item.str,
        text: item.str,
        x: e,
        y: f,
        width: item.width,
        fontSize,
        ...fontInfo(page, item.fontName, content.styles[item.fontName]?.fontFamily),
        color,
        bgColor,
        isNew: false,
        deleted: false,
        modified: false,
      });
    }

    pages.push({
      index: i,
      width: viewport.width,
      height: viewport.height,
      imageUrl: canvas.toDataURL("image/png"),
      viewport,
    });
    page.cleanup();
  }

  await doc.destroy();
  return { bytes, pages, items };
}

const STANDARD_FONTS: Record<FontFamily, [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  // regular, bold, italic, bold-italic
  sans: [
    StandardFonts.Helvetica,
    StandardFonts.HelveticaBold,
    StandardFonts.HelveticaOblique,
    StandardFonts.HelveticaBoldOblique,
  ],
  serif: [
    StandardFonts.TimesRoman,
    StandardFonts.TimesRomanBold,
    StandardFonts.TimesRomanItalic,
    StandardFonts.TimesRomanBoldItalic,
  ],
  mono: [
    StandardFonts.Courier,
    StandardFonts.CourierBold,
    StandardFonts.CourierOblique,
    StandardFonts.CourierBoldOblique,
  ],
};

/** Standard PDF fonts only cover WinAnsi; swap anything else for "?" instead of throwing. */
function encodable(font: PDFFont, text: string) {
  return Array.from(text)
    .map((ch) => {
      try {
        font.encodeText(ch);
        return ch;
      } catch {
        return "?";
      }
    })
    .join("");
}

/**
 * Writes edits onto the original PDF: each changed run is covered with its background colour
 * and redrawn with the closest standard font. Everything else in the file is preserved.
 */
export async function exportEditedPdf(bytes: Uint8Array, items: EditableText[]): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = doc.getPages();
  const fontCache = new Map<StandardFonts, PDFFont>();
  const getFont = async (name: StandardFonts) => {
    if (!fontCache.has(name)) fontCache.set(name, await doc.embedFont(name));
    return fontCache.get(name)!;
  };

  for (const item of items) {
    if (!item.modified && !item.deleted) continue;
    const page = pages[item.pageIndex];
    if (!page) continue;

    if (!item.isNew) {
      page.drawRectangle({
        x: item.x - 1,
        y: item.y - item.fontSize * 0.28,
        width: item.width + 2,
        height: item.fontSize * 1.25,
        color: hexToRgb(item.bgColor),
      });
    }
    if (item.deleted || !item.text.trim()) continue;

    const variant = (item.bold ? 1 : 0) + (item.italic ? 2 : 0);
    const font = await getFont(STANDARD_FONTS[item.fontFamily][variant]);
    page.drawText(encodable(font, item.text), {
      x: item.x,
      y: item.y,
      size: item.fontSize,
      font,
      color: hexToRgb(item.color),
    });
  }

  return doc.save();
}
