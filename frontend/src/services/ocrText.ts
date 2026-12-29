import type { TextContent } from 'pdfjs-dist/types/src/display/text_layer';

/** The parts of a Tesseract result that are used here. */
interface OcrBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface OcrBlock {
  paragraphs: { lines: { bbox: OcrBox; words: { text: string; bbox: OcrBox }[] }[] }[];
}

/** 216 DPI for a normal page; less for huge ones, whose picture would not fit in an iPad's memory. */
export function renderScaleFor(width: number, height: number): number {
  return Math.min(3, Math.sqrt(6_000_000 / (width * height)));
}

/**
 * The words read from a picture of a page, in the form pdf.js gives for a page with real text.
 * `toPdfPoint` turns a point of the page as shown at scale 1 into the PDF's own coordinates.
 */
export function ocrTextContent(
  blocks: OcrBlock[] | null,
  scale: number,
  toPdfPoint: (x: number, y: number) => number[],
) {
  const lines = (blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
  const items = lines.flatMap(({ bbox, words }) => {
    const size = (bbox.y1 - bbox.y0) / scale;
    const baseline = bbox.y1 / scale - size * 0.2;
    return words.map((word, i) => {
      const following = words[i + 1];
      // Two columns are often read as one line: a gap wider than the line is high is not a space
      const next = following && following.bbox.x0 - word.bbox.x1 <= bbox.y1 - bbox.y0 ? following : undefined;
      const left = word.bbox.x0 / scale;
      const [x, y] = toPdfPoint(left, baseline);
      const [rightX, rightY] = toPdfPoint(left + size, baseline);
      const [upX, upY] = toPdfPoint(left, baseline - size);
      return {
        str: next ? `${word.text} ` : word.text,
        dir: 'ltr',
        // Up to the next word, so a selection has no gaps
        width: ((next ? Math.max(next.bbox.x0, word.bbox.x1) : word.bbox.x1) - word.bbox.x0) / scale,
        height: size,
        transform: [rightX - x, rightY - y, upX - x, upY - y, x, y],
        fontName: 'ocr',
        hasEOL: !next,
      };
    });
  });
  return {
    items,
    styles: { ocr: { ascent: 0.8, descent: -0.2, vertical: false, fontFamily: 'sans-serif' } },
    lang: 'en',
  } satisfies TextContent;
}
