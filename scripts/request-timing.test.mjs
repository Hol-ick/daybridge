import test from 'node:test';
import assert from 'node:assert/strict';
import { requestTiming } from './bridge/request-timing.mjs';

test('slow schedule reads distinguish queue wait from operation time without user content', () => {
  let ms = 100;
  const events = [];
  const timer = requestTiming({ method: 'GET', path: '/api/schedule', clock: () => ms, log: (...args) => events.push(args) });
  ms = 4300; timer.entered(); ms = 5400; timer.finish({ status: 200, disconnected: true });
  assert.deepEqual(events, [['http_read_slow', { method:'GET', route:'/api/schedule', queueMs:4200,
    operationMs:1100, totalMs:5300, status:200, disconnected:true }]]);
});

test('fast reads and unrecognized routes never add diagnostic events', () => {
  let ms = 0;
  const events = [];
  for (const [method,path,elapsed] of [['GET','/api/health',100],['POST','/api/schedule/rebuild',9000],['GET','/private-note',9000]]) {
    ms=0; const timer=requestTiming({ method,path,clock:()=>ms,log:(...args)=>events.push(args) });
    timer.entered(); ms=elapsed; timer.finish({ status:200 });
  }
  assert.equal(events.length,0);
});

test('an operation rejected while waiting still reports its wait and unknown status', () => {
  let ms=0; const events=[];
  const timer=requestTiming({ method:'GET',path:'/api/schedule',clock:()=>ms,log:(...args)=>events.push(args) });
  ms=2400; timer.finish();
  assert.equal(events[0][1].queueMs,2400);
  assert.equal(events[0][1].operationMs,0);
  assert.equal(events[0][1].status,null);
});

test('manual adds always record queue, handler and durable commit timing without contents', () => {
  let ms=0; const events=[];
  const timer=requestTiming({method:'POST',path:'/api/quests/manual',clock:()=>ms,log:(...args)=>events.push(args)});
  ms=20;timer.entered();ms=80;timer.handled();ms=140;timer.committed();ms=145;timer.finish({status:201});
  assert.deepEqual(events,[['http_mutation_timing',{method:'POST',route:'/api/quests/manual',queueMs:20,operationMs:125,totalMs:145,status:201,disconnected:false,handlerMs:60,commitMs:60,responseMs:5}]]);
});

test('schedule status changes record the same durable commit breakdown', () => {
  let ms=0;const events=[];
  const timer=requestTiming({method:'POST',path:'/api/schedule/block-report',clock:()=>ms,log:(...args)=>events.push(args)});
  ms=10;timer.entered();ms=30;timer.handled();ms=80;timer.committed();ms=82;timer.finish({status:200});
  assert.equal(events.length,1);
  assert.equal(events[0][0],'http_mutation_timing');
  assert.deepEqual(events[0][1],{method:'POST',route:'/api/schedule/block-report',queueMs:10,operationMs:72,totalMs:82,status:200,disconnected:false,handlerMs:20,commitMs:50,responseMs:2});
});
