import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startFixtureBridge } from './test-support/fixture-bridge.mjs';

test('liveness stays responsive when background work occupies the filesystem worker pool', async () => {
  const url = new URL('./bridge/runtime-info.mjs', import.meta.url).href;
  const code = `
    import { pbkdf2 } from 'node:crypto';
    import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    import { runtimeHealth } from ${JSON.stringify(url)};
    const root=mkdtempSync(join(tmpdir(),'daybridge-health-worker-'));
    const pointer=join(root,'pointer.json');
    writeFileSync(pointer,JSON.stringify({dataDirectory:root}));
    let busy=true;
    const worker=new Promise((resolve,reject)=>pbkdf2('fixture','fixture',5000000,32,'sha256',e=>{busy=false;e?reject(e):resolve()}));
    try {
      const start=performance.now();
      const result=await runtimeHealth({identity:{service:'daybridge'},dataDir:root,locationPath:pointer,quick:true});
      console.log(JSON.stringify({elapsed:performance.now()-start,busy,codes:result.configurationMismatch.codes}));
    } finally { await worker;rmSync(root,{recursive:true}); }
  `;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module','-e',code], { env:{...process.env,UV_THREADPOOL_SIZE:'1'},timeout:15000 });
  const result=JSON.parse(stdout);
  assert.equal(result.busy,true,'health must not queue behind background fs workers');
  assert.ok(result.elapsed<400,`health took ${result.elapsed}ms`);
  assert.deepEqual(result.codes,[]);
});

test('a local status change commits even when external handoff configuration is damaged', async () => {
  const date='2099-01-02';
  const f=await startFixtureBridge({initialFiles:{
    [`boards/${date}.json`]:JSON.stringify({schemaVersion:2,activityDate:date,quests:[],sourceWarnings:[]}),
    'schedule-settings.json':JSON.stringify({timeConfigured:false}),
  }});
  try {
    const created=await f.request('POST','/api/quests/manual',{activityDate:date,title:'fixture local status'});
    assert.equal(created.status,201);
    const block=created.body.schedule.blocks.find(b=>b.questId===created.body.quest.id);
    const config=join(f.dataDir,'config.json');
    await writeFile(config,'{damaged external configuration');
    const changed=await f.request('POST','/api/schedule/block-report',{activityDate:date,blockId:block.id,status:'in_progress'});
    assert.equal(changed.status,200);
    assert.equal(changed.body.saveState,'local_saved');
    assert.equal(changed.body.schedule.blocks.find(b=>b.id===block.id).status,'in_progress');
    const saved=JSON.parse(await readFile(join(f.dataDir,'boards',date+'.json'),'utf8'));
    assert.equal(saved.quests.find(q=>q.id===created.body.quest.id).state,'in_progress');
    assert.equal(await readFile(config,'utf8'),'{damaged external configuration');
    const health=(await f.request('GET','/api/health')).body;
    assert.ok(health.configurationMismatch.codes.includes('config_invalid'));
  } finally { await f.close(); }
});
