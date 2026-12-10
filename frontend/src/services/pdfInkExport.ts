import { LineCapStyle, PDFDocument, rgb } from 'pdf-lib';
import type { AnnotationItem, InkPoint, InkStroke } from '../types/erd';

function hexToRgb(hex: string) {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
        .split('')
        .map((c) => c + c)
        .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) {
    return rgb(0.11, 0.1, 0.09);
  }
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return rgb(r, g, b);
}

/**
 * Convert normalized screen-space point (0..1, origin top-left)
 * into PDF user-space coordinates (origin bottom-left), accounting for page rotation.
 */
function toPdfPoint(
  pt: InkPoint,
  pageWidth: number,
  pageHeight: number,
  rotationDeg: number,
): { x: number; y: number } {
  const rot = ((rotationDeg % 360) + 360) % 360;
  if (rot === 90) {
    return {
      x: pt.y * pageWidth,
      y: pt.x * pageHeight,
    };
  }
  if (rot === 180) {
    return {
      x: (1 - pt.x) * pageWidth,
      y: pt.y * pageHeight,
    };
  }
  if (rot === 270) {
    return {
      x: (1 - pt.y) * pageWidth,
      y: (1 - pt.x) * pageHeight,
    };
  }
  return {
    x: pt.x * pageWidth,
    y: (1 - pt.y) * pageHeight,
  };
}

function wrapCanvasLine(ctx: CanvasRenderingContext2D, line: string, maxWidthPx: number): string[] {
  if (!line || ctx.measureText(line).width <= maxWidthPx) return [line];
  const words = line.split(/(\s+)/);
  const result: string[] = [];
  let current = '';

  for (const token of words) {
    const candidate = current + token;
    if (current && ctx.measureText(candidate).width > maxWidthPx) {
      result.push(current.trimEnd());
      current = token.trimStart();
    } else {
      current = candidate;
    }
  }
  if (current) result.push(current);
  return result.length > 0 ? result : [line];
}

/**
 * Render Unicode/Vietnamese text onto a high-DPI offscreen canvas and return PNG bytes + logical size in PDF points.
 */
async function renderTextToPngBytes(
  text: string,
  color: string,
  fontSizePt: number,
  maxWidthPt?: number,
): Promise<{ pngBytes: Uint8Array; widthPt: number; heightPt: number } | null> {
  const rawLines = text.replace(/\r\n/g, '\n').split('\n');
  if (rawLines.every((l) => !l.trim())) return null;

  const dpr = 3;
  const lineHeightPt = fontSizePt * 1.35;
  const padPt = 4;
  const fontSpec = `600 ${fontSizePt * dpr}px "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, sans-serif`;

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) return null;
  mCtx.font = fontSpec;

  const maxContentPx = maxWidthPt ? Math.max(24, (maxWidthPt - padPt * 2) * dpr) : null;
  const lines = maxContentPx
    ? rawLines.flatMap((line) => wrapCanvasLine(mCtx, line, maxContentPx))
    : rawLines;

  let maxLinePx = 0;
  for (const line of lines) {
    const metrics = mCtx.measureText(line || ' ');
    maxLinePx = Math.max(maxLinePx, metrics.width);
  }

  const widthPt = Math.max(12, maxLinePx / dpr + padPt * 2);
  const heightPt = Math.max(lineHeightPt, lines.length * lineHeightPt + padPt * 2);

  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(widthPt * dpr);
  canvas.height = Math.ceil(heightPt * dpr);

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = fontSpec;
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';

  lines.forEach((line, idx) => {
    ctx.fillText(line, padPt * dpr, (padPt + idx * lineHeightPt) * dpr);
  });

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return null;
  const arrayBuffer = await blob.arrayBuffer();
  return {
    pngBytes: new Uint8Array(arrayBuffer),
    widthPt,
    heightPt,
  };
}

/**
 * Embed all saved ink strokes, rectangles, and typewriter texts into the PDF binary
 * and return the new PDF bytes ready for download.
 */
