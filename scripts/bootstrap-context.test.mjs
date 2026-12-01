import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {mkdtemp,mkdir,readFile,writeFile,rm,access} from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {bootstrapContext} from './bridge/bootstrap-context.mjs';
import {startFixtureBridge} from './test-support/fixture-bridge.mjs';
import {runtimeHealth} from './bridge/runtime-info.mjs';

test('bootstrap distinguishes a late native pointer from a denied read', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'daybridge-context-retry-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const pointer = join(root, 'pointer.json');
  const selected = join(root, 'selected');
  const fallback = join(root, 'fallback');
  const env = {DAYBRIDGE_LOCATION_PATH: pointer, DAYBRIDGE_DATA_DIR: fallback};
  const boot = (options = {}) => bootstrapContext({appData: root, env: {...env, ...options}});

  assert.equal(boot().dataDir, fallback);
  const native = {DAYBRIDGE_EXPECTED_DATA_DIR: selected};
  assert.throws(() => boot(native), {code: 'native_data_context_mismatch'});
  const bytes = JSON.stringify({dataDirectory: selected});
  await writeFile(pointer, bytes);

  const readFileSync = fs.readFileSync;
  const read = t.mock.method(fs, 'readFileSync', (path, ...args) => {
    if (path === pointer) throw Object.assign(new Error('fixture read denied'), {code: 'EACCES'});
    return readFileSync(path, ...args);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => boot(native), error =>
      error.code === 'storage_read_failed' && error.cause?.code === 'EACCES');
  } finally {
    read.mock.restore();
    syncBuiltinESMExports();
  }

  assert.equal(boot(native).dataDir, selected);
  assert.equal(await readFile(pointer, 'utf8'), bytes);
  await assert.rejects(access(fallback), {code: 'ENOENT'});
});

