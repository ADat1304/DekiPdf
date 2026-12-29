import assert from 'node:assert/strict';
import { bodyTextSize } from '../src/features/reader/ink/textSize.ts';
import { test } from 'node:test';
import { erasePoints } from '../src/features/reader/ink/eraseStroke.ts';
import { InputGate } from '../src/features/reader/ink/inputGate.ts';
import {
  clampMove,
  clampScale,
  isInLasso,
  strokeBox,
  transformStroke,
} from '../src/features/reader/ink/selection.ts';
import type { InkStroke } from '../src/types/erd.ts';

const size = { width: 1000, height: 1000 };
const line = (...xs: number[]) => xs.map((x) => ({ x, y: 0.5 }));
const at = (x: number, y = 0.5) => ({ x, y });
const erase = (points: { x: number; y: number }[], x: number, y = 0.5, radius = 100) =>
  erasePoints(points, at(x, y), at(x, y), radius, size);

test('erasing the middle of two distant points cuts at the circle edge', () => {
  assert.deepEqual(erase(line(0.1, 0.9), 0.5), [line(0.1, 0.4), line(0.6, 0.9)]);
});

test('erasing an end keeps the rest', () => {
  assert.deepEqual(erase(line(0.1, 0.5, 0.9), 0.1), [line(0.2, 0.5, 0.9)]);
});

test('erasing everything leaves nothing; missing returns null', () => {
  assert.deepEqual(erase(line(0.45, 0.5, 0.55), 0.5), []);
  assert.equal(erase(line(0.1, 0.9), 0.5, 0.8), null);
});

test('a dot is removed only when hit', () => {
  assert.deepEqual(erase(line(0.5), 0.55), []);
  assert.equal(erase(line(0.5), 0.8), null);
});

test('a fast swipe erases the whole swept path', () => {
  const result = erasePoints(line(0.1, 0.9), at(0.4), at(0.6), 50, size);
  assert.deepEqual(result, [line(0.1, 0.35), line(0.65, 0.9)]);
  const crossing = erasePoints(line(0.1, 0.9), at(0.5, 0.1), at(0.5, 0.9), 50, size);
  assert.deepEqual(crossing, [line(0.1, 0.45), line(0.55, 0.9)]);
});

test('a stroke crossed twice gives three pieces', () => {
  const zigzag = [at(0.1, 0.2), at(0.9, 0.2), at(0.9, 0.4), at(0.1, 0.4)];
  const result = erasePoints(zigzag, at(0.5, 0.1), at(0.5, 0.5), 50, size);
  assert.equal(result?.length, 3);
});

test('repeating the same erase changes nothing', () => {
  const [left, right] = erase(line(0.1, 0.9), 0.5)!;
  assert.equal(erase(left, 0.5), null);
  assert.equal(erase(right, 0.5), null);
});

test('non-square pages use a round eraser', () => {
  const vertical = [at(0.5, 0.1), at(0.5, 0.9)];
  const result = erasePoints(vertical, at(0.5), at(0.5), 100, { width: 1000, height: 2000 });
  assert.deepEqual(result, [[at(0.5, 0.1), at(0.5, 0.45)], [at(0.5, 0.55), at(0.5, 0.9)]]);
});

test('without a pen one finger draws and a second finger cancels the draft', () => {
  const gate = new InputGate();
  let cancelled = 0;
  gate.down(1, 'touch');
  assert.ok(gate.canDraw('touch'));
  gate.begin(1, 'touch', () => { cancelled += 1; });
  gate.down(2, 'touch');
  assert.equal(cancelled, 1);
  assert.equal(gate.canDraw('touch'), false);
  gate.up(2);
  gate.up(1);
  gate.down(3, 'touch');
  assert.ok(gate.canDraw('touch'));
});

test('a pen cancels the palm draft and blocks touch while it is down', () => {
  const gate = new InputGate();
  let cancelled = 0;
  gate.down(1, 'touch');
  gate.begin(1, 'touch', () => { cancelled += 1; });
  gate.down(2, 'pen');
  assert.equal(cancelled, 1);
  assert.ok(gate.canDraw('pen'));
  gate.begin(2, 'pen', () => { cancelled += 1; });
  gate.down(3, 'touch');
  assert.equal(cancelled, 1, 'palm must not cancel the pen');
  assert.equal(gate.canDraw('touch'), false);
  assert.ok(gate.penDown);
});

test('a lost pointerup does not block finger drawing', () => {
  const gate = new InputGate();
  gate.down(1, 'touch', true);
  gate.down(2, 'touch', true);
  assert.ok(gate.canDraw('touch'));
});

test('after the pen lifts, a palm is ignored for a moment, then fingers draw again', () => {
  const gate = new InputGate();
  let time = 1000;
  gate.now = () => time;
  gate.down(1, 'pen');
  gate.up(1);
  time += 300;
  gate.down(2, 'touch', true);
  assert.equal(gate.canDraw('touch'), false);
  assert.ok(gate.canDraw('pen'));
  gate.up(2);
  time += 600;
  gate.down(3, 'touch', true);
  assert.ok(gate.canDraw('touch'));
});

