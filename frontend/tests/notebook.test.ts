import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString, decodePDFRawStream } from 'pdf-lib';
import {
  dropPageMap,
  insertPageMap,
  mergeParts,
  readPart,
  rebuildPdf,
} from '../src/services/notebook.ts';

/** Each page is recognised by its width. */
async function makePdf(...widths: number[]) {
  const pdf = await PDFDocument.create();
  for (const w of widths) pdf.addPage([w, 500]).drawText(`page-${w}`);
  return pdf;
}
const asFile = async (name: string, pdf: PDFDocument) =>
  new File([new Uint8Array(await pdf.save())], name, { type: 'application/pdf' });
const buffer = (bytes: Uint8Array) => new Uint8Array(bytes).buffer;
const widths = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes)).getPages().map((p) => p.getWidth());

/** Text still stored anywhere in the file, on a page or not. */
async function storedText(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes);
  return pdf.context
    .enumerateIndirectObjects()
    .flatMap(([, obj]) =>
      obj instanceof PDFRawStream ? [Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1')] : [],
    )
    .join('\n');
}
const hex = (text: string) => Buffer.from(text).toString('hex').toUpperCase();

test('page maps for inserting at the front, middle and end, and for dropping', () => {
  assert.deepEqual(insertPageMap(3, 0, 1), [null, 1, 2, 3]);
  assert.deepEqual(insertPageMap(3, 2, 2), [1, 2, null, null, 3]);
  assert.deepEqual(insertPageMap(3, 3, 1), [1, 2, 3, null]);
  assert.deepEqual(dropPageMap(3, 2), [1, 3]);
});

test('merging keeps the picked order, also when one file is used twice', async () => {
  const a = await readPart(await asFile('a.pdf', await makePdf(101, 102)));
  const b = await readPart(await asFile('b.pdf', await makePdf(201)));
  assert.equal(a.pageCount, 2);
  assert.deepEqual(await widths(await mergeParts([b, a, b])), [201, 101, 102, 201]);
});

test('inserting puts the new pages, in order, at the chosen place', async () => {
  const current = await (await makePdf(101, 102, 103)).save();
  const b = await readPart(await asFile('b.pdf', await makePdf(201, 202)));
  const c = await readPart(await asFile('c.pdf', await makePdf(301)));
  const out = await rebuildPdf(buffer(current), 3, insertPageMap(3, 1, 3), [b, c]);
  assert.deepEqual(await widths(out), [101, 201, 202, 301, 102, 103]);
});

test('a copy whose page count changed elsewhere is refused', async () => {
  const current = await (await makePdf(101)).save();
  await assert.rejects(rebuildPdf(buffer(current), 2, dropPageMap(2, 1)), /nơi khác/);
});

test('a dropped page is gone from the file, even when another page links to it', async () => {
  const pdf = await makePdf(101, 102, 103);
  const link = (extra: object) =>
    pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], ...extra }));
  pdf.getPage(0).node.set(
    PDFName.of('Annots'),
    pdf.context.obj([
      link({ Dest: [pdf.getPage(1).ref, 'Fit'] }),
      link({ A: { S: 'URI', URI: PDFString.of('https://example.com') } }),
    ]),
  );
  const current = await pdf.save();
  assert.ok((await storedText(current)).includes(hex('page-102')));

  const out = await rebuildPdf(buffer(current), 3, dropPageMap(3, 2));
  assert.deepEqual(await widths(out), [101, 103]);
  const text = await storedText(out);
  assert.ok(text.includes(hex('page-101')) && !text.includes(hex('page-102')));
  assert.equal((await PDFDocument.load(out)).getPage(0).node.Annots()?.size(), 1);
});

/** For each link on the first page, the width of the page it opens. */
async function linkedWidths(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes);
  const annots = pdf.getPage(0).node.Annots();
  return Array.from({ length: annots?.size() ?? 0 }, (_, i) => {
    const dest = annots!.lookup(i, PDFDict).lookup(PDFName.of('Dest'), PDFArray);
    return pdf.getPages().find((p) => p.ref === dest.get(0))?.getWidth();
  });
}

test('a table of contents still works after pages are dropped, inserted or merged', async () => {
  const pdf = await makePdf(101, 102, 103, 104);
  const { context } = pdf;
  const to = (page: number) => context.obj([pdf.getPage(page - 1).ref, 'XYZ', 0, 400, null]);
  const link = (extra: object) => context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], ...extra });
  pdf.catalog.set(
    PDFName.of('Names'),
    context.obj({ Dests: { Kids: [{ Names: [PDFString.of('sec.3'), { D: to(3) }, PDFString.of('sec.4'), to(4)] }] } }),
  );
  pdf.catalog.set(PDFName.of('Dests'), context.obj({ old: to(4) }));
  pdf.getPage(0).node.set(
    PDFName.of('Annots'),
    context.obj([
      link({ Dest: to(2) }),
      link({ A: { S: 'GoTo', D: PDFString.of('sec.3') } }),
      link({ Dest: PDFString.of('sec.4') }),
      link({ Dest: 'old' }),
      link({ Dest: PDFString.of('missing') }),
    ]),
  );
  const current = await pdf.save();
  assert.deepEqual(await linkedWidths(await rebuildPdf(buffer(current), 4, dropPageMap(4, 2))), [103, 104, 104]);

  const part = await readPart(await asFile('b.pdf', await makePdf(201)));
  const inserted = await rebuildPdf(buffer(current), 4, insertPageMap(4, 1, 1), [part]);
  assert.deepEqual(await linkedWidths(inserted), [102, 103, 104, 104]);

  const report = await readPart(await asFile('a.pdf', await PDFDocument.load(current)));
  await mergeParts([report, part]);
  // The same parts are used again when the first try could not be uploaded
  assert.deepEqual(await linkedWidths(await mergeParts([report, part])), [102, 103, 104, 104]);
});

test('locked and broken files are refused by name', async () => {
  const locked = await makePdf(101);
  locked.context.trailerInfo.Encrypt = locked.context.register(locked.context.obj({ Filter: 'Standard' }));
  await assert.rejects(readPart(await asFile('khoa.pdf', locked)), /khoa\.pdf.*mật khẩu/);
  const broken = new File(['not a pdf'], 'hong.pdf', { type: 'application/pdf' });
  await assert.rejects(readPart(broken), /hong\.pdf.*hỏng/);
});
