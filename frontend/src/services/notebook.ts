import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObjectCopier,
  PDFString,
  type PDFObject,
} from 'pdf-lib';
import { isPdfFile } from '../shared/utils/notebookFiles.ts';

/** One picked file, ready to join a notebook. Images become a one-page PDF. */
export interface NotebookPart {
  key: string;
  name: string;
  size: number;
  pdf: PDFDocument;
  pageCount: number;
}

interface PageRef {
  pdf: PDFDocument;
  index: number;
}

export type PageMap = (number | null)[];

const A4 = { short: 595.28, long: 841.89 };
const MAX_IMAGE_SIDE = 2000;

const range = (from: number, to: number) =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

/** New pages go after page `after` (0 = front). */
export const insertPageMap = (total: number, after: number, count: number): PageMap => [
  ...range(1, after),
  ...Array<null>(count).fill(null),
  ...range(after + 1, total),
];

export const dropPageMap = (total: number, page: number): PageMap =>
  range(1, total).filter((p) => p !== page);

/** A link to another page of the same file. */
interface PageLink {
  annot: PDFDict;
  targetIndex: number;
  /** What to show of that page: the rest of the destination, after the page itself. */
  view: PDFObject[];
}

const isText = (obj: unknown): obj is PDFString | PDFHexString =>
  obj instanceof PDFString || obj instanceof PDFHexString;

/** Destinations that links refer to by name, as in most tables of contents. */
function namedDests(pdf: PDFDocument): Map<string, PDFObject | undefined> {
  const dests = new Map<string, PDFObject | undefined>();
  const old = pdf.catalog.lookup(PDFName.of('Dests'));
  if (old instanceof PDFDict) old.keys().forEach((key) => dests.set(key.decodeText(), old.lookup(key)));

  const names = pdf.catalog.lookup(PDFName.of('Names'));
  const nodes = new Set([names instanceof PDFDict ? names.lookup(PDFName.of('Dests')) : undefined]);
  for (const node of nodes) {
    if (!(node instanceof PDFDict)) continue;
    const kids = node.lookup(PDFName.of('Kids'));
    if (kids instanceof PDFArray) kids.asArray().forEach((_, i) => nodes.add(kids.lookup(i)));
    const entries = node.lookup(PDFName.of('Names'));
    if (!(entries instanceof PDFArray)) continue;
    for (let i = 0; i + 1 < entries.size(); i += 2) {
      const key = entries.lookup(i);
      if (isText(key)) dests.set(key.decodeText(), entries.lookup(i + 1));
    }
  }
  return dests;
}

/**
 * Take the links to other pages off a page: copied as they are, they would drag those pages into the
 * new file, even dropped ones. `restore` puts them back, since a file can be used more than once.
 */
function takePageLinks(pdf: PDFDocument, index: number, dests: Map<string, PDFObject | undefined>) {
  const { node } = pdf.getPage(index);
  const annots = node.Annots();
  const links: PageLink[] = [];
  if (!annots) return { links, restore: () => {} };
  const kept = PDFArray.withContext(pdf.context);
  for (let i = 0; i < annots.size(); i += 1) {
    const annot = annots.lookup(i);
    if (annot instanceof PDFDict && annot.lookup(PDFName.of('Subtype')) === PDFName.of('Link')) {
      const action = annot.lookup(PDFName.of('A'));
      if (!(action instanceof PDFDict) || !action.has(PDFName.of('URI'))) {
        const isGoTo = action instanceof PDFDict && action.lookup(PDFName.of('S')) === PDFName.of('GoTo');
        let dest = isGoTo ? action.lookup(PDFName.of('D')) : annot.lookup(PDFName.of('Dest'));
        if (isText(dest) || dest instanceof PDFName) dest = dests.get(dest.decodeText());
        if (dest instanceof PDFDict) dest = dest.lookup(PDFName.of('D'));
        if (dest instanceof PDFArray && dest.size() > 0) {
          const [page, ...view] = dest.asArray();
          const targetIndex =
            page instanceof PDFNumber ? page.asNumber() : pdf.getPages().findIndex((p) => p.ref === page);
          links.push({ annot, targetIndex, view });
        }
        continue;
      }
    }
    kept.push(annots.get(i));
  }
  node.set(PDFName.of('Annots'), kept);
  return { links, restore: () => node.set(PDFName.of('Annots'), annots) };
}

