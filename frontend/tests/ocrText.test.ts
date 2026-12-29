import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ocrTextContent, renderScaleFor } from '../src/services/ocrText.ts';

const word = (text: string, x0: number, x1: number) => ({ text, bbox: { x0, y0: 100, x1, y1: 120 } });
const line = (...words: ReturnType<typeof word>[]) => ({
  bbox: { x0: words[0].bbox.x0, y0: 100, x1: words[words.length - 1].bbox.x1, y1: 120 },
  words,
});
const blocks = [{ paragraphs: [{ lines: [line(word('Hello', 20, 60), word('world', 70, 110)), line(word('Bye', 20, 50))] }] }];

/** A page 300 x 400 points; the picture that was read is twice as large. */
const upright = (x: number, y: number) => [x, 400 - y];

test('words keep their place on the page and reach up to the next word', () => {
  const { items } = ocrTextContent(blocks, 2, 300, upright);
  assert.deepEqual(items.map((i) => i.str), ['Hello ', 'world', 'Bye']);
  assert.deepEqual(items.map((i) => i.hasEOL), [false, true, true]);
  assert.deepEqual(items.map((i) => i.width), [25, 20, 15]);
  // 10 points high, left edge at 10, baseline a fifth above the bottom of the line (60 - 2)
  assert.deepEqual(items[0].transform.map((n) => Math.round(n * 100) / 100), [10, 0, 0, 10, 10, 342]);
});

test('a word next to another column ends where it ends', () => {
  const columns = [{ paragraphs: [{ lines: [line(word('goals', 20, 60), word('(B)', 200, 220), word('reactions', 230, 300))] }] }];
  const { items } = ocrTextContent(columns, 2, 300, upright);
  assert.deepEqual(items.map((i) => i.str), ['goals', '(B) ', 'reactions']);
  assert.deepEqual(items.map((i) => i.width), [20, 15, 35]);
  assert.deepEqual(items.map((i) => i.hasEOL), [true, false, true]);
});

/** The picture is 600 wide, so its middle is at 300. */
const read = (...lines: ReturnType<typeof line>[]) =>
  ocrTextContent([{ paragraphs: [{ lines }] }], 2, 300, upright).items.map((i) => i.str.trim());

test('two columns are read one after the other, up to the next full line', () => {
  assert.deepEqual(
    read(
      line(word('title', 20, 580)),
      line(word('103.', 20, 260), word('107.', 340, 560)),
      line(word('left', 20, 100)),
      line(word('right', 340, 420)),
      line(word('goals', 20, 60), word('reactions', 340, 400)),
      line(word('footer', 20, 580)),
    ),
    ['title', '103.', 'left', 'goals', '107.', 'right', 'reactions', 'footer'],
  );
});

test('the rows of a table are kept together', () => {
  assert.deepEqual(
    read(line(word('Date:', 20, 80), word('May', 160, 200)), line(word('Cost:', 20, 80), word('$45', 160, 200))),
    ['Date:', 'May', 'Cost:', '$45'],
  );
});

test('words follow a page that is shown turned by 90 degrees', () => {
  const { items } = ocrTextContent(blocks, 2, 300, (x, y) => [y, x]);
  assert.deepEqual(items[0].transform.map((n) => Math.round(n * 100) / 100), [0, 10, -10, 0, 58, 10]);
});

test('no words gives an empty page', () => {
  assert.deepEqual(ocrTextContent(null, 2, 300, upright).items, []);
});

test('a huge page is read at a size an iPad can hold', () => {
  assert.equal(renderScaleFor(595, 842), 3);
  const scale = renderScaleFor(3000, 4000);
  assert.ok(3000 * 4000 * scale * scale <= 6_000_001);
});