test('a Windows process locks the native pointer without triggering a fallback', {
  skip: process.platform !== 'win32',
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'daybridge-context-windows-lock-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const pointer = join(root, 'pointer.json');
  const selected = join(root, 'selected');
  const fallback = join(root, 'fallback');
  const bytes = JSON.stringify({dataDirectory: selected});
  await writeFile(pointer, bytes);
  const worker = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $file = [IO.File]::Open($env:DAYBRIDGE_TEST_LOCK_PATH, 'Open', 'Read', 'None')
    try { [Console]::WriteLine('locked'); $null = [Console]::ReadLine() }
    finally { $file.Dispose() }
  `], {
    windowsHide: true,
    env: {...process.env, DAYBRIDGE_TEST_LOCK_PATH: pointer},
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  worker.stderr.on('data', chunk => { stderr += chunk.toString(); });
  const closed = new Promise(resolve => worker.once('close', resolve));
  const output = createInterface({input: worker.stdout});
  const boot = () => bootstrapContext({appData: root, env: {
    DAYBRIDGE_LOCATION_PATH: pointer, DAYBRIDGE_DATA_DIR: fallback, DAYBRIDGE_EXPECTED_DATA_DIR: selected,
  }});
  try {
    const first = await Promise.race([
      once(output, 'line', {signal: AbortSignal.timeout(5000)}).then(([line]) => line),
      closed.then(code => { throw new Error(`Fixture lock process exited (${code}): ${stderr}`); }),
    ]);
    assert.equal(first, 'locked');
    assert.throws(boot, {code: 'storage_read_failed'});
    await assert.rejects(access(fallback), {code: 'ENOENT'});
  } finally {
    worker.stdin.end();
    output.close();
    assert.equal(await closed, 0, stderr);
  }
  assert.equal(boot().dataDir, selected);
  assert.equal(await readFile(pointer, 'utf8'), bytes);
});

test('local health stays ready while the handoff root is starting and observes it later', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'daybridge-profile-late-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const profilePath = join(root, 'profile.json');
  const maruRoot = join(root, 'late-handoff');
  const dataDir = join(root, 'data');
  const args = {
    dataDir, defaultDataDir: dataDir, sourceRoot: root, profilePath,
    locationPath: join(root, 'missing-pointer.json'),
  };
  await writeFile(profilePath, JSON.stringify({maru_root: maruRoot}));

  const pending = await runtimeHealth(args);
  assert.equal(pending.status, 'ok');
  assert.deepEqual(pending.profile, {state: 'unavailable', code: 'profile_root_unavailable'});
  assert.equal(pending.handoffSinkDir, null);
  assert.equal(pending.handoffState.state, 'profile_unconfirmed');
  const quick = await runtimeHealth({...args, quick: true});
  assert.equal(quick.status, 'ok');
  assert.equal(quick.dataDir, dataDir);
  assert.equal(quick.configurationMismatch.detected, false);

  await mkdir(join(maruRoot, '00_Index'), {recursive: true});
  await mkdir(join(maruRoot, '04_Operations_And_Automation'));
  await writeFile(join(maruRoot, 'AGENTS.md'), 'fixture');
  const recovered = await runtimeHealth(args);
  assert.equal(recovered.profile.state, 'confirmed');
  assert.equal(recovered.handoffState.state, 'ready');
  assert.equal(recovered.dataDir, dataDir);
});

test('explicit native paths win and a disagreement never creates another data folder',async()=>{
 const root=await mkdtemp(join(tmpdir(),'daybridge-context-'));
 try{
  const pointer=join(root,'pointer.json'),data=join(root,'data'),profile=join(root,'profile.json');
  await writeFile(pointer,JSON.stringify({dataDirectory:data}));
  const env={DAYBRIDGE_LOCATION_PATH:pointer,MARU_ENV_PROFILE:profile,DAYBRIDGE_EXPECTED_DATA_DIR:data,DAYBRIDGE_DATA_DIR:join(root,'ignored')};
  assert.equal(bootstrapContext({appData:root,env}).dataDir,data);
  assert.throws(()=>bootstrapContext({appData:root,env:{...env,DAYBRIDGE_EXPECTED_DATA_DIR:join(root,'wrong')}}),/disagree/);
  await writeFile(pointer,'{bad');const original=await readFile(pointer,'utf8');
  assert.throws(()=>bootstrapContext({appData:root,env}));assert.equal(await readFile(pointer,'utf8'),original);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('pointer drift is diagnosed and blocks store access without overwriting either store',async()=>{
 const f=await startFixtureBridge();
 try{
  const folder=join(f.appDataDir,'Daybridge');await mkdir(folder,{recursive:true});
  const pointer=join(folder,'storage-location.json');
  await writeFile(pointer,JSON.stringify({dataDirectory:join(f.appDataDir,'other')}));
  const result=await f.request('GET','/api/schedule?date=2099-01-05');
  assert.equal(result.status,409);assert.equal(result.body.code,'pointer_runtime_mismatch');
  const health=await f.request('GET','/api/health');
  assert.ok(health.body.configurationMismatch.codes.includes('pointer_runtime_mismatch'));
  assert.equal(health.body.locationPath,pointer);
 }finally{await f.close();}
});

test('bundled source and checkout are distinct identities; liveness avoids cloud profile access',async()=>{
 const root=await mkdtemp(join(tmpdir(),'daybridge-context-health-'));
 try{
  const maru=join(root,'maru'),data=join(root,'data');
  await mkdir(data,{recursive:true});
  for(const marker of ['00_Index','04_Operations_And_Automation'])await mkdir(join(maru,marker),{recursive:true});
  await writeFile(join(maru,'AGENTS.md'),'fixture');
  const profile=join(root,'profile.json');await writeFile(profile,JSON.stringify({maru_root:maru,daybridge_root:join(root,'checkout')}));
  const pointer=join(root,'pointer.json');await writeFile(pointer,JSON.stringify({dataDirectory:data}));
  const args={identity:{},dataDir:data,sourceRoot:join(root,'installed'),locationPath:pointer,profilePath:profile,runtimeKind:'bundled'};
  const health=await runtimeHealth(args);
  assert.equal(health.profile.state,'confirmed');assert.equal(health.configurationMismatch.detected,false);
  const quick=await runtimeHealth({...args,quick:true,profilePath:join(root,'unavailable-profile')});
  assert.equal(quick.dataDir,data);assert.equal(quick.configurationMismatch.detected,false);
  assert.equal((await runtimeHealth({...args,runtimeKind:'development'})).configurationMismatch.detected,true);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('bootstrap disagreement exits before binding and reports a bounded diagnostic code',async()=>{
 const root=await mkdtemp(join(tmpdir(),'daybridge-context-failure-'));
 try{
  const pointer=join(root,'pointer.json'),data=join(root,'selected');
  await writeFile(pointer,JSON.stringify({dataDirectory:data}));
  const child=spawnSync(process.execPath,[fileURLToPath(new URL('./local-bridge.mjs',import.meta.url))],{
   env:{...process.env,LOCALAPPDATA:root,DAYBRIDGE_LOCATION_PATH:pointer,DAYBRIDGE_EXPECTED_DATA_DIR:join(root,'other')},
   encoding:'utf8',timeout:5000,windowsHide:true});
  assert.equal(child.status,1);assert.match(child.stderr,/DAYBRIDGE_BOOTSTRAP_ERROR:native_data_context_mismatch/);
  await assert.rejects(access(data));assert.deepEqual(JSON.parse(await readFile(pointer,'utf8')),{dataDirectory:data});
 }finally{await rm(root,{recursive:true,force:true});}
});
