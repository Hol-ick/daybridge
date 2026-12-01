import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { loadSchedule, reportScheduleBlock, saveSchedule } from "./schedule-store.mjs";
import { compile } from "./compile-quests.mjs";
import { startFixtureBridge } from "./test-support/fixture-bridge.mjs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { withDateTransaction, withStoreLease } from "./storage/date-transaction.mjs";
import { readJsonStrict } from "./storage/json-store.mjs";
import { setTimeout as delay } from "node:timers/promises";

const DATE = "2099-01-02";
const contentionTimeoutMs = 45_000;

async function completedTogether(work) {
  const results = await Promise.allSettled(work);
  return results.map(result => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
}
async function worker(mode, root, extra = "", expectedCode = 0, env = {}, timeoutMs = 15000) {
  const child = spawn(process.execPath, [fileURLToPath(new URL("./test-support/storage-worker.mjs", import.meta.url)), mode, root, DATE, extra], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  await new Promise((resolve, reject) => {
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error(`Fixture worker timeout: ${output}`));
      else if (code === expectedCode) resolve();
      else reject(new Error(`Worker exited ${code}: ${output}`));
    });
  });
  return output;
}
async function fixture(fn) {
  const root = await mkdtemp(join(tmpdir(), "daybridge-storage-fixture-"));
  try { return await fn(root); } finally { await rm(root, { recursive: true, force: true, maxRetries: 5 }); }
}

test("twenty simultaneous card reports all survive the read-modify-write boundary", async () => fixture(async (root) => {
  const blocks = Array.from({ length: 20 }, (_, i) => ({ id: `card-${i}`, questId: `q-${i}`, type: "focus", title: `Fixture ${i}`, status: "planned" }));
  await saveSchedule(root, DATE, { date: DATE, mode: "todo", blocks });
  const reports = await Promise.allSettled(blocks.map((block) => reportScheduleBlock(root, DATE, { blockId: block.id, status: "completed" })));
  assert.equal(reports.filter((r) => r.status === "fulfilled").length, 20);
  assert.equal((await loadSchedule(root, DATE)).blocks.filter((block) => block.status === "completed").length, 20);
}));

test("corrupt schedule JSON is an error and its original bytes remain intact", async () => fixture(async (root) => {
  await mkdir(join(root, "schedules"));
  const path = join(root, "schedules", `${DATE}.json`);
  await writeFile(path, '{"blocks":');
  await assert.rejects(loadSchedule(root, DATE), { code: "corrupt_json" });
  await assert.rejects(reportScheduleBlock(root, DATE, { blockId: "card-0", status: "completed" }), { code: "corrupt_json" });
  assert.equal(await readFile(path, "utf8"), '{"blocks":');
}));

test("compiler refuses a corrupt existing board rather than replacing state", async () => fixture(async (root) => {
  const output = join(root, "board.json");
  const plan = join(root, "plan.json");
  await writeFile(output, '{"quests":');
  await writeFile(plan, JSON.stringify({ artifact_type: "daybridge_quest_plan", quests: [] }));
  await assert.rejects(() => compile({ maruRoot: root, questPlan: plan, output, targetDate: DATE, sourceDate: DATE }), { code: "corrupt_json" });
  assert.equal(await readFile(output, "utf8"), '{"quests":');
}));

test("HTTP mutation exposes corrupt storage and preserves the damaged board", async () => {
  const f = await startFixtureBridge({ initialFiles: { [`boards/${DATE}.json`]: '{"quests":' } });
  try {
    const response = await f.request("POST", "/api/quests/manual", { activityDate: DATE, title: "Fixture task" });
    assert.equal(response.status, 500);
    assert.equal(response.body.code, "corrupt_json");
    assert.equal(await readFile(join(f.dataDir, "boards", `${DATE}.json`), "utf8"), '{"quests":');
  } finally { await f.close(); }
});

