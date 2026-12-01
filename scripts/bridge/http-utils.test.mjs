import assert from 'node:assert/strict';
import test from 'node:test';
import {PassThrough} from 'node:stream';
import {createMutationLock, readRequestBody} from './http-utils.mjs';

test('body reader rejects at the byte limit without waiting for EOF or destroying the socket', {timeout: 2000}, async (t) => {
  const request = new PassThrough();
  t.after(() => request.destroy());
  const body = readRequestBody(request, 8);
  request.write(Buffer.from('{"a":"'));
  request.write(Buffer.from('한'));
  await assert.rejects(body, {status: 413, code: 'body_too_large'});
  assert.equal(request.destroyed, false);
});

test('valid JSON exactly at the byte limit survives a split UTF-8 character', async () => {
  const body = Buffer.from('{"a":"한"}');
  const request = new PassThrough();
  const result = readRequestBody(request, body.length);
  request.write(body.subarray(0, 7));
  request.end(body.subarray(7));
  assert.deepEqual(await result, {a: '한'});
});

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
