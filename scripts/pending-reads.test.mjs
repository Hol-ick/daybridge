import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingReads } from './bridge/pending-reads.mjs';
import { startFixtureBridge } from './test-support/fixture-bridge.mjs';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';

test('three surfaces share only an in-flight identical read, with no fulfilled cache', async () => {
  const reads=pendingReads(); let count=0; let release;
  const held=new Promise(resolve=>{ release=resolve; });
  const operation=async()=>{count+=1;await held;return {value:count};};
  const requests=[reads.read('today',operation),reads.read('today',operation),reads.read('today',operation)];
  await Promise.resolve(); assert.equal(count,1); release();
  assert.deepEqual(await Promise.all(requests),[{value:1},{value:1},{value:1}]);
  assert.equal((await reads.read('today',operation)).value,2);
});

test('a store-operation barrier prevents a later read from joining an earlier snapshot', async () => {
  const reads=pendingReads(); let release;
  const held=new Promise(resolve=>{release=resolve;});
  const old=reads.read('today',async()=>{await held;return 'old';});
  reads.barrier();
  assert.equal(await reads.read('today',async()=>'new'),'new');
  release(); assert.equal(await old,'old');
  await assert.rejects(reads.read('today',async()=>{throw new Error('read failed');}));
  assert.equal(await reads.read('today',async()=>'retry'),'retry');
});

test('three real schedule requests do not multiply a live store-lock wait or remove its owner', async () => {
  const f=await startFixtureBridge();
  try {
    const directory=join(f.dataDir,'.transactions'); await mkdir(directory,{recursive:true});
    const path=join(directory,'store.lock');
    const owner=JSON.stringify({schemaVersion:1,pid:process.pid,token:'fixture-live-owner',date:'2099-01-05'});
    await writeFile(path,owner);
    const start=performance.now();
    const results=await Promise.all(Array.from({length:3},()=>f.request('GET','/api/schedule?date=2099-01-05',undefined,{timeoutMs:7500})));
    assert.ok(results.every(r=>r.status===409));
    assert.ok(performance.now()-start<4500,'read wait multiplied across surfaces');
    assert.equal(await readFile(path,'utf8'),owner);
  } finally {await f.close();}
});
