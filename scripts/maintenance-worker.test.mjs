import test from "node:test";
import assert from "node:assert/strict";
import { maintenanceWorker } from "./bridge/maintenance-worker.mjs";

test("maintenance bursts coalesce without overlap and a failure remains retryable", async () => {
  let count=0, active=0, peak=0, release, started;
  const blocked=new Promise(resolve=>{release=resolve;});
  const reached=new Promise(resolve=>{started=resolve;});
  const errors=[];
  const worker=maintenanceWorker(async()=>{
    peak=Math.max(peak,++active);count++;
    try { if(count===1){started();await blocked;throw new Error("fixture transient");} }
    finally {active--;}
  },{delayMs:1,onError:error=>errors.push(error.message)});
  worker.schedule();
  const guard=setTimeout(()=>{},2000);
  try {
    await reached;
    for(let i=0;i<100;i++)worker.schedule();
    assert.equal(count,1);
    release();
    for(let i=0;i<100&&count<2;i++)await new Promise(resolve=>setTimeout(resolve,5));
    assert.equal(count,2);assert.equal(peak,1);assert.deepEqual(errors,["fixture transient"]);
  } finally {release();clearTimeout(guard);}
});
