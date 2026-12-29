import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsScan } from '../src/features/reader/needsScan.ts';

const at = (time: string) => `2026-12-29T${time}`;

test('a scan takes the flagged notes that are new or changed, never those with a card in a deck', () => {
  const note = { is_flagged: true, in_deck: false, last_extracted_at: at('10:00:00'), updated_at: at('09:00:00') };
  assert.equal(needsScan({ ...note, last_extracted_at: null }), true);
  assert.equal(needsScan(note), false);
  assert.equal(needsScan({ ...note, updated_at: note.last_extracted_at }), false);
  assert.equal(needsScan({ ...note, updated_at: at('10:00:00.500000') }), true);
  assert.equal(needsScan({ ...note, is_flagged: false, last_extracted_at: null }), false);
  assert.equal(needsScan({ ...note, in_deck: true, updated_at: at('11:00:00') }), false);
});