test("separate processes preserve all reports and shared board increments", async () => fixture(async (root) => {
  const ids = Array.from({ length: 20 }, (_, i) => `card-${i}`);
  await saveSchedule(root, DATE, { date: DATE, mode: "todo", blocks: ids.map((id) => ({ id, title: id, type: "focus", status: "planned" })) });
  await completedTogether([ids.slice(0, 10), ids.slice(10)].map(group =>
    worker("reports", root, JSON.stringify(group), 0, {}, contentionTimeoutMs)));
  assert.equal((await loadSchedule(root, DATE)).blocks.filter((block) => block.status === "completed").length, 20);
  await completedTogether(Array.from({ length: 2 }, () => worker("increment", root, "10", 0, {}, contentionTimeoutMs)));
  assert.equal((await readJsonStrict(join(root, "boards", `${DATE}.json`))).counter, 20);
}));

test("rapid cross-process lock handovers preserve every acquisition", async () => fixture(async (root) => {
  const results = await Promise.allSettled(Array.from({ length: 3 }, () => worker("lock-race", root, "150", 0, {}, 100_000)));
  for (const result of results) assert.equal(result.status, "fulfilled", result.reason?.message);
  assert.deepEqual(results.map(result => JSON.parse(result.value).acquired), [150, 150, 150]);
}));

test("a process killed after its first write is recovered by a new process before reading", async () => fixture(async (root) => {
  await saveSchedule(root, DATE, { date: DATE, mode: "todo", blocks: [], marker: "original" });
  await worker("crash", root, "", 23);
  const journalPath = join(root, ".transactions", `${DATE}.journal.json`);
  const prepared = await readJsonStrict(journalPath);
  assert.equal(prepared.state, "prepared");
  assert.equal((await readJsonStrict(join(root, "schedules", `${DATE}.json`))).marker, "original");
  const recovered = JSON.parse(await worker("read", root));
  assert.equal(recovered.marker, "recovered");
  const settled = await readJsonStrict(journalPath);
  assert.equal(settled.state, "settled");
  assert.equal(settled.transactionId, prepared.transactionId);
  assert.equal((await readJsonStrict(join(root, "boards", `${DATE}.json`))).marker, "recovered");
  assert.equal((await loadSchedule(root, DATE)).marker, "recovered");
}));

test("a middle write failure keeps its journal and no reader exposes the partial state", async () => fixture(async (root) => {
  const blocked = join(root, "state", "second.json");
  await assert.rejects(withDateTransaction({ dataDir: root, date: DATE, onCommitStep: async ({ index }) => {
    if (index === 0) await mkdir(blocked);
  } }, async () => ({ writes: [
    { path: "state/first.json", value: { marker: "final" } },
    { path: "state/second.json", value: { marker: "final" } },
  ] })), { code: "storage_write_failed" });
  const journal = await readJsonStrict(join(root, ".transactions", `${DATE}.journal.json`));
  assert.equal(journal.state, "prepared");
  await assert.rejects(loadSchedule(root, DATE), { code: "storage_read_failed" });
  await rm(blocked, { recursive: true });
  await worker("read", root);
  assert.deepEqual(await readJsonStrict(join(root, "state", "first.json")), { marker: "final" });
  assert.deepEqual(await readJsonStrict(join(root, "state", "second.json")), { marker: "final" });
  assert.equal((await readJsonStrict(join(root, ".transactions", `${DATE}.journal.json`))).state, "settled");
}));

test("live and unknown lock owners are preserved and produce a bounded conflict", async () => fixture(async (root) => {
  await mkdir(join(root, ".transactions"));
  const path = join(root, ".transactions", "store.lock");
  for (const contents of [JSON.stringify({ pid: process.pid, token: "fixture-live-owner" }), "unknown lock owner"]) {
    await writeFile(path, contents);
    const started = Date.now();
    await assert.rejects(loadSchedule(root, DATE), { code: "storage_conflict", status: 409 });
    assert(Date.now() - started < 4000);
    assert.equal(await readFile(path, "utf8"), contents);
  }
}));

