import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument, PDFName, PDFRawStream, PDFString, decodePDFRawStream } from 'pdf-lib';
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

test('locked and broken files are refused by name', async () => {
  const locked = await makePdf(101);
  locked.context.trailerInfo.Encrypt = locked.context.register(locked.context.obj({ Filter: 'Standard' }));
  await assert.rejects(readPart(await asFile('khoa.pdf', locked)), /khoa\.pdf.*mật khẩu/);
  const broken = new File(['not a pdf'], 'hong.pdf', { type: 'application/pdf' });
  await assert.rejects(readPart(broken), /hong\.pdf.*hỏng/);
});
