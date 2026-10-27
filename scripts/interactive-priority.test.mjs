import test from 'node:test';
import assert from 'node:assert/strict';
import {interactivePriority} from './bridge/interactive-priority.mjs';

test('maintenance waits for interactive requests and tolerates duplicate cleanup', async()=>{
  const priority=interactivePriority({quietMs:0});
  const finish=priority.enter();let entered=false;
  const background=priority.wait().then(()=>{entered=true});
  await new Promise(resolve=>setTimeout(resolve,25));assert.equal(entered,false);
  finish();finish();await background;assert.equal(entered,true);
  const again=priority.enter();again();await priority.wait();
});

test('the quiet interval starts when the last interactive request finishes',async()=>{
  let now=100;const pauses=[];
  const priority=interactivePriority({quietMs:250,clock:()=>now,pause:async ms=>{pauses.push(ms);now+=ms}});
  await priority.wait();assert.deepEqual(pauses,[]);
  const finish=priority.enter();now=600;finish();await priority.wait();assert.deepEqual(pauses,[250]);
});
