import assert from 'node:assert/strict';
import test from 'node:test';
import { applyChange, dropSurface } from '../src/features/reader/ink/history.ts';
import type { InkStroke } from '../src/types/erd.ts';

const stroke = (id: string, document_id: string, second: number, color = '#000'): InkStroke => ({
  id,
  document_id,
  page_number: 1,
  tool: 'pencil',
  color,
  stroke_width: 2,
  opacity: 1,
  points_json: [{ x: 0.1, y: 0.1 }],
  text_content: null,
  // The server sends no zone, the browser sends Z; both are UTC
  created_at: `2026-12-27T10:00:0${second}${second % 2 ? 'Z' : ''}`,
});

test('taking a PDF off the board drops its undo steps and keeps the others', () => {
  const onA = { removed: [], added: [stroke('1', 'a', 1)] };
  const erasedOnB = { removed: [stroke('2', 'b', 2)], added: [] };
  assert.deepEqual(dropSurface([onA, erasedOnB], 'b'), [onA]);
  assert.deepEqual(dropSurface([onA, erasedOnB], 'a'), [erasedOnB]);
});

test('a change keeps the drawing order across two surfaces', () => {
  const a1 = stroke('a1', 'a', 1);
  const b2 = stroke('b2', 'b', 2);
  const a3 = stroke('a3', 'a', 3);
  const undoErase = applyChange({ removed: [], added: [a1] });
  assert.deepEqual(undoErase([b2, a3]).map((s) => s.id), ['a1', 'b2', 'a3']);
});

test('a stroke that is both removed and added is replaced', () => {
  const old = stroke('1', 'a', 1);
  const red = stroke('1', 'a', 1, '#f00');
  assert.deepEqual(applyChange({ removed: [old], added: [red] })([old, stroke('2', 'a', 2)]).map((s) => s.color), ['#f00', '#000']);
});
