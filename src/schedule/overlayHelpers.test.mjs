import assert from 'node:assert/strict';
import test from 'node:test';
import {asDate, blockStatusLabel, getScheduleBlocks} from './overlayHelpers.js';

test('legacy blocks skip incomplete records and keep valid order without moving the source', () => {
  const first = {id: 'first', order: 1};
  const second = {id: 'second', order: 2};
  const blocks = [second, null, {id: 'hidden', hidden: true}, {}, first];
  assert.deepEqual(getScheduleBlocks({mode: 'todo', blocks}), [first, second]);
  assert.deepEqual(blocks.map(block => block?.id), ['second', undefined, 'hidden', undefined, 'first']);
});

test('Unix epoch and unknown status strings stay renderable', () => {
  assert.equal(asDate(0)?.getTime(), 0);
  assert.equal(blockStatusLabel('constructor'), '미완료');
});
