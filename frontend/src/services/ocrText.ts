import type { TextContent } from 'pdfjs-dist/types/src/display/text_layer';

/** The parts of a Tesseract result that are used here. */
interface OcrBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
interface OcrLine {
  bbox: OcrBox;
  words: { text: string; bbox: OcrBox }[];
}
export interface OcrBlock {
  paragraphs: { lines: OcrLine[] }[];
}

/** 216 DPI for a normal page; less for huge ones, whose picture would not fit in an iPad's memory. */
export function renderScaleFor(width: number, height: number): number {
  return Math.min(3, Math.sqrt(6_000_000 / (width * height)));
}

/** A gap wider than the line is high is not a space between two words. */
const isWideGap = (line: OcrLine, i: number) =>
  line.words[i].bbox.x0 - line.words[i - 1].bbox.x1 > line.bbox.y1 - line.bbox.y0;

/**
 * Two columns are often read as one, line by line. Put the left one first, so a selection stays in its column.
 * Only a gap in the middle of the page counts: other gaps are those of tables, whose rows belong together.
 */
function splitColumns(lines: OcrLine[], pageWidth: number): OcrLine[] {
  const from = pageWidth * 0.47;
  const to = pageWidth * 0.53;
  const out: OcrLine[] = [];
  let left: OcrLine[] = [];
  let right: OcrLine[] = [];
  const endColumns = () => {
    out.push(...left, ...right);
    left = [];
    right = [];
  };
  for (const line of lines) {
    const { bbox, words } = line;
    const cut = words.findIndex(
      (word, i) => i > 0 && isWideGap(line, i) && words[i - 1].bbox.x1 < to && word.bbox.x0 > from,
    );
    if (cut > 0) {
      left.push({ bbox, words: words.slice(0, cut) });
      right.push({ bbox, words: words.slice(cut) });
    } else if (right.length > 0 && bbox.x1 < to) {
      left.push(line);
    } else if (right.length > 0 && bbox.x0 > from) {
      right.push(line);
    } else {
      endColumns();
      out.push(line);
    }
  }
  endColumns();
  return out;
}

/**
 * The words read from a picture of a page, in the form pdf.js gives for a page with real text.
 * `pageWidth` is that of the page as shown at scale 1.
 * `toPdfPoint` turns a point of the page as shown at scale 1 into the PDF's own coordinates.
 */
export function ocrTextContent(
  blocks: OcrBlock[] | null,
  scale: number,
  pageWidth: number,
  toPdfPoint: (x: number, y: number) => number[],
) {
  const lines = splitColumns(
    (blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)),
    pageWidth * scale,
  );
  const items = lines.flatMap((line) => {
    const { bbox, words } = line;
    const size = (bbox.y1 - bbox.y0) / scale;
    const baseline = bbox.y1 / scale - size * 0.2;
    return words.map((word, i) => {
      const next = i + 1 < words.length && !isWideGap(line, i + 1) ? words[i + 1] : undefined;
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
