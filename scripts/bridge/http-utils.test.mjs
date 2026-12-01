import assert from 'node:assert/strict';
import test from 'node:test';
import {createMutationLock} from './http-utils.mjs';

test('a denied mutation releases the queue for a waiting request and subsequent reentry', async () => {
  const withLock = createMutationLock();
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const writeError = Object.assign(new Error('fixture path unavailable'), {code: 'EACCES'});
  const events = [];

  const first = withLock(async () => {
    events.push('first acquired');
    entered.resolve();
    await release.promise;
    throw writeError;
  });
  const denied = assert.rejects(first, {code: 'EACCES'});
  await entered.promise;
  const waiting = withLock(() => events.push('waiting acquired'));
  await Promise.resolve();
  assert.deepEqual(events, ['first acquired']);

  release.resolve();
  await denied;
  await waiting;
  await withLock(() => events.push('reentry acquired'));
  assert.deepEqual(events, ['first acquired', 'waiting acquired', 'reentry acquired']);
});