const pencil = (points: { x: number; y: number }[], extra = {}) =>
  ({ id: 's', tool: 'pencil', stroke_width: 6, points_json: points, ...extra }) as InkStroke;
const square = [at(0.4, 0.4), at(0.6, 0.4), at(0.6, 0.6), at(0.4, 0.6)];

test('lasso picks a stroke when at least half of it is inside', () => {
  assert.equal(isInLasso(line(0.45, 0.55), square), true);
  assert.equal(isInLasso(line(0.45, 0.62), square), true);
  assert.equal(isInLasso(line(0.1, 0.45), square), false);
  // Both ends outside but most of the line inside: sparse points must not matter
  assert.equal(isInLasso(line(0.38, 0.62), square), true);
});

test('stroke box includes the line width', () => {
  const box = strokeBox(pencil(line(0.2, 0.4)), { width: 1000, height: 2000 }, 10);
  assert.deepEqual(box, { x0: 0.195, y0: 0.4975, x1: 0.405, y1: 0.5025 });
});

test('moving stops at the page edge', () => {
  const box = { x0: 0.2, y0: 0.2, x1: 0.4, y1: 0.4 };
  assert.deepEqual(clampMove(box, -0.5, 0.9), { dx: -0.2, dy: 0.6 });
  assert.deepEqual(clampMove(box, 0.1, -0.1), { dx: 0.1, dy: -0.1 });
});

test('resizing stops at the page edge and at the minimum', () => {
  const box = { x0: 0.2, y0: 0.2, x1: 0.4, y1: 0.4 };
  assert.ok(Math.abs(clampScale(box, at(0.2, 0.2), 10, 0.1) - 4) < 1e-9);
  assert.ok(Math.abs(clampScale(box, at(0.4, 0.4), 10, 0.1) - 2) < 1e-9);
  assert.equal(clampScale(box, at(0.2, 0.2), -3, 0.1), 0.1);
  assert.equal(clampScale(box, at(0.2, 0.2), 1.5, 0.1), 1.5);
});

test('resizing scales points and width around the fixed corner, within server limits', () => {
  const grown = transformStroke(pencil(line(0.2, 0.4)), { ox: 0.2, oy: 0.5, k: 2, dx: 0, dy: 0 });
  assert.deepEqual(grown.points_json, line(0.2, 0.6));
  assert.equal(grown.stroke_width, 12);
  const marker = transformStroke(pencil(line(0.2, 0.4), { stroke_width: 60 }), { ox: 0, oy: 0, k: 2, dx: 0.5, dy: 0 });
  assert.equal(marker.stroke_width, 80);
  assert.equal(marker.points_json[1].x, 1);
  const text = transformStroke(pencil(line(0.2), { tool: 'typewriter', stroke_width: 16 }), { ox: 0, oy: 0, k: 0.1, dx: 0, dy: 0 });
  assert.equal(text.stroke_width, 6);
});

test('typed text takes the size most letters of the page have', () => {
  assert.equal(bodyTextSize([{ size: 24, length: 20 }, { size: 9.8, length: 60 }, { size: 10.2, length: 70 }, { size: 12, length: 100 }]), 10);
  assert.equal(bodyTextSize([{ size: 3, length: 50 }]), 6);
  assert.equal(bodyTextSize([]), 12);
});

test('ink on a board keeps its precision, where 1 is a million points', () => {
  const tiny = [at(0.0000012, 0.0000034), at(0.0000512, 0.0000034)];
  const moved = transformStroke(pencil(tiny), { ox: 0, oy: 0, k: 1, dx: 0.0000003, dy: 0 }, 7);
  assert.deepEqual(moved.points_json, [at(0.0000015, 0.0000034), at(0.0000515, 0.0000034)]);
  const box = { x0: 0.00001, y0: 0.00001, x1: 0.00002, y1: 0.00002 };
  assert.deepEqual(clampMove(box, 0.0000012, 0, 7), { dx: 0.0000012, dy: 0 });
  assert.deepEqual(strokeBox(pencil(tiny), { width: 1e6, height: 1e6 }, 0, 7), {
    x0: 0.0000012, y0: 0.0000034, x1: 0.0000512, y1: 0.0000034,
  });
  const pieces = erasePoints(tiny, at(0.0000262, 0.0000034), at(0.0000262, 0.0000034), 5, { width: 1e6, height: 1e6 }, 7);
  assert.deepEqual(pieces?.map((p) => p.map((q) => q.x)), [[0.0000012, 0.0000212], [0.0000312, 0.0000512]]);
});

test('a lasso around part of a long board line needs small steps', () => {
  const path = [at(0, 0.0001), at(0.001, 0.0001)];
  const around = [at(0.0004, 0), at(0.0006, 0), at(0.0006, 0.0002), at(0.0004, 0.0002)];
  assert.equal(isInLasso(path, around, 0.00001), false);
});
