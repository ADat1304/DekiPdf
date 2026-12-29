import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { NormalizedRect } from '../types/erd';
import { getOcrText } from './ocr';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.js?v=4.10.38';

export interface LoadedPdfInfo {
  pdfDoc: PDFDocumentProxy;
  totalPages: number;
  hasTextLayer: boolean;
  pageTextCache: Map<number, string>;
}

export async function loadPdfFromBuffer(buffer: ArrayBuffer): Promise<LoadedPdfInfo> {
  // Clone slice so pdfjs worker transfer doesn't detach caller's buffer if reused
  const copy = buffer.slice(0);
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(copy) });
  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;

  // BR-01: Sample up to first 5 pages to verify if document has a selectable text layer
  const sampleLimit = Math.min(totalPages, 5);
  let totalChars = 0;
  const pageTextCache = new Map<number, string>();

  for (let p = 1; p <= sampleLimit; p += 1) {
    const page = await pdfDoc.getPage(p);
    const content = await page.getTextContent();
    const pageText = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    pageTextCache.set(p, pageText);
    totalChars += pageText.length;
  }

  return {
    pdfDoc,
    totalPages,
    hasTextLayer: totalChars >= 20,
    pageTextCache,
  };
}

/** Picture of part of a page as a data URL. Drawn anew from the PDF, so it is sharp at any zoom. */
export async function captureRegion(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  rect: NormalizedRect,
): Promise<string> {
  const page = await pdf.getPage(pageNumber);
  const full = page.getViewport({ scale: 1 });
  const width = rect.width * full.width;
  const height = rect.height * full.height;
  const scale = Math.min(2.5, 2000 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const canvasContext = canvas.getContext('2d');
  if (!canvasContext) throw new Error('Không chụp được vùng này.');
  const viewport = page.getViewport({
    scale,
    offsetX: -rect.x * full.width * scale,
    offsetY: -rect.y * full.height * scale,
  });
  await page.render({ canvasContext, viewport }).promise;
  return canvas.toDataURL('image/jpeg', 0.9);
}

/** The page that the link at a point leads to; the point is on the page as shown at scale 1. */
export async function linkedPageAt(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  x: number,
  y: number,
): Promise<number | null> {
  const page = await pdf.getPage(pageNumber);
  const [px, py] = page.getViewport({ scale: 1 }).convertToPdfPoint(x, y);
  const links: { subtype: string; rect: number[]; dest?: string | unknown[] | null }[] = await page.getAnnotations();
  const link = links.find(
    ({ subtype, dest, rect: [x1, y1, x2, y2] }) =>
      subtype === 'Link' && dest && px >= x1 && px <= x2 && py >= y1 && py <= y2,
  );
  const dest = typeof link?.dest === 'string' ? await pdf.getDestination(link.dest) : link?.dest;
  if (!dest) return null;
  const target = dest[0];
  return (typeof target === 'number' ? target : await pdf.getPageIndex(target as { num: number; gen: number })) + 1;
}

/** Size of every page at scale 1, as shown (page rotation applied). */
export async function loadPageSizes(pdf: PDFDocumentProxy): Promise<{ width: number; height: number }[]> {
  const sizes: { width: number; height: number }[] = [];
  for (let first = 1; first <= pdf.numPages; first += 20) {
    const count = Math.min(20, pdf.numPages - first + 1);
    const pages = await Promise.all(Array.from({ length: count }, (_, i) => pdf.getPage(first + i)));
    for (const page of pages) {
      const { width, height } = page.getViewport({ scale: 1 });
      sizes.push({ width, height });
    }
  }
  return sizes;
}

export async function getPagePlainText(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  cache: Map<number, string>,
): Promise<string> {
  const ocrText = getOcrText(pdfDoc, pageNumber);
  const cached = cache.get(pageNumber);
  if (cached !== undefined && !ocrText) {
    return cached;
  }
  const content = ocrText ?? (await (await pdfDoc.getPage(pageNumber)).getTextContent());
  const pageText = content.items
    .map((item) => ('str' in item ? item.str : ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  cache.set(pageNumber, pageText);
  return pageText;
}

export function extractSurroundingContext(pageText: string, selectedText: string, windowSize = 260): string {
  if (!pageText) return '';
  const needle = selectedText.replace(/\s+/g, ' ').trim();
  if (!needle) {
    return pageText.slice(0, windowSize);
  }
  const idx = pageText.toLowerCase().indexOf(needle.toLowerCase());
  if (idx === -1) {
    return pageText.slice(0, windowSize);
  }

  const start = Math.max(0, idx - Math.floor(windowSize / 2));
  const end = Math.min(pageText.length, idx + needle.length + Math.floor(windowSize / 2));
  const snippet = pageText.slice(start, end).trim();
  return `${start > 0 ? '...' : ''}${snippet}${end < pageText.length ? '...' : ''}`;
}

export function computeSelectionRects(
  range: Range,
  pageElement: HTMLElement,
): NormalizedRect[] {
  const pageRect = pageElement.getBoundingClientRect();
  if (pageRect.width <= 0 || pageRect.height <= 0) return [];

  const clientRects = Array.from(range.getClientRects());
  const normalized: NormalizedRect[] = [];

  for (const r of clientRects) {
    if (r.width < 2 || r.height < 2) continue;
    const x = Math.max(0, Math.min(1, (r.left - pageRect.left) / pageRect.width));
    const y = Math.max(0, Math.min(1, (r.top - pageRect.top) / pageRect.height));
    const width = Math.max(0, Math.min(1 - x, r.width / pageRect.width));
    const height = Math.max(0, Math.min(1 - y, r.height / pageRect.height));
    if (width > 0.002 && height > 0.002) {
      normalized.push({ x, y, width, height });
    }
  }

  // Merge adjacent rects on the same line to keep anchor_json compact
  return normalized.slice(0, 40);
}