export async function exportPdfWithInkStrokes(
  pdfBytes: ArrayBuffer,
  strokes: InkStroke[],
  annotations: AnnotationItem[] = [],
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();

  // 1. Embed text-selection Highlights (AnnotationItem.anchor_json.rects)
  for (const ann of annotations) {
    const rects = ann.anchor_json?.rects;
    if (!rects || rects.length === 0) continue;
    const page = pages[ann.page_number - 1];
    if (!page) continue;
    const { width: pageWidth, height: pageHeight } = page.getSize();
    const rotationDeg = page.getRotation().angle;
    const color = hexToRgb(ann.color || '#fde047');

    for (const r of rects) {
      const p1 = toPdfPoint({ x: r.x, y: r.y }, pageWidth, pageHeight, rotationDeg);
      const p2 = toPdfPoint(
        { x: r.x + r.width, y: r.y + r.height },
        pageWidth,
        pageHeight,
        rotationDeg,
      );
      const x = Math.min(p1.x, p2.x);
      const y = Math.min(p1.y, p2.y);
      const w = Math.abs(p2.x - p1.x);
      const h = Math.abs(p2.y - p1.y);
      if (w > 0.5 && h > 0.5) {
        page.drawRectangle({
          x,
          y,
          width: w,
          height: h,
          color,
          opacity: 0.35,
        });
      }
    }
  }

  // 2. Embed freehand ink strokes, rectangles, and typewriter texts
  const strokesByPage = new Map<number, InkStroke[]>();
  for (const s of strokes) {
    const list = strokesByPage.get(s.page_number) || [];
    list.push(s);
    strokesByPage.set(s.page_number, list);
  }

  for (const [pageNumber, pageStrokes] of strokesByPage.entries()) {
    const page = pages[pageNumber - 1];
    if (!page) continue;

    const { width: pageWidth, height: pageHeight } = page.getSize();
    const rotationDeg = page.getRotation().angle;
    // Scale stroke_width relative to standard ~600pt page width
    const widthScale = Math.min(pageWidth, pageHeight) / 600;

    for (const stroke of pageStrokes) {
      const pts = stroke.points_json;
      if (!pts || pts.length === 0) continue;
      const color = hexToRgb(stroke.color);

      if (stroke.tool === 'pencil' || stroke.tool === 'highlighter') {
        const thickness = Math.max(0.75, stroke.stroke_width * widthScale);
        if (pts.length === 1) {
          const p = toPdfPoint(pts[0], pageWidth, pageHeight, rotationDeg);
          page.drawCircle({
            x: p.x,
            y: p.y,
            size: thickness / 2,
            color,
            opacity: stroke.opacity,
          });
        } else {
          for (let i = 1; i < pts.length; i += 1) {
            const start = toPdfPoint(pts[i - 1], pageWidth, pageHeight, rotationDeg);
            const end = toPdfPoint(pts[i], pageWidth, pageHeight, rotationDeg);
            page.drawLine({
              start,
              end,
              thickness,
              color,
              opacity: stroke.opacity,
              lineCap: LineCapStyle.Round,
            });
          }
        }
      } else if (stroke.tool === 'rectangle' && pts.length >= 2) {
        const p1 = toPdfPoint(pts[0], pageWidth, pageHeight, rotationDeg);
        const p2 = toPdfPoint(pts[pts.length - 1], pageWidth, pageHeight, rotationDeg);
        const x = Math.min(p1.x, p2.x);
        const y = Math.min(p1.y, p2.y);
        const w = Math.abs(p2.x - p1.x);
        const h = Math.abs(p2.y - p1.y);
        if (w > 1 && h > 1) {
          page.drawRectangle({
            x,
            y,
            width: w,
            height: h,
            borderColor: color,
            borderWidth: Math.max(1, stroke.stroke_width * widthScale),
            borderOpacity: stroke.opacity,
            color,
            opacity: 0.08,
          });
        }
      } else if (stroke.tool === 'typewriter' && stroke.text_content?.trim()) {
        const fontSizePt = Math.max(8, stroke.stroke_width * widthScale);
        const boxWidthPt =
          pts.length >= 2 && pts[1].x > pts[0].x + 0.04
            ? (pts[1].x - pts[0].x) * pageWidth
            : undefined;
        const rendered = await renderTextToPngBytes(
          stroke.text_content,
          stroke.color,
          fontSizePt,
          boxWidthPt,
        );
        if (!rendered) continue;
        const img = await pdfDoc.embedPng(rendered.pngBytes);
        const anchor = toPdfPoint(pts[0], pageWidth, pageHeight, rotationDeg);
        page.drawImage(img, {
          x: anchor.x,
          y: anchor.y - rendered.heightPt,
          width: rendered.widthPt,
          height: rendered.heightPt,
          opacity: stroke.opacity,
        });
      }
    }
  }

  return await pdfDoc.save();
}

export function triggerPdfDownload(bytes: Uint8Array, fileName: string): void {
  const safeBytes = new Uint8Array(bytes);
  const blob = new Blob([safeBytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName.toLowerCase().endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