test("damaged and escaping journals are preserved without recovery writes", async () => fixture(async (root) => {
  await mkdir(join(root, ".transactions"));
  const path = join(root, ".transactions", `${DATE}.journal.json`);
  for (const contents of ['{"writes":', JSON.stringify({ schemaVersion: 1, transactionId: "fixture", date: DATE, state: "prepared", writes: [{ path: "../escape.json", value: {} }] })]) {
    await writeFile(path, contents);
    await assert.rejects(loadSchedule(root, DATE), { code: "storage_recovery_failed" });
    assert.equal(await readFile(path, "utf8"), contents);
  }
}));

test("HTTP concurrent reports commit both board and schedule before success", async (t) => {
  const quests = Array.from({ length: 20 }, (_, i) => ({ id: `q-${i}`, title: `Fixture ${i}`, state: "ready", status: "ready", estimateMinutes: 50, remainingMinutes: 50, steps: [{ id: `s-${i}`, label: "Fixture action", completed: false }], progress: { completed: 0, total: 1 } }));
  const schedule = { date: DATE, generatedAt: `${DATE}T09:00:00+09:00`, mode: "todo", timeConfigured: false, blocks: quests.map((quest, i) => ({ id: `card-${i}`, questId: quest.id, type: "focus", title: quest.title, status: "planned" })) };
  const f = await startFixtureBridge({ initialFiles: {
    [`boards/${DATE}.json`]: JSON.stringify({ schemaVersion: 2, activityDate: DATE, quests, sourceWarnings: [] }),
    [`schedules/${DATE}.json`]: JSON.stringify(schedule),
  } });
  try {
    // Twenty durable commits are a burst-load test, with their own deadline.
    // Interactive client timeout/replay is covered by mutation-retry tests.
    const started = performance.now();
    const responses = await Promise.all(quests.map((_, i) => f.request("POST", "/api/schedule/block-report", { activityDate: DATE, blockId: `card-${i}`, status: "completed" }, {timeoutMs: 15000})));
    t.diagnostic(`20 concurrent durable reports completed in ${Math.round(performance.now() - started)}ms`);
    assert(responses.every((response) => response.status === 200), JSON.stringify(responses.map(({ status, body }) => ({ status, body }))));
    const board = await readJsonStrict(join(f.dataDir, "boards", `${DATE}.json`));
    const saved = await readJsonStrict(join(f.dataDir, "schedules", `${DATE}.json`));
    assert.equal(board.quests.filter((quest) => quest.state === "completed").length, 20);
    assert.equal(saved.blocks.filter((block) => block.status === "completed").length, 20);
    assert.deepEqual(await readJsonStrict(join(f.dataDir, "boards", "latest.json")), board);
  } finally { await f.close(); }
});