/** Always builds a fresh file: pdf-lib's removePage leaves the removed content inside the PDF. */
async function assemble(pages: PageRef[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const slots: Awaited<ReturnType<PDFDocument['copyPages']>> = new Array(pages.length);
  for (const pdf of new Set(pages.map((p) => p.pdf))) {
    const wanted = pages.flatMap((p, slot) => (p.pdf === pdf ? [{ slot, index: p.index }] : []));
    const dests = namedDests(pdf);
    const taken = new Map([...new Set(wanted.map((w) => w.index))].map((i) => [i, takePageLinks(pdf, i, dests)]));
    try {
      // One call per source, so its pages keep sharing fonts and images
      const copies = await out.copyPages(pdf, wanted.map((w) => w.index));
      wanted.forEach(({ slot }, i) => {
        slots[slot] = copies[i];
      });
    } finally {
      taken.forEach(({ restore }) => restore());
    }

    const copier = PDFObjectCopier.for(pdf.context, out.context);
    for (const { slot, index } of wanted) {
      for (const { annot, targetIndex, view } of taken.get(index)!.links) {
        const target = wanted.find((w) => w.index === targetIndex);
        if (!target) continue; // that page was dropped
        const link = out.context.obj({ Type: 'Annot', Subtype: 'Link' });
        // Only what cannot lead back to a page of the old file
        for (const key of ['Rect', 'Border', 'BS', 'C', 'H', 'QuadPoints'].map((k) => PDFName.of(k))) {
          const value = annot.get(key);
          if (value) link.set(key, copier.copy(value));
        }
        const dest = out.context.obj([slots[target.slot].ref]);
        view.forEach((v) => dest.push(copier.copy(v)));
        link.set(PDFName.of('Dest'), dest);
        slots[slot].node.addAnnot(out.context.register(link));
      }
    }
  }
  slots.forEach((page) => out.addPage(page));
  return out.save();
}

export function assertFits(bytes: Uint8Array, maxMb: number): void {
  if (maxMb > 0 && bytes.byteLength > maxMb * 1024 * 1024) {
    const mb = (bytes.byteLength / 1024 / 1024).toFixed(1).replace('.', ',');
    throw new Error(`Cả cuốn nặng ${mb} MB, vượt giới hạn ${maxMb} MB. Hãy bỏ bớt file.`);
  }
}

const partPages = (parts: NotebookPart[]): PageRef[] =>
  parts.flatMap((part) => range(0, part.pageCount - 1).map((index) => ({ pdf: part.pdf, index })));

export const mergeParts = (parts: NotebookPart[]) => assemble(partPages(parts));

/** Build the new version of an open document; null entries of pageMap take the parts' pages in order. */
export async function rebuildPdf(
  current: ArrayBuffer,
  totalPages: number,
  pageMap: PageMap,
  parts: NotebookPart[] = [],
): Promise<Uint8Array> {
  const pdf = await loadPdf(current, 'Tài liệu đang mở');
  if (pdf.getPageCount() !== totalPages) {
    throw new Error('Tài liệu này vừa được thay đổi ở nơi khác. Hãy tải lại trang rồi thử lại.');
  }
  const added = partPages(parts);
  return assemble(pageMap.map((old) => (old === null ? added.shift()! : { pdf, index: old - 1 })));
}

async function loadPdf(bytes: ArrayBuffer, name: string): Promise<PDFDocument> {
  try {
    const pdf = await PDFDocument.load(bytes);
    if (pdf.getPageCount() > 0) return pdf;
  } catch (err) {
    if (err instanceof Error && /encrypted/i.test(err.message)) {
      throw new Error(`"${name}" có mật khẩu hoặc bị khóa chỉnh sửa nên không ghép được.`);
    }
  }
  throw new Error(`Không đọc được "${name}". File có thể bị hỏng.`);
}

/** Draw the photo upright (browsers apply its EXIF rotation) and shrink it to a sane size. */
async function imageToJpeg(file: File): Promise<{ bytes: ArrayBuffer; width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const ratio = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
    if (!blob) throw new Error('canvas');
    return { bytes: await blob.arrayBuffer(), width: canvas.width, height: canvas.height };
  } catch {
    throw new Error(`Không đọc được ảnh "${file.name}". Hãy dùng ảnh JPG hoặc PNG.`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The image fills an A4 page from the top; the space left is for writing. */
async function imageToPdf(file: File): Promise<{ pdf: PDFDocument; size: number }> {
  const { bytes, width, height } = await imageToJpeg(file);
  const pdf = await PDFDocument.create();
  const [pageW, pageH] = width > height ? [A4.long, A4.short] : [A4.short, A4.long];
  const fit = Math.min(pageW / width, pageH / height);
  pdf.addPage([pageW, pageH]).drawImage(await pdf.embedJpg(bytes), {
    x: (pageW - width * fit) / 2,
    y: pageH - height * fit,
    width: width * fit,
    height: height * fit,
  });
  await pdf.flush();
  return { pdf, size: bytes.byteLength };
}

let nextKey = 0;

/** Throws a message naming the file when it cannot be used. */
export async function readPart(file: File): Promise<NotebookPart> {
  const { pdf, size } = isPdfFile(file)
    ? { pdf: await loadPdf(await file.arrayBuffer(), file.name), size: file.size }
    : await imageToPdf(file);
  nextKey += 1;
  return { key: `part-${nextKey}`, name: file.name, size, pdf, pageCount: pdf.getPageCount() };
}
