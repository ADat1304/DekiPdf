import { OPS, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist';
import type { TextContent } from 'pdfjs-dist/types/src/display/text_layer';
import type { Worker } from 'tesseract.js';
import { ocrTextContent, renderScaleFor } from './ocrText';

const IMAGE_OPS = [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject];

/** What was read so far. shortcut: kept until the PDF is closed; store it if reading again gets annoying. */
const results = new WeakMap<PDFDocumentProxy, Map<number, TextContent>>();

let workerPromise: Promise<Worker> | null = null;
let queue: Promise<unknown> = Promise.resolve();

/** Tesseract runs in a web worker; its files come from a CDN the first time a scan is opened. */
function getWorker(): Promise<Worker> {
  workerPromise ??= import('tesseract.js')
    .then(({ createWorker }) => createWorker('eng', undefined, { errorHandler: () => {} }))
    .catch((err) => {
      workerPromise = null; // offline now, maybe not at the next page
      throw err;
    });
  return workerPromise;
}

export function getOcrText(pdfDoc: PDFDocumentProxy, pageNumber: number): TextContent | undefined {
  return results.get(pdfDoc)?.get(pageNumber);
}

/** A page with a picture and next to no text; scanner apps often stamp a few words on it. */
export async function isScan(page: PDFPageProxy, text: TextContent): Promise<boolean> {
  const letters = text.items.map((item) => ('str' in item ? item.str : '')).join('').trim().length;
  if (letters >= 30) return false;
  const { fnArray } = await page.getOperatorList();
  return fnArray.some((op) => IMAGE_OPS.includes(op));
}

async function readPage(page: PDFPageProxy): Promise<TextContent> {
  const viewport = page.getViewport({ scale: 1 });
  const scale = renderScaleFor(viewport.width, viewport.height);
  const scaled = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(scaled.width);
  canvas.height = Math.floor(scaled.height);
  try {
    await page.render({ canvasContext: canvas.getContext('2d')!, viewport: scaled }).promise;
    const worker = await getWorker();
    const { data } = await worker.recognize(canvas, {}, { text: false, blocks: true });
    return ocrTextContent(data.blocks, scale, viewport.width, (x, y) => viewport.convertToPdfPoint(x, y));
  } finally {
    canvas.width = 0; // Safari holds on to the memory of a canvas otherwise
  }
}

/** Read a scanned page, one at a time. Null when nobody waits for it any more by its turn. */
export function ocrPage(page: PDFPageProxy, pdfDoc: PDFDocumentProxy, isWanted: () => boolean) {
  const job = queue.then(async () => {
    const known = getOcrText(pdfDoc, page.pageNumber);
    if (known || !isWanted()) return known ?? null;
    const text = await readPage(page);
    if (!results.has(pdfDoc)) results.set(pdfDoc, new Map());
    results.get(pdfDoc)!.set(page.pageNumber, text);
    return text;
  });
  queue = job.catch(() => {});
  return job;
}