test("compiler and bridge share the lock and preserve user reports and manual tasks", async () => {
  const plan = { artifact_type: "daybridge_quest_plan", source: { quality: "aligned" }, quests: [{ id: "q-source", title: "Check fixture", actor: "user", kind: "review", execution: "independent", steps: [{ id: "s-open", label: "Open fixture" }] }] };
  const f = await startFixtureBridge({ initialFiles: { "plan.json": JSON.stringify(plan) } });
  try {
    await worker("compile", f.dataDir, "1");
    const manual = await f.request("POST", "/api/quests/manual", { activityDate: DATE, title: "Preserved manual fixture" });
    assert.equal(manual.status, 201);
    const report = async (index) => {
      const deadline = Date.now() + contentionTimeoutMs;
      const payload = { activityDate: DATE, questId: "q-source", status: "completed", steps: [{ id: "s-open", completed: true }] };
      while (true) {
        const response = await f.request("POST", "/api/report", payload, {
          requestId: `compiler-contention-report-${index}`,
          timeoutMs: Math.max(1, deadline - Date.now()),
        });
        if (response.status !== 409 || response.body.code !== "storage_conflict"
          || !response.body.error?.startsWith("Storage is busy") || Date.now() >= deadline) return response;
        await delay(20);
      }
    };
    const [responses] = await completedTogether([
      completedTogether(Array.from({ length: 10 }, (_, index) => report(index))),
      worker("compile", f.dataDir, "10", 0, {}, contentionTimeoutMs),
    ]);
    assert(responses.every((response) => response.status === 200),
      JSON.stringify(responses.filter(response => response.status !== 200)));
    const board = await readJsonStrict(join(f.dataDir, "boards", `${DATE}.json`));
    assert.equal(board.quests.find((quest) => quest.id === "q-source").reports.length, 10);
    assert.equal(board.quests.find((quest) => quest.id === "q-source").state, "completed");
    assert(board.quests.some((quest) => quest.id === manual.body.quest.id));
    assert.deepEqual(await readJsonStrict(join(f.dataDir, "boards", "latest.json")), board);
  } finally { await f.close(); }
});

test("valid JSON with damaged schedule or board shape is preserved", async () => fixture(async (root) => {
  await mkdir(join(root, "schedules"));
  const schedulePath = join(root, "schedules", `${DATE}.json`);
  const contents = JSON.stringify({ date: DATE, blocks: "damaged" });
  await writeFile(schedulePath, contents);
  await assert.rejects(loadSchedule(root, DATE), { code: "invalid_record" });
  assert.equal(await readFile(schedulePath, "utf8"), contents);
  const boardPath = join(root, "board.json");
  const planPath = join(root, "plan.json");
  await writeFile(boardPath, '{"quests":"damaged"}');
  await writeFile(planPath, '{"artifact_type":"daybridge_quest_plan","quests":[]}');
  await assert.rejects(compile({ maruRoot: root, questPlan: planPath, output: boardPath, sourceDate: DATE, targetDate: DATE }), { code: "invalid_record" });
  assert.equal(await readFile(boardPath, "utf8"), '{"quests":"damaged"}');
}));

