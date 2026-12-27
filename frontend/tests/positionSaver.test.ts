import assert from 'node:assert/strict';
import test from 'node:test';
import { PositionSaver } from '../src/features/reader/board/positionSaver.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

test('quick moves are saved one at a time, and only the last place counts', async () => {
  const saved: string[] = [];
  let release = () => {};
  const saver = new PositionSaver(async (id, at) => {
    await new Promise<void>((resolve) => (release = resolve));
    saved.push(`${id}:${at.x},${at.y}`);
  }, () => assert.fail('nothing failed'));
  saver.move('a', { x: 0, y: 0 }, { x: 1, y: 0 });
  saver.move('a', { x: 1, y: 0 }, { x: 2, y: 0 });
  saver.move('a', { x: 2, y: 0 }, { x: 3, y: 0 });
  assert.equal(saver.isSaving, true);
  release();
  await settle();
  release();
  await settle();
  assert.deepEqual(saved, ['a:1,0', 'a:3,0']);
  assert.equal(saver.isSaving, false);
});

test('a failed save puts the block back where the server has it', async () => {
  const back: unknown[] = [];
  let online = true;
  const saver = new PositionSaver(
    async () => {
      if (!online) throw new Error('offline');
    },
    (id, at) => back.push([id, at]),
  );
  saver.move('a', { x: 0, y: 0 }, { x: 5, y: 5 });
  await settle();
  online = false;
  saver.move('a', { x: 5, y: 5 }, { x: 9, y: 9 });
  await settle();
  assert.deepEqual(back, [['a', { x: 5, y: 5 }]]);
  assert.equal(saver.isSaving, false);
});

test('a block taken off the board is not saved any more', async () => {
  const saved: string[] = [];
  let release = () => {};
  const saver = new PositionSaver(async (id) => {
    await new Promise<void>((resolve) => (release = resolve));
    saved.push(id);
  }, () => assert.fail('nothing failed'));
  saver.move('a', { x: 0, y: 0 }, { x: 1, y: 0 });
  saver.move('b', { x: 0, y: 0 }, { x: 1, y: 0 });
  saver.forget('b');
  release();
  await settle();
  assert.deepEqual(saved, ['a']);
  assert.equal(saver.isSaving, false);
});
