import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  anchoredScroll,
  fitAll,
  layoutBlock,
  mainPage,
  nextBlockPosition,
  surfaceSize,
  visiblePages,
} from '../src/features/reader/board/layout.ts';

const mixed = layoutBlock('a', { x: 400, y: 200 }, [
  { width: 600, height: 800 },
  { width: 800, height: 600 },
]);

test('pages of different sizes stack without overlapping, centred in the column', () => {
  assert.deepEqual(mixed.pages, [
    { x: 500, y: 240, width: 600, height: 800 },
    { x: 400, y: 1056, width: 800, height: 600 },
  ]);
  assert.deepEqual(mixed.box, { x: 400, y: 200, width: 800, height: 1456 });
});

test('a block that has not loaded still has a size', () => {
  const empty = layoutBlock('a', { x: 0, y: 0 }, []);
  assert.ok(empty.box.width > 0 && empty.box.height > 0);
  assert.deepEqual(empty.pages, []);
});

test('the surface covers blocks and ink plus a margin', () => {
  assert.deepEqual(surfaceSize([], []), { width: 4000, height: 3000 });
  assert.deepEqual(surfaceSize([mixed], [{ x: 0.01, y: 0.02 }]), { width: 12000, height: 22000 });
});

test('a new block goes right of the others, level with the first', () => {
  assert.deepEqual(nextBlockPosition([]), { x: 400, y: 200 });
  assert.deepEqual(nextBlockPosition([mixed]), { x: 1320, y: 200 });
});

test('the point under the pointer stays there when zooming', () => {
  assert.equal((anchoredScroll(100, 50, 1, 2) + 50) / 2, 150);
});

const long = layoutBlock('b', { x: 0, y: 0 }, Array(100).fill({ width: 600, height: 800 }));

test('visible pages are the ones in view, nearest the centre first, at most 40', () => {
  assert.deepEqual(visiblePages([long], { x: 0, y: 900, width: 600, height: 100 }), [
    { docId: 'b', page: 2 },
  ]);
  const all = visiblePages([long], { x: 0, y: 0, width: 600, height: long.box.height });
  assert.equal(all.length, 40);
  assert.ok([50, 51].includes(all[0].page));
  assert.deepEqual(visiblePages([long], { x: 5000, y: 0, width: 100, height: 100 }), []);
});

test('the main page is the one with the largest visible area', () => {
  assert.deepEqual(mainPage([mixed, long], { x: 0, y: 700, width: 600, height: 900 }), {
    docId: 'b',
    page: 2,
  });
  assert.equal(mainPage([mixed], { x: 5000, y: 0, width: 100, height: 100 }), null);
});

test('fit all shows blocks and ink, within the zoom limits', () => {
  const small = fitAll([mixed], [], { width: 1000, height: 800 });
  assert.ok(small.scale * mixed.box.width <= 1000 && small.scale * mixed.box.height <= 800);
  assert.ok(small.x <= mixed.box.x && small.y <= mixed.box.y);
  assert.equal(fitAll([long], [], { width: 1000, height: 800 }).scale, 0.1);
  assert.equal(fitAll([], [], { width: 1000, height: 800 }).scale, 1);
});

test('when two PDFs show equally much, the one being read stays the main one', () => {
  const pages = [{ width: 600, height: 800 }, { width: 600, height: 800 }];
  const left = layoutBlock('left', { x: 0, y: 0 }, pages);
  const right = layoutBlock('right', { x: 700, y: 0 }, pages);
  const view = { x: 0, y: 800, width: 1400, height: 900 };
  assert.deepEqual(mainPage([left, right], view, 'right'), { docId: 'right', page: 2 });
  assert.deepEqual(mainPage([left, right], view, 'left'), { docId: 'left', page: 2 });
  assert.equal(mainPage([left, right], { x: 0, y: 800, width: 900, height: 900 }, 'right')?.docId, 'left');
});