test("a junction cannot send transaction writes outside the selected data root", async () => fixture(async (root) => {
  const dataDir = join(root, "data");
  const outside = join(root, "protected");
  await mkdir(dataDir);
  await mkdir(outside);
  const sentinel = join(outside, "sentinel.json");
  await writeFile(sentinel, '{"preserved":true}');
  await symlink(outside, join(dataDir, "linked"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(withDateTransaction({ dataDir, date: DATE }, async () => ({ writes: [
    { path: "linked/sentinel.json", value: { changed: true } },
  ] })), { code: "invalid_journal" });
  assert.equal(await readFile(sentinel, "utf8"), '{"preserved":true}');
}));

test("compiler default output respects the persisted pointer before the environment fallback", async () => {
  const f = await startFixtureBridge({ initialFiles: { "plan.json": '{"artifact_type":"daybridge_quest_plan","quests":[]}' } });
  try {
    await mkdir(join(f.appDataDir, "Daybridge"));
    await writeFile(join(f.appDataDir, "Daybridge", "storage-location.json"), JSON.stringify({ dataDirectory: f.dataDir }));
    const wrong = join(f.dataDir, "wrong-fallback");
    await worker("compile-default", f.dataDir, "1", 0, { LOCALAPPDATA: f.appDataDir, DAYBRIDGE_DATA_DIR: wrong });
    const board = await readJsonStrict(join(f.dataDir, "boards", `${DATE}.json`));
    assert.equal(board.activityDate, DATE);
    assert.deepEqual(await readJsonStrict(join(f.dataDir, "boards", "latest.json")), board);
    assert.equal(await readJsonStrict(join(wrong, "boards", `${DATE}.json`)), null);
  } finally { await f.close(); }
});

test("warm journal metadata detects external corruption and prepared crash recovery", async () => fixture(async root => {
  await saveSchedule(root, DATE, { date: DATE, mode: "todo", blocks: [], marker: "original" });
  await loadSchedule(root, DATE);
  const path=join(root,".transactions",`${DATE}.journal.json`);
  const valid=await readFile(path,"utf8");
  await writeFile(path,"{damaged");
  await assert.rejects(loadSchedule(root,DATE),{code:"storage_recovery_failed"});
  assert.equal(await readFile(path,"utf8"),"{damaged");
  await writeFile(path,valid);
  await loadSchedule(root, DATE);
  await worker("crash",root,"",23);
  assert.equal((await loadSchedule(root,DATE)).marker,"recovered");
  assert.equal((await readJsonStrict(path)).state,"settled");
}));

test("a dead projection lease is recovered without holding the local store gate", async () => fixture(async root => {
  await worker("projection-lease-crash",root,"",23);
  assert.equal(await loadSchedule(root,DATE),null);
  assert.equal(await withStoreLease({dataDir:root,date:DATE,kind:"activity-projection"},async()=>"recovered"),"recovered");
  assert.equal(await readJsonStrict(join(root,".transactions",`activity-projection-${DATE}.lock`)),null);
}));

test("older settled recovery journals leave the active scan with their exact bytes preserved", async () => fixture(async root => {
  const old='2099-01-01';
  await saveSchedule(root,old,{date:old,mode:'todo',blocks:[],marker:'old schedule preserved'});
  const directory=join(root,'.transactions');
  const before=await readFile(join(directory,old+'.journal.json'),'utf8');
  await loadSchedule(root,DATE);
  await assert.rejects(readFile(join(directory,old+'.journal.json')),{code:'ENOENT'});
  const archived=await readdir(join(directory,'settled'));
  assert.equal(archived.length,1);
  assert.equal(await readFile(join(directory,'settled',archived[0]),'utf8'),before);
  assert.equal((await loadSchedule(root,old)).marker,'old schedule preserved');
  await saveSchedule(root,old,{date:old,mode:'todo',blocks:[],marker:'edited old schedule'});
  assert.equal((await loadSchedule(root,old)).marker,'edited old schedule');
}));

test("an older prepared journal is recovered before archival, while corrupt journals remain active", async () => fixture(async root => {
  const old='2099-01-01';const directory=join(root,'.transactions');await mkdir(directory);
  const path=join(directory,old+'.journal.json');
  await writeFile(path,JSON.stringify({schemaVersion:1,date:old,transactionId:'fixture-past-crash',state:'prepared',writes:[{path:'state/past.json',value:{recovered:true}}]}));
  await loadSchedule(root,DATE);
  assert.deepEqual(await readJsonStrict(join(root,'state/past.json')),{recovered:true});
  assert.equal((await readdir(join(directory,'settled'))).length,1);
  await writeFile(path,'{damaged past journal');
  await assert.rejects(loadSchedule(root,DATE),{code:'storage_recovery_failed'});
  assert.equal(await readFile(path,'utf8'),'{damaged past journal');
}));

test("past-journal archival refuses an archive junction outside the store", async () => fixture(async root => {
  const old='2099-01-01';await saveSchedule(root,old,{date:old,mode:'todo',blocks:[]});
  const path=join(root,'.transactions',old+'.journal.json');const original=await readFile(path,'utf8');
  const outside=await mkdtemp(join(tmpdir(),'daybridge-archive-boundary-'));
  try {
    await symlink(outside,join(root,'.transactions','settled'),process.platform==='win32'?'junction':'dir');
    await assert.rejects(loadSchedule(root,DATE),{code:'invalid_journal'});
    assert.equal(await readFile(path,'utf8'),original);
    assert.deepEqual(await readdir(outside),[]);
  } finally {await rm(join(root,'.transactions','settled'),{recursive:true,force:true});await rm(outside,{recursive:true,force:true});}
}));
