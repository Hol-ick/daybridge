import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,access} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {bootstrapContext} from './bridge/bootstrap-context.mjs';
import {startFixtureBridge} from './test-support/fixture-bridge.mjs';
import {runtimeHealth} from './bridge/runtime-info.mjs';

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
