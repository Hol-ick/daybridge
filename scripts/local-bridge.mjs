import { fileURLToPath } from "node:url";
import { createRuntimeIdentity, readRuntimeConfiguration, runtimeHealth } from "./bridge/runtime-info.mjs";
import { requestTiming } from "./bridge/request-timing.mjs";
import { interactivePriority } from "./bridge/interactive-priority.mjs";
import { maintenanceWorker } from "./bridge/maintenance-worker.mjs";
import { pendingReads } from "./bridge/pending-reads.mjs";
import { bootstrapContext } from "./bridge/bootstrap-context.mjs";
import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { buildDailySchedule, resolveNowFocus } from "../src/schedule/scheduler.js";
import { toScheduleTitle } from "../src/schedule/model.js";
import { parseScheduleInboxMarkdown } from "../src/schedule/inbox.js";
import { buildRoutineCandidates } from "../src/schedule/routine-planner.js";
import { carryoverTaskCandidates } from "../src/schedule/carryover.js";
import {
  DEFAULT_SCHEDULE_SETTINGS,
  loadSchedule,
  loadScheduleSettings,
  loadDailyDefaults,
  discardScheduleBlock,
  moveScheduleBlock,
  reportScheduleBlock,
  saveSchedule,
  saveScheduleSettings,
  saveDailyDefaults,
} from "./schedule-store.mjs";
import { calendarEventsToBusyBlocks, inspectGoogleCalendarConnection, readGoogleCalendarBusyBlocks } from "./calendar/google-calendar-reader.mjs";
import { createGoogleCalendarAdapter } from "./calendar/googleapis-adapter.mjs";
import { beginGoogleCalendarAuthorization, finishGoogleCalendarAuthorization, unprotectTokenWithDpapi } from "./calendar/google-oauth.mjs";
import { readActivityLog, recordActivity, projectActivityLog, repairActivityProjections } from "./activity-log.mjs";
import { readJsonStrict, readJsonStrictSync, atomicWriteJson as atomicWrite, StoreError } from "./storage/json-store.mjs";
import { runStoreOperation } from "./storage/date-transaction.mjs";
import { allowedOrigin, RequestError, validateRequest } from "./bridge/request-policy.mjs";
import { enqueueHandoff, flushHandoffOutbox } from "./bridge/handoff-outbox.mjs";
import { findCarryoverSource } from "./storage/carryover-source.mjs";

const SOURCE_ROOT = resolve(fileURLToPath(new URL("../", import.meta.url)));
const packageInfo = await readJsonStrict(new URL("../package.json", import.meta.url));
const entryHash = createHash("sha256").update(await readFile(fileURLToPath(import.meta.url))).digest("hex").slice(0, 12);
const RUNTIME_IDENTITY = createRuntimeIdentity(`${packageInfo.version}+${entryHash}`);
let lastDelivery = null;
const scheduleReads = pendingReads();
const PORT = Number(process.env.DAYBRIDGE_BRIDGE_PORT || 39393);
const APP_DATA = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
const DEFAULT_DATA_DIR = resolve(join(APP_DATA, "Daybridge"));
const BOOT_CONTEXT = (() => {
  try { return bootstrapContext({appData:APP_DATA}); }
  catch (error) {
    const code = /^[a-z_]{1,80}$/i.test(error?.code || '') ? error.code : 'bootstrap_context_invalid';
    process.stderr.write(`DAYBRIDGE_BOOTSTRAP_ERROR:${code}\n`);
    throw error;
  }
})();
const LOCATION_PATH = BOOT_CONTEXT.locationPath;
const PROFILE_PATH = BOOT_CONTEXT.profilePath;
let DATA_LOCATION_SOURCE = BOOT_CONTEXT.source;
let DATA_DIR = BOOT_CONTEXT.dataDir;
const PACKAGE_VALIDATION = process.env.DAYBRIDGE_PACKAGE_VALIDATION === "1";
if (PACKAGE_VALIDATION && (PORT !== 0 || !process.env.DAYBRIDGE_DATA_DIR || DATA_DIR !== resolve(process.env.DAYBRIDGE_DATA_DIR))) {
  throw new Error("Package validation requires isolated environment data and an automatic port.");
}
async function readJson(path) {
  const value = await readJsonStrict(path);
  if (value && dirname(path) === join(DATA_DIR, "boards") && !Array.isArray(value.quests)) {
    throw new StoreError("invalid_record", "Stored board quests are invalid; preserve the original file.");
  }
  return value;
}
const VALID_STATUSES = new Set(["ready", "in_progress", "deferred", "completed", "blocked", "not_started", "paused", "needs_confirmation"]);
const emailPattern = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const phonePattern = /(?<!\d)01[016789][ -]?\d{3,4}[ -]?\d{4}(?!\d)/g;
const secretPattern = /(\b(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|passwd|client[_ -]?secret|cookie|session[_ -]?token|private[_ -]?key)\b\s*[:=]\s*)(['"]?)[^\s'"]{8,}/gi;
const localPathPattern = /\b[A-Z]:\\[^\s|]+/gi;
const calendarAuthorizationStates = new Map();
const CODEX_CALENDAR_CACHE_TTL_MS = 2 * 60 * 60 * 1000;

function now() { return new Date().toISOString(); }
function safeDate(value) { return /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value : null; }
function sanitizeText(value, limit = 600) {
  const text = String(value || "").replace(emailPattern, "[email removed]").replace(phonePattern, "[phone removed]").replace(secretPattern, "$1[sensitive value removed]").replace(localPathPattern, "[local path]").replace(/\s+/g, " ").trim();
  return text.length > limit ? text.slice(0, limit - 1).trimEnd() + "…" : text;
}
function boardPath(activityDate) { return join(DATA_DIR, "boards", activityDate + ".json"); }
function inboxPath(activityDate) { return join(DATA_DIR, "inbox", `schedule-${activityDate}.md`); }
function codexCalendarCachePath(activityDate) { return join(DATA_DIR, "calendar-codex-busy", activityDate + ".json"); }
let RUNTIME_LOG_PATH = join(DATA_DIR, "logs", "bridge-events.ndjson");
let TEXT_LOG_DIRECTORY = join(DATA_DIR, "logs");
let runtimeLogQueue = Promise.resolve();
const HUMAN_EVENT_LABELS = {
  "bridge_started": "브리지 시작",
  "bridge_uncaught_exception": "브리지 예외",
  "bridge_unhandled_rejection": "브리지 처리되지 않은 거부",
  "storage_location_changed": "저장 폴더 변경",
  "schedule_rebuilt": "일정 재생성",
  "daily_defaults_saved": "기본 일정 저장",
  "http_error": "HTTP 오류",
  "manual_task_added": "수동 일정 추가",
  "manual_task_add_error": "수동 일정 추가 실패",
  "schedule_block_reported": "일정 상태 변경",
  "schedule_block_report_error": "일정 상태 변경 실패",
  "schedule_block_moved": "일정 순서 변경",
  "schedule_block_move_error": "일정 순서 변경 실패",
  "schedule_block_discarded": "일정 삭제",
  "schedule_block_discard_error": "일정 삭제 실패",
  "daily_defaults_save_error": "기본 일정 저장 실패",
  "board_refresh_start": "목록 새로고침 시작",
  "board_refresh_success": "목록 새로고침 완료",
  "board_refresh_http_error": "목록 새로고침 HTTP 오류",
  "board_refresh_error": "목록 새로고침 실패",
  "webview_boot": "화면 초기화",
  "schedule_load_start": "일정 불러오기 시작",
  "schedule_load_success": "일정 불러오기 완료",
  "schedule_load_error": "일정 불러오기 실패",
  "schedule_cleared_for_missing_date": "날짜 일정 비우기",
  "calendar_status": "캘린더 상태 확인",
  "calendar_status_error": "캘린더 상태 확인 실패",
  "daily_defaults_load_error": "기본 일정 불러오기 실패",
  "schedule_settings_load_error": "일정 설정 불러오기 실패",
  "storage_location_load_error": "저장 폴더 불러오기 실패",
  "overlay_visibility_check_error": "위젯 표시 확인 실패",
  "schedule_block_report_stale_date": "지난 날짜 일정 상태 변경 차단",
  "settings_modal_open_error": "설정 창 열기 실패",
  "settings_modal_close_error": "설정 창 닫기 실패",
  "overlay_manual_refresh": "수동 새로고침",
  "overlay_manual_refresh_error": "수동 새로고침 실패",
  "window_error": "화면 오류",
  "unhandled_rejection": "처리되지 않은 오류",
};
const HUMAN_DETAIL_LABELS = {
  date: "날짜", reason: "사유", mode: "모드", blocks: "카드 수", focusBlocks: "집중 카드 수", carryoverCount: "이월 수",
  accepted: "처리 수", excluded: "제외 수", status: "상태", state: "상태", title: "제목", message: "메시지", error: "오류",
  blockId: "일정 ID", targetBlockId: "대상 일정 ID", position: "위치", durationMinutes: "예상 시간(분)", surface: "화면",
  connection: "연결", dataDirectory: "데이터 폴더", logDirectory: "로그 폴더", scheduleDirectory: "일정 폴더",
  event: "이벤트", sourceKind: "출처", rebuild: "재생성", timeConfigured: "시간 설정", nowFocus: "현재 일정",
  activityDate: "활동 날짜", questCount: "일정 수", announce: "알림", quiet: "조용히 처리", refreshed: "새로고침 여부",
  clientOccurredAt: "발생 시각", state: "상태", autoStartedBlockId: "자동 시작 일정 ID", displayedDate: "표시 날짜", requestedDate: "요청 날짜",
};
const HUMAN_OMIT_DETAILS = new Set(["event", "clientOccurredAt", "blockId", "targetBlockId", "autoStartedBlockId"]);
function humanEventLabel(event) {
  const normalized = event.replace(/^client:/, "");
  return HUMAN_EVENT_LABELS[normalized] || normalized.replace(/_/g, " ");
}
function humanDetailLabel(key, value) {
  if (key === "accepted" && typeof value === "boolean") return "처리 여부";
  if (key === "exists") return "존재 여부";
  if (key === "inboxExists") return "입력 파일 존재 여부";
  if (key === "valid") return "유효 여부";
  if (key === "inboxChanged") return "입력 변경 여부";
  if (key === "settingsChanged") return "설정 변경 여부";
  return HUMAN_DETAIL_LABELS[key] || key;
}
function logDetails(details) {
  if (!details || typeof details !== "object" || Array.isArray(details)) return {};
  const result = {};
  for (const [key, value] of Object.entries(details).slice(0, 40)) {
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,80}$/.test(key)) continue;
    if (typeof value === "string") result[key] = ["dataDirectory", "logDirectory", "scheduleDirectory"].includes(key) ? value.slice(0, 1_000) : sanitizeText(value, 500);
    else if (typeof value === "number" || typeof value === "boolean" || value === null) result[key] = value;
    else result[key] = sanitizeText(JSON.stringify(value), 1_000);
  }
  return result;
}
function logRuntimeEvent(event, details = {}) {
  const record = {
    schemaVersion: 1,
    source: "bridge",
    event: sanitizeText(event, 80).replace(/[^a-zA-Z0-9_.:-]/g, "_") || "unknown",
    occurredAt: now(),
    occurredAtKST: koreaNow(),
    details: logDetails(details),
  };
  runtimeLogQueue = runtimeLogQueue
    .then(async () => {
      await mkdir(dirname(RUNTIME_LOG_PATH), { recursive: true });
      await appendFile(RUNTIME_LOG_PATH, JSON.stringify(record) + "\n", "utf8");
      const detailText = Object.entries(record.details).filter(([key]) => !HUMAN_OMIT_DETAILS.has(key)).map(([key, value]) => `${humanDetailLabel(key, value)}=${typeof value === "string" ? value.replace(/[\r\n]+/g, " ") : JSON.stringify(value)}`).join(" | ");
      const month = record.occurredAtKST.slice(0, 7).replace(/[^0-9-]/g, "");
      const textLogPath = join(TEXT_LOG_DIRECTORY, `daybridge-${month}.txt`);
      const level = /error|fail|exception|rejection|timeout/i.test(record.event) ? "오류" : /warn|retry|recovery/i.test(record.event) ? "경고" : "정보";
      const occurredAt = record.occurredAtKST.slice(0, 19).replace("T", " ");
      await appendFile(textLogPath, `${occurredAt} | ${level} | ${humanEventLabel(record.event)}${detailText ? ` | ${detailText}` : ""}\n`, "utf8");
    })
    .catch(() => {});
}
function emptyBoard(activityDate, source = "session_inbox") {
  return {
    schemaVersion: 2,
    activityDate,
    sourceCoverage: "connected",
    source: { kind: source },
    sourceWarnings: [],
    quests: [],
    missions: [],
  };
}
function inboxTaskToQuest(task) {
  const id = typeof task?.id === "string" ? task.id : "";
  if (!id) return null;
  const firstStep = task.firstStep || task.currentAction || task.title;
  return {
    id,
    missionId: `mission-${id}`,
    title: task.title,
    scheduleTitle: task.scheduleTitle || task.title,
    displayTitle: task.displayTitle || task.title,
    project: "현재 세션 일정",
    priority: task.priority || "should",
    kind: "execute",
    execution: task.execution || "independent",
    dependsOn: Array.isArray(task.dependsOn) ? task.dependsOn : [],
    state: task.state || "ready",
    status: task.status || task.state || "ready",
    firstStep,
    currentAction: firstStep,
    doneWhen: task.doneWhen || null,
    focusUnits: task.focusUnits,
    remainingUnits: task.remainingUnits,
    estimateMinutes: task.estimateMinutes,
    remainingMinutes: task.remainingMinutes,
    sourceKind: "session",
    sourceLabel: "현재 Codex 세션",
    sourcePath: Array.isArray(task.sourceRefs) && task.sourceRefs[0] ? task.sourceRefs[0] : "daybridge://session-inbox",
    sourceRefs: Array.isArray(task.sourceRefs) ? task.sourceRefs : [],
    carryoverCount: 0,
    reports: [],
    steps: [{ id: `${id}-step-1`, label: firstStep, completed: false, order: 1, dependsOn: [] }],
    progress: { completed: 0, total: 1 },
  };
}
async function readScheduleInbox(activityDate) {
  const path = inboxPath(activityDate);
  try {
    const markdown = await readFile(path, "utf8");
    const parsed = parseScheduleInboxMarkdown(markdown, { date: activityDate });
    const fingerprint = createHash("sha256").update(markdown, "utf8").digest("hex");
    return { ...parsed, fingerprint, exists: true };
  } catch (error) {
    if (error?.code === "ENOENT") return { valid: true, date: activityDate, timezone: "Asia/Seoul", updatedAt: null, tasks: [], excluded: [], warnings: [], errors: [], fingerprint: null, exists: false };
    return { valid: false, date: activityDate, timezone: null, updatedAt: null, tasks: [], excluded: [], warnings: [], errors: ["inbox 파일을 읽지 못했습니다."], fingerprint: null, exists: true };
  }
}
function mergeInboxIntoBoard(board, inbox) {
  if (!inbox?.valid || !inbox.exists) return board;
  const quests = new Map((Array.isArray(board?.quests) ? board.quests : []).map((quest) => [quest.id, quest]));
  const runtimeFields = ["state", "status", "reports", "steps", "progress", "currentAction", "carryoverCount", "remainingUnits", "remainingMinutes", "updatedAt"];
  for (const task of inbox.tasks) {
    const quest = inboxTaskToQuest(task);
    if (!quest) continue;
    const existing = quests.get(quest.id);
    // The Markdown inbox is an input stream, not the mutable state store.
    // Keep Daybridge acknowledgements when the same task is read again.
    quests.set(quest.id, existing ? {
      ...quest,
      ...Object.fromEntries(runtimeFields.filter((field) => Object.hasOwn(existing, field)).map((field) => [field, existing[field]])),
    } : quest);
  }
  return { ...(board || emptyBoard(inbox.date)), quests: [...quests.values()] };
}
let storageMutationChain = Promise.resolve();
function withStorageMutationLock(work) {
  const run = storageMutationChain.then(work, work);
  storageMutationChain = run.then(() => {}, () => {});
  return run;
}
async function setDataDirectory(nextPath) {
  return withStorageMutationLock(async () => {
    const value = typeof nextPath === "string" ? nextPath.trim() : "";
    if (!value) throw new TypeError("dataDirectory is required.");
    const next = resolve(value);
    await mkdir(next, { recursive: true });
    await mkdir(join(next, "logs"), { recursive: true });
    await atomicWrite(LOCATION_PATH, { schemaVersion: 1, dataDirectory: next, updatedAt: now() });
    DATA_DIR = next;
    DATA_LOCATION_SOURCE = "pointer";
    RUNTIME_LOG_PATH = join(DATA_DIR, "logs", "bridge-events.ndjson");
    TEXT_LOG_DIRECTORY = join(DATA_DIR, "logs");
    return DATA_DIR;
  });
}
async function loadConfig() {
  return (await readRuntimeConfiguration({ dataDir: DATA_DIR, profilePath: PROFILE_PATH })).config;
}
async function handleStorageLocationUpdate(body) {
  const dataDirectory = await setDataDirectory(body?.dataDirectory);
  logRuntimeEvent("storage_location_changed", { dataDirectory, message: "Daybridge 로컬 데이터 폴더를 변경했습니다." });
  return { status: 200, body: { dataDirectory, logDirectory: join(dataDirectory, "logs"), scheduleDirectory: join(dataDirectory, "schedules") } };
}
function normalizeSteps(value, existing) {
  if (!Array.isArray(value)) return existing;
  const known = new Map(existing.map((step) => [step.id, step]));
  return value.filter((step) => step && typeof step.id === "string" && known.has(step.id)).map((step) => ({ id: step.id, label: sanitizeText(known.get(step.id).label, 180), completed: Boolean(step.completed), order: known.get(step.id).order, dependsOn: known.get(step.id).dependsOn || known.get(step.id).depends_on || [] }));
}
function responseBody(board, connection, eventRecorded = false) { return { board, connection, eventRecorded }; }
async function readRequestBody(request) {
  const chunks = []; let total = 0;
  for await (const chunk of request) { total += chunk.length; if (total <= 128 * 1024) chunks.push(chunk); }
  if (total > 128 * 1024) throw new RequestError(413, "body_too_large", "Request body is too large.");
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new RequestError(400, "invalid_json", "Request body must be valid JSON."); }
}
function send(response, status, payload, origin) {
  response.writeHead(status, { ...(allowedOrigin(origin) ? { "Access-Control-Allow-Origin": origin } : {}), "Vary": "Origin", "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, X-Request-Id", "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(payload));
}
function sendHtml(response, status, markup) {
  response.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  response.end(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Daybridge Calendar</title><style>body{margin:0;display:grid;min-height:100vh;place-items:center;background:#15161a;color:#f5f5f6;font:15px/1.6 system-ui,sans-serif}.card{width:min(360px,calc(100% - 40px));padding:28px;border:1px solid #30323a;border-radius:14px;background:#1e2026;box-shadow:0 18px 60px #0005}strong{display:block;font-size:20px;margin-bottom:8px}p{margin:0;color:#b7bac4}</style><main class="card">${markup}</main></html>`);
}
async function writeEvent(event, rootDir = DATA_DIR) {
  await atomicWrite(join(rootDir, "events", event.activityDate, event.id + ".json"), event);
  await enqueueHandoff({ dataDir: rootDir, event });
  return false; // Delivery is acknowledged only after local commit.
}
function activitySubject({ type = "task", id, questId, title }) {
  return { type, id: sanitizeText(id, 120), questId: sanitizeText(questId, 120), title: sanitizeText(title, 180) };
}
async function handleReport(body) {
  return withStorageMutationLock(async () => {
    const rootDir = DATA_DIR;
    const activityDate = safeDate(body.activityDate); const questId = typeof body.questId === "string" ? body.questId : ""; const status = typeof body.status === "string" ? body.status : "";
    if (!activityDate || !questId || !VALID_STATUSES.has(status)) return { status: 400, body: { error: "activityDate, questId, and status are required." } };
    const path = join(rootDir, "boards", `${activityDate}.json`); const inbox = await readScheduleInbox(activityDate); const board = mergeInboxIntoBoard(await readJson(path), inbox);
    if (!board || !Array.isArray(board.quests)) return { status: 404, body: { error: "No quest board exists for this date." } };
    const quest = board.quests.find((item) => item && item.id === questId);
    if (!quest) return { status: 404, body: { error: "Quest was not found." } };
    quest.status = status; quest.state = status === "not_started" ? "ready" : status === "paused" ? "deferred" : status; quest.steps = normalizeSteps(body.steps, Array.isArray(quest.steps) ? quest.steps : []); quest.progress = { completed: quest.steps.filter((step) => step.completed).length, total: quest.steps.length }; quest.currentAction = sanitizeText(body.nextAction, 240); quest.updatedAt = now();
    const report = { id: randomUUID(), occurredAt: quest.updatedAt, status, note: sanitizeText(body.note), nextAction: sanitizeText(body.nextAction, 240), source: "daybridge" };
    quest.reports = [...(Array.isArray(quest.reports) ? quest.reports : []), report].slice(-20); board.generatedAt = now(); board.sourceCoverage = Array.isArray(board.sourceWarnings) && board.sourceWarnings.length ? "attention" : "connected";
    await atomicWrite(path, board); await atomicWrite(join(rootDir, "boards", "latest.json"), board);
    const event = { schemaVersion: 1, id: report.id, eventType: "quest_status_report", activityDate, occurredAt: report.occurredAt, source: "daybridge", sensitivity: "sanitized", quest: { id: quest.id, missionId: quest.missionId || null, title: sanitizeText(quest.title, 180), project: sanitizeText(quest.project, 100), status: quest.status, state: quest.state, progress: quest.progress, carryoverCount: quest.carryoverCount || 0, firstStep: sanitizeText(quest.firstStep, 240), doneWhen: sanitizeText(quest.doneWhen, 240), sourceLabel: sanitizeText(quest.sourceLabel, 100), sourcePath: sanitizeText(quest.sourcePath, 220) }, report };
    const mirrored = await writeEvent(event, rootDir);
    await recordActivity(rootDir, { activityDate, occurredAt: report.occurredAt, action: "status_changed", subject: activitySubject({ id: quest.id, questId: quest.id, title: quest.title }), details: { status: quest.status } });
    return { status: 200, body: responseBody(board, mirrored ? "connected" : "local", mirrored) };
  });
}
const MANUAL_DURATIONS = new Set([50, 100, 150]);
function manualDuration(value) {
  const duration = Number(value);
  return Number.isInteger(duration) && MANUAL_DURATIONS.has(duration) ? duration : null;
}
async function handleManualQuest(body) {
  const activityDate = safeDate(body.activityDate || body.date);
  const title = sanitizeText(body.title, 180);
  const durationMinutes = manualDuration(body.durationMinutes) || 50;
  if (!activityDate || !title) {
    return { status: 400, body: { error: "activityDate and title are required." } };
  }
  const path = boardPath(activityDate);
  const inbox = await readScheduleInbox(activityDate);
  const board = mergeInboxIntoBoard(await readJson(path), inbox) || emptyBoard(activityDate, "manual");
  const occurredAt = now();
  const questId = `manual-${randomUUID()}`;
  const stepId = `${questId}-step-1`;
  const quest = {
    id: questId,
    missionId: `mission-${questId}`,
    title,
    scheduleTitle: title,
    displayTitle: title,
    project: "수동 작업",
    priority: "must",
    kind: "execute",
    execution: "independent",
    dependsOn: [],
    state: "ready",
    status: "ready",
    summary: `${durationMinutes}분 작업을 50분 집중 단위로 나눠 배치합니다.`,
    firstStep: title,
    currentAction: title,
    doneWhen: `${title}을 완료하고 결과를 기록합니다.`,
    estimateMinutes: durationMinutes,
    remainingMinutes: durationMinutes,
    sourceKind: "session",
    sourceLabel: "수동 추가",
    sourcePath: "manual://widget",
    carryoverCount: 0,
    reports: [],
    steps: [{ id: stepId, label: title, completed: false, order: 1, dependsOn: [] }],
    progress: { completed: 0, total: 1 },
    createdAt: occurredAt,
    updatedAt: occurredAt,
  };
  board.quests = [...board.quests, quest];
  board.generatedAt = occurredAt;
  board.sourceCoverage = Array.isArray(board.sourceWarnings) && board.sourceWarnings.length ? "attention" : "connected";
  await atomicWrite(path, board);
  await atomicWrite(join(DATA_DIR, "boards", "latest.json"), board);
  const event = {
    schemaVersion: 1,
    id: randomUUID(),
    eventType: "manual_quest_created",
    activityDate,
    occurredAt,
    source: "daybridge",
    sensitivity: "sanitized",
    quest: { id: quest.id, title: quest.title, project: quest.project, status: quest.status, estimateMinutes: quest.estimateMinutes, sourceLabel: quest.sourceLabel, sourcePath: quest.sourcePath },
  };
  const mirrored = await writeEvent(event);
  await recordActivity(DATA_DIR, { activityDate, occurredAt, action: "task_added", subject: activitySubject({ id: quest.id, questId: quest.id, title: quest.title }), details: { durationMinutes } });
  const schedule = await rebuildSchedule(activityDate);
  if (!schedule) return { status: 500, body: { error: "The task was saved but its schedule could not be rebuilt." } };
  return { status: 201, body: { ...responseBody(board, mirrored ? "connected" : "local", mirrored), quest, schedule, nowFocus: nowFocus(schedule) } };
}
async function handleBoard(url, config) {
  const requestedDate = safeDate(url.searchParams.get("date")) || new Date().toISOString().slice(0, 10);
  const inbox = await readScheduleInbox(requestedDate);
  const board = mergeInboxIntoBoard(await readJson(boardPath(requestedDate)), inbox);
  if (!board) return { status: 404, body: { error: "No quest board exists for this date." } };
  const connected = typeof config.handoffSinkDir === "string" && config.handoffSinkDir.trim().length > 0;
  return { status: 200, body: responseBody(board, connected ? "connected" : "local") };
}

async function handleRuntimeEvent(body) {
  const event = typeof body?.event === "string" ? body.event : "";
  if (!event) return { status: 400, body: { error: "event is required." } };
  logRuntimeEvent(`client:${event}`, {
    ...(body?.details && typeof body.details === "object" && !Array.isArray(body.details) ? body.details : {}),
    event,
    clientOccurredAt: body?.occurredAt,
    surface: body?.surface,
  });
  return { status: 202, body: { accepted: true } };
}
function toTaskCandidate(quest) {
  if (!quest || typeof quest !== "object" || typeof quest.id !== "string") return null;
  const state = typeof quest.state === "string" ? quest.state : typeof quest.status === "string" ? quest.status : "ready";
  const sourceTitle = sanitizeText(quest.scheduleTitle || quest.displayTitle || quest.title, 180);
  const focusUnits = Number(quest.focusUnits ?? quest.focus_units);
  const legacyEstimate = Number(quest.estimateMinutes);
  const estimateMinutes = Number.isInteger(focusUnits) && focusUnits > 0 ? focusUnits * 50 : (Number.isFinite(legacyEstimate) && legacyEstimate > 0 ? legacyEstimate : 25);
  const remainingUnits = Number(quest.remainingUnits ?? quest.remaining_units);
  const legacyRemaining = Number(quest.remainingMinutes);
  const remainingMinutes = Number.isInteger(remainingUnits) && remainingUnits > 0
    ? Math.min(remainingUnits * 50, estimateMinutes)
    : Math.max(5, Math.min(180, Number.isFinite(legacyRemaining) && legacyRemaining > 0 ? legacyRemaining : estimateMinutes));
  return {
    id: quest.id,
    questId: quest.id,
    missionId: typeof quest.missionId === "string" ? quest.missionId : null,
    scheduleTitle: toScheduleTitle(sourceTitle),
    title: sanitizeText(quest.title, 180),
    project: sanitizeText(quest.project, 100),
    priority: ["must", "should", "could"].includes(quest.priority) ? quest.priority : "should",
    state,
    status: state,
    execution: quest.execution === "sequential" ? "sequential" : "independent",
    dependsOn: Array.isArray(quest.dependsOn) ? quest.dependsOn.filter((id) => typeof id === "string") : [],
    focusUnits: Number.isInteger(focusUnits) && focusUnits > 0 ? focusUnits : Math.max(1, Math.ceil(estimateMinutes / 50)),
    remainingUnits: Number.isInteger(remainingUnits) && remainingUnits > 0 ? Math.max(1, Math.ceil(remainingMinutes / 50)) : Math.max(1, Math.ceil(remainingMinutes / 50)),
    estimateMinutes: Math.max(5, Math.min(180, estimateMinutes)),
    durationMinutes: Math.max(5, Math.min(180, estimateMinutes)),
    remainingMinutes,
    currentAction: sanitizeText(quest.currentAction || quest.firstStep || quest.title, 240),
    steps: Array.isArray(quest.steps) ? quest.steps.map((step) => ({ id: sanitizeText(step?.id, 120), label: sanitizeText(step?.label, 180), completed: Boolean(step?.completed), dependsOn: Array.isArray(step?.dependsOn) ? step.dependsOn.filter((id) => typeof id === "string") : [] })).filter((step) => step.id && step.label) : [],
    sourceKind: quest.sourceKind === "routine" ? "routine" : quest.sourceKind === "session" ? "session" : "briefing",
    sourceRefs: Array.isArray(quest.sourceRefs) ? quest.sourceRefs.map((ref) => sanitizeText(ref, 240)).filter(Boolean) : [],
  };
}
function scheduleDate(value) { return safeDate(value?.date || value?.activityDate) || new Date().toISOString().slice(0, 10); }
function koreaNow(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const field = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return `${field.year}-${field.month}-${field.day}T${field.hour}:${field.minute}:${field.second}+09:00`;
}
function nowFocus(schedule) { return resolveNowFocus(schedule, koreaNow()); }
const TERMINAL_BLOCK_STATUSES = new Set(["completed", "deferred", "skipped"]);

function preserveTodoOrder(existingSchedule, generatedSchedule, questIds) {
  if (!existingSchedule || !Array.isArray(existingSchedule.blocks) || !generatedSchedule || !Array.isArray(generatedSchedule.blocks)) return generatedSchedule;
  const generatedByQuest = new Map(generatedSchedule.blocks.filter((block) => block?.type === "focus" && questIds.has(block?.questId)).map((block) => [block.questId, block]));
  const used = new Set();
  const orderedExisting = [...existingSchedule.blocks]
    .filter((block) => block?.type === "focus" && questIds.has(block?.questId))
    .sort((left, right) => (left.order ?? 0) - (right.order ?? 0));
  const blocks = [];
  for (const existing of orderedExisting) {
    const generated = generatedByQuest.get(existing.questId);
    if (generated) {
      blocks.push({
        ...generated,
        status: existing.status,
        reports: Array.isArray(existing.reports) ? existing.reports : generated.reports,
        userPositioned: Boolean(existing.userPositioned),
        locked: Boolean(existing.locked),
        updatedAt: existing.updatedAt || generated.updatedAt,
      });
      used.add(generated.id);
    } else if (TERMINAL_BLOCK_STATUSES.has(existing.status)) {
      blocks.push(existing);
    }
  }
  for (const block of generatedSchedule.blocks) if (!used.has(block.id) && !blocks.some((item) => item.id === block.id)) blocks.push(block);
  if (!blocks.length) return generatedSchedule;
  const normalizedBlocks = blocks.map((block, index) => ({ ...block, order: index }));
  return { ...generatedSchedule, blocks: normalizedBlocks };
}

function retainedScheduleBlocks(schedule, at) {
  if (!schedule || !Array.isArray(schedule.blocks)) return [];
  const nowAt = Date.parse(at);
  return schedule.blocks
    // Untimed todo cards have no startAt/endAt. They are valid in todo mode,
    // but must never be carried into a timed rebuild as locked blocks.
    .filter((block) => typeof block?.startAt === "string" && typeof block?.endAt === "string")
    .filter((block) => !block?.hidden && (TERMINAL_BLOCK_STATUSES.has(block?.status) || block?.locked || Date.parse(block.endAt) <= nowAt))
    .map((block) => block?.type === "focus" ? { ...block, title: toScheduleTitle(block.title || block.displayTitle || block.scheduleTitle) } : block);
}
function applyDiscardedUnits(tasks, schedule) {
  const discardedUnits = new Map();
  for (const item of schedule?.discardedBlocks || []) {
    if (!item?.questId) continue;
    const minutes = Number.isFinite(item.workMinutes) && item.workMinutes > 0 ? item.workMinutes : (Number.isInteger(item.units) ? item.units : 1) * 50;
    discardedUnits.set(item.questId, (discardedUnits.get(item.questId) || 0) + minutes);
  }
  return tasks.map((task) => {
    const units = discardedUnits.get(task.id) || 0;
    return units ? { ...task, remainingMinutes: Math.max(0, task.remainingMinutes - units) } : task;
  }).filter((task) => task.remainingMinutes > 0);
}
async function syncQuestFromScheduleBlockReport(activityDate, schedule, reportResult) {
  const questId = typeof reportResult?.block?.taskId === "string" ? reportResult.block.taskId : "";
  if (!questId || !schedule || !Array.isArray(schedule.blocks)) return null;
  const path = boardPath(activityDate);
  let board = await readJson(path);
  // Existing local tasks need no external inbox discovery to record a click.
  // Missing tasks still import their source before applying the report.
  if (!board?.quests?.some((item) => item?.id === questId)) {
    board = mergeInboxIntoBoard(board, await readScheduleInbox(activityDate));
  }
  const quest = board?.quests?.find((item) => item?.id === questId);
  if (!quest) return null;
  const focusBlocks = schedule.blocks.filter((block) => block?.type === "focus" && (block.questId === questId || block.taskId === questId));
  const openBlocks = focusBlocks.filter((block) => !TERMINAL_BLOCK_STATUSES.has(block?.status));
  const completedBlocks = focusBlocks.filter((block) => block?.status === "completed");
  const unscheduledMinutes = (schedule.unscheduled || [])
    .filter((item) => item?.questId === questId)
    .reduce((total, item) => total + (Number.isFinite(Number(item.remainingMinutes)) ? Number(item.remainingMinutes) : 0), 0);
  const hasRemainingWork = openBlocks.length > 0 || unscheduledMinutes > 0;
  const status = reportResult.status;
  const nextState = status === "completed" && focusBlocks.length > 0 && !hasRemainingWork && focusBlocks.every((block) => ["completed", "skipped"].includes(block?.status))
    ? "completed"
    : status === "deferred" ? "deferred"
      : status === "in_progress" || completedBlocks.length > 0 ? "in_progress"
        : status === "planned" ? "ready" : (quest.state || quest.status || "ready");
  const occurredAt = reportResult.occurredAt || now();
  const remainingMinutes = nextState === "completed"
    ? 0
    : Math.max(5, openBlocks.length * 50 + unscheduledMinutes || Number(quest.remainingMinutes) || Number(quest.estimateMinutes) || 50);
  quest.state = nextState;
  quest.status = nextState;
  quest.remainingMinutes = remainingMinutes;
  quest.remainingUnits = nextState === "completed" ? 0 : Math.max(1, Math.ceil(remainingMinutes / 50));
  quest.updatedAt = occurredAt;
  quest.reports = [...(Array.isArray(quest.reports) ? quest.reports : []), {
    id: reportResult.id,
    occurredAt,
    status,
    note: reportResult.note || "",
    source: reportResult.source || "daybridge",
  }].slice(-20);
  board.generatedAt = occurredAt;
  board.sourceCoverage = Array.isArray(board.sourceWarnings) && board.sourceWarnings.length ? "attention" : "connected";
  await atomicWrite(path, board);
  await atomicWrite(join(DATA_DIR, "boards", "latest.json"), board);
  return board;
}
async function rebuildSchedule(activityDate, { requireValidInbox = false } = {}) {
  const inbox = await readScheduleInbox(activityDate);
  if (requireValidInbox && !inbox.valid) throw new RequestError(400, "invalid_inbox", "일정 입력 파일을 확인한 뒤 설정을 다시 저장해 주세요.");
  let board = await readJson(boardPath(activityDate));
  const dailyDefaults = await loadDailyDefaults(DATA_DIR);
  if (!board || !Array.isArray(board.quests)) {
    // Daily defaults are a standalone source of work. Keep an empty board so
    // a user can run Daybridge as a lightweight daily list without a briefing.
    board = emptyBoard(activityDate);
  }
  const settings = await loadScheduleSettings(DATA_DIR);
  const existingSchedule = await loadSchedule(DATA_DIR, activityDate);
  const carryoverSource = await findCarryoverSource({ dataDir: DATA_DIR, beforeDate: activityDate });
  const carryoverCandidates = carryoverTaskCandidates(carryoverSource?.schedule);
  const generatedAt = koreaNow();
  const briefingTasks = board.quests.map(toTaskCandidate).filter(Boolean);
  // A malformed handoff must never erase a previously usable timetable.
  if (!inbox.valid && existingSchedule) return existingSchedule;
  const inboxTasks = inbox.valid ? inbox.tasks.map(toTaskCandidate).filter(Boolean) : [];
  const routineTasks = buildRoutineCandidates({ date: activityDate, board, routines: dailyDefaults.routines });
  const taskMap = new Map();
  for (const task of [...briefingTasks, ...inboxTasks, ...routineTasks]) taskMap.set(task.id, task);
  let carryoverCount = 0;
  const carriedIds = new Set();
  for (const task of carryoverCandidates) {
    if (task.sourceKind === "routine" || taskMap.has(task.id)) continue;
    taskMap.set(task.id, task);
    carryoverCount += 1;
    carriedIds.add(task.id);
  }
  const tasks = applyDiscardedUnits([...taskMap.values()], existingSchedule);
  const completedQuestIds = board.quests.filter((quest) => (quest?.state || quest?.status) === "completed").map((quest) => quest.id).filter((id) => typeof id === "string");
  const existingByQuest = new Map();
  for (const block of existingSchedule?.blocks || []) {
    if (block.type !== "focus" || !block.questId) continue;
    const blocks = existingByQuest.get(block.questId) || [];
    blocks.push(block);
    existingByQuest.set(block.questId, blocks);
  }
  for (const [id, blocks] of existingByQuest) {
    if (blocks.every(block => TERMINAL_BLOCK_STATUSES.has(block.status)) && !(existingSchedule.unscheduled || []).some(item => item.questId === id && item.remainingMinutes > 0)) completedQuestIds.push(id);
  }
  const activeTaskIds = new Set(tasks.map(task => task.id));
  carryoverCount = [...carriedIds].filter(id => activeTaskIds.has(id) && !completedQuestIds.includes(id)).length;
  const calendarResult = await readCalendarBusyBlocks(activityDate);
  const coverage = calendarResult.calendar.state === "connected" ? "connected" : "attention";
  const generated = buildDailySchedule({ date: activityDate, settings, taskCandidates: tasks, busyBlocks: calendarResult.busyBlocks, lockedBlocks: retainedScheduleBlocks(existingSchedule, generatedAt), completedQuestIds, startAt: generatedAt, generatedAt });
  const boardQuestIds = new Set([...board.quests.map((quest) => quest?.id), ...tasks.map(task => task.id), ...existingByQuest.keys()].filter((id) => typeof id === "string"));
  const scheduleWithTerminals = settings.timeConfigured ? generated : preserveTodoOrder(existingSchedule, generated, boardQuestIds);
  return saveSchedule(DATA_DIR, activityDate, {
    ...scheduleWithTerminals,
    date: activityDate,
    timezone: "Asia/Seoul",
    calendar: { coverage },
    busyBlocks: [],
    discardedBlocks: existingSchedule?.discardedBlocks || [],
    inbox: {
      exists: inbox.exists,
      valid: inbox.valid,
      fingerprint: inbox.fingerprint,
      accepted: inbox.tasks.length,
      excluded: inbox.excluded.length,
      errors: inbox.errors.slice(0, 10),
    },
    carryover: {
      sourceDate: carryoverSource?.sourceDate || null,
      count: carryoverCount,
    },
  });
}
async function handleSchedule(url) {
  const activityDate = safeDate(url.searchParams.get("date")) || new Date().toISOString().slice(0, 10);
  const existing = await loadSchedule(DATA_DIR, activityDate);
  const inbox = await readScheduleInbox(activityDate);
  const inboxChanged = existing && inbox.valid && existing.inbox?.fingerprint !== inbox.fingerprint;
  const settings = await loadScheduleSettings(DATA_DIR);
  const existingMode = existing?.mode === "todo" || existing?.timeConfigured === false ? "todo" : "timed";
  const requestedMode = settings.timeConfigured ? "timed" : "todo";
  const settingsChanged = Boolean(existing && existingMode !== requestedMode);
  const schedule = (!existing || inboxChanged || settingsChanged) ? await rebuildSchedule(activityDate) : existing;
  if (inboxChanged || settingsChanged || !existing) {
    logRuntimeEvent("schedule_rebuilt", { date: activityDate, reason: !existing ? "initial_load" : inboxChanged ? "inbox_changed" : "settings_changed", mode: schedule?.mode || "timed", blocks: Array.isArray(schedule?.blocks) ? schedule.blocks.length : 0, focusBlocks: Array.isArray(schedule?.blocks) ? schedule.blocks.filter((block) => block?.type === "focus").length : 0, carryoverCount: Number(schedule?.carryover?.count) || 0 });
  }
  if (!schedule) return { status: 404, body: { error: "No quest board exists for this date." } };
  return { status: 200, body: { schedule, nowFocus: nowFocus(schedule) } };
}
async function handleScheduleInbox(url) {
  const activityDate = safeDate(url.searchParams.get("date")) || new Date().toISOString().slice(0, 10);
  const inbox = await readScheduleInbox(activityDate);
  return { status: 200, body: {
    date: activityDate,
    exists: inbox.exists,
    valid: inbox.valid,
    fingerprint: inbox.fingerprint,
    updatedAt: inbox.updatedAt,
    tasks: inbox.tasks,
    excluded: inbox.excluded,
    warnings: inbox.warnings,
    errors: inbox.errors,
  } };
}
async function handleScheduleRebuild(body) {
  const activityDate = safeDate(body?.activityDate || body?.date) || koreaNow().slice(0, 10);
  const schedule = await rebuildSchedule(activityDate);
  if (!schedule) return { status: 404, body: { error: "No quest board exists for this date." } };
  await recordActivity(DATA_DIR, { activityDate, action: "schedule_rebuilt", subject: activitySubject({ type: "schedule", id: activityDate, title: "오늘 일정" }), details: { mode: schedule.mode, timeConfigured: schedule.timeConfigured !== false, carryoverCount: Number(schedule.carryover?.count) || 0, reason: Number(schedule.carryover?.count) ? "previous_day_unfinished" : "manual_rebuild" } });
  return { status: 200, body: { schedule, nowFocus: nowFocus(schedule) } };
}
async function handleScheduleSettingsUpdate(body) {
  let current;
  try { current = await loadScheduleSettings(DATA_DIR); }
  catch (error) {
    if (error.code !== "invalid_settings" || !["dayStart", "dayEnd", "timeConfigured", "bufferMinutes"].every(key => Object.hasOwn(body, key))) throw error;
    current = DEFAULT_SCHEDULE_SETTINGS;
  }
  const candidate = { ...current, ...body };
  // A break-list patch replaces meal-derived constraints unless meals are explicit.
  if (Object.hasOwn(body, "breaks") && !Object.hasOwn(body, "meals")) delete candidate.meals;
  let settings;
  try { settings = await saveScheduleSettings(DATA_DIR, candidate); }
  catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new RequestError(400, "invalid_settings", error.message);
  }
  const activityDate = safeDate(body?.activityDate || body?.date) || koreaNow().slice(0, 10);
  const schedule = await rebuildSchedule(activityDate, { requireValidInbox: true });
  await recordActivity(DATA_DIR, {
    activityDate,
    action: "schedule_settings_changed",
    subject: activitySubject({ type: "schedule", id: "settings", title: "시간표 설정" }),
    details: { timeConfigured: settings.timeConfigured, dayStart: settings.dayStart, dayEnd: settings.dayEnd, bufferMinutes: settings.bufferMinutes },
  });
  return { status: 200, body: { settings, schedule, nowFocus: schedule ? nowFocus(schedule) : null } };
}
async function handleDailyDefaultsUpdate(body) {
  const dailyDefaults = await saveDailyDefaults(DATA_DIR, body?.dailyDefaults ?? body?.routines ?? body);
  const activityDate = safeDate(body?.activityDate || body?.date) || koreaNow().slice(0, 10);
  const schedule = await rebuildSchedule(activityDate);
  logRuntimeEvent("daily_defaults_saved", { date: activityDate, count: dailyDefaults.routines.length });
  await recordActivity(DATA_DIR, {
    activityDate,
    action: "daily_defaults_changed",
    subject: activitySubject({ type: "settings", id: "daily-defaults", title: "매일 기본 일정" }),
    details: { count: dailyDefaults.routines.length },
  });
  return { status: 200, body: { dailyDefaults, schedule, nowFocus: schedule ? nowFocus(schedule) : null } };
}
async function handleScheduleBlockReport(body) {
  const activityDate = safeDate(body.activityDate || body.date);
  if (!activityDate) return { status: 400, body: { error: "activityDate and a valid block report are required." } };
  let result;
  try { result = await reportScheduleBlock(DATA_DIR, activityDate, body); } catch (error) { if (error instanceof StoreError) throw error; return { status: 400, body: { error: error instanceof Error ? sanitizeText(error.message, 160) : "Invalid block report." } }; }
  if (!result) return { status: 404, body: { error: "No schedule exists for this date." } };
  if (!result.schedule) return { status: 404, body: { error: "Schedule block was not found." } };
  let board = await syncQuestFromScheduleBlockReport(activityDate, result.schedule, result.report);
  if (result.autoStarted) board = await syncQuestFromScheduleBlockReport(activityDate, result.schedule, result.autoStarted) || board;
  const event = { schemaVersion: 1, id: result.report.id, eventType: "schedule_block_report", activityDate, occurredAt: result.report.occurredAt, source: "daybridge", sensitivity: "sanitized", block: result.report.block, report: { id: result.report.id, occurredAt: result.report.occurredAt, status: result.report.status, note: result.report.note, source: "daybridge" } };
  const mirrored = await writeEvent(event);
  await recordActivity(DATA_DIR, { activityDate, occurredAt: result.report.occurredAt, action: "status_changed", subject: activitySubject({ type: "schedule_block", id: result.report.block.id, questId: result.report.block.taskId, title: result.report.block.title }), details: { status: result.report.status } });
  let autoStartedMirrored = true;
  if (result.autoStarted) {
    const autoStartedEvent = {
      schemaVersion: 1,
      id: result.autoStarted.id,
      eventType: "schedule_block_auto_started",
      activityDate,
      occurredAt: result.autoStarted.occurredAt,
      source: "daybridge",
      sensitivity: "sanitized",
      block: result.autoStarted.block,
      report: {
        id: result.autoStarted.id,
        occurredAt: result.autoStarted.occurredAt,
        status: result.autoStarted.status,
        note: result.autoStarted.note,
        source: result.autoStarted.source,
        automatic: true,
      },
    };
    autoStartedMirrored = await writeEvent(autoStartedEvent);
    await recordActivity(DATA_DIR, {
      activityDate,
      occurredAt: result.autoStarted.occurredAt,
      action: "status_changed",
      subject: activitySubject({ type: "schedule_block", id: result.autoStarted.block.id, questId: result.autoStarted.block.taskId, title: result.autoStarted.block.title }),
      details: { status: result.autoStarted.status, automatic: true, reason: "previous_task_completed" },
    });
  }
  return { status: 200, body: { board, schedule: result.schedule, nowFocus: nowFocus(result.schedule), autoStarted: result.autoStarted?.block || null, connection: mirrored && autoStartedMirrored ? "connected" : "local", eventRecorded: mirrored && autoStartedMirrored } };
}
async function handleScheduleBlockMove(body) {
  const activityDate = safeDate(body.activityDate || body.date);
  if (!activityDate) return { status: 400, body: { error: "activityDate and a valid block move are required." } };
  let result;
  try { result = await moveScheduleBlock(DATA_DIR, activityDate, body); } catch (error) { if (error instanceof StoreError) throw error; return { status: 400, body: { error: error instanceof Error ? sanitizeText(error.message, 180) : "Invalid block move." } }; }
  if (!result) return { status: 404, body: { error: "No schedule exists for this date." } };
  if (!result.schedule) return { status: 404, body: { error: "Schedule block was not found." } };
  const event = {
    schemaVersion: 1,
    id: result.movement.id,
    eventType: "schedule_block_moved",
    activityDate,
    occurredAt: result.movement.occurredAt,
    source: "daybridge",
    sensitivity: "sanitized",
    movement: {
      sourceBlockId: result.movement.sourceBlockId,
      targetBlockId: result.movement.targetBlockId,
      position: result.movement.position,
      block: result.movement.block,
    },
  };
  const mirrored = await writeEvent(event);
  const target = result.movement.targetBlockId ? result.schedule.blocks.find((block) => block?.id === result.movement.targetBlockId) : null;
  await recordActivity(DATA_DIR, { activityDate, occurredAt: result.movement.occurredAt, action: "task_reordered", subject: activitySubject({ type: "schedule_block", id: result.movement.block.id, questId: result.movement.block.questId, title: result.movement.block.title }), details: { position: result.movement.position, targetBlockId: result.movement.targetBlockId, targetTitle: target?.title, startAt: result.movement.block.startAt, endAt: result.movement.block.endAt } });
  return { status: 200, body: { schedule: result.schedule, nowFocus: nowFocus(result.schedule), connection: mirrored ? "connected" : "local", eventRecorded: mirrored } };
}
async function handleScheduleBlockDiscard(body) {
  const activityDate = safeDate(body.activityDate || body.date);
  if (!activityDate) return { status: 400, body: { error: "activityDate and a valid block discard are required." } };
  let result;
  try { result = await discardScheduleBlock(DATA_DIR, activityDate, body); } catch (error) { if (error instanceof StoreError) throw error; return { status: 400, body: { error: error instanceof Error ? sanitizeText(error.message, 180) : "Invalid block discard." } }; }
  if (!result) return { status: 404, body: { error: "No schedule exists for this date." } };
  if (!result.schedule) return { status: 404, body: { error: "Schedule block was not found." } };
  const event = {
    schemaVersion: 1,
    id: result.discard.id,
    eventType: "schedule_block_discarded",
    activityDate,
    occurredAt: result.discard.occurredAt,
    source: "daybridge",
    sensitivity: "sanitized",
    discard: { blockId: result.discard.blockId, questId: result.discard.questId, title: result.discard.title, units: result.discard.units },
  };
  const mirrored = await writeEvent(event);
  await recordActivity(DATA_DIR, { activityDate, occurredAt: result.discard.occurredAt, action: "task_removed", subject: activitySubject({ type: "schedule_block", id: result.discard.blockId, questId: result.discard.questId, title: result.discard.title }), details: { reason: "today_schedule" } });
  return { status: 200, body: { schedule: result.schedule, nowFocus: nowFocus(result.schedule), connection: mirrored ? "connected" : "local", eventRecorded: mirrored } };
}
function calendarRedirectUri() { return `http://127.0.0.1:${PORT}/api/calendar/oauth/callback`; }
async function readCodexCalendarCache(activityDate) {
  const cache = await readJson(codexCalendarCachePath(activityDate));
  const fetchedAt = Date.parse(cache?.fetchedAt || "");
  if (!cache || cache.date !== activityDate || !Number.isFinite(fetchedAt) || (Date.now() - fetchedAt) > CODEX_CALENDAR_CACHE_TTL_MS || !Array.isArray(cache.busyBlocks)) return null;
  const busyBlocks = cache.busyBlocks.filter((block) => block?.type === "busy" && typeof block.id === "string" && typeof block.startAt === "string" && typeof block.endAt === "string").map((block) => ({ id: block.id, type: "busy", startAt: block.startAt, endAt: block.endAt, locked: true }));
  return { calendar: { state: "connected", reason: "codex_relay", canReadBusyBlocks: true }, busyBlocks };
}
async function readCalendarBusyBlocks(activityDate) {
  const direct = await readGoogleCalendarBusyBlocks({ date: activityDate, dataDir: DATA_DIR, adapter: createGoogleCalendarAdapter(), unprotectToken: unprotectTokenWithDpapi });
  if (direct.calendar.state === "connected") return direct;
  return (await readCodexCalendarCache(activityDate)) || direct;
}
function removeExpiredCalendarAuthorizations(at = Date.now()) {
  for (const [state, expiresAt] of calendarAuthorizationStates) if (expiresAt <= at) calendarAuthorizationStates.delete(state);
}
async function handleCalendarStatus() {
  const direct = await inspectGoogleCalendarConnection({ dataDir: DATA_DIR });
  if (direct.state === "connected") return { status: 200, body: { calendar: direct } };
  const activityDate = koreaNow().slice(0, 10);
  const cached = await readCodexCalendarCache(activityDate);
  return { status: 200, body: { calendar: cached?.calendar || direct } };
}
async function handleCalendarConnect() {
  const status = await handleCalendarStatus();
  if (status.body.calendar.reason === "codex_relay") return status;
  removeExpiredCalendarAuthorizations();
  const state = randomUUID();
  const result = await beginGoogleCalendarAuthorization({ dataDir: DATA_DIR, redirectUri: calendarRedirectUri(), state });
  if (result.state === "needs_authorization" && result.authorizationUrl) calendarAuthorizationStates.set(state, Date.now() + (10 * 60 * 1000));
  return { status: result.state === "attention" ? 400 : 200, body: { calendar: { state: result.state, reason: result.reason }, authorizationUrl: result.authorizationUrl || null } };
}
async function handleCodexCalendarBusy(body) {
  const activityDate = safeDate(body.date || body.activityDate);
  if (!activityDate || !Array.isArray(body.busy)) return { status: 400, body: { error: "date and busy time ranges are required." } };
  const events = body.busy.slice(0, 250).map((item) => ({ start: { dateTime: item?.start }, end: { dateTime: item?.end } }));
  let busyBlocks;
  try { busyBlocks = calendarEventsToBusyBlocks({ date: activityDate, events }); } catch { return { status: 400, body: { error: "busy ranges must be valid calendar timestamps." } }; }
  await atomicWrite(codexCalendarCachePath(activityDate), { schemaVersion: 1, source: "codex_calendar_connector", date: activityDate, fetchedAt: now(), busyBlocks });
  return { status: 200, body: { calendar: { state: "connected", reason: "codex_relay", canReadBusyBlocks: true }, busyBlockCount: busyBlocks.length } };
}
async function handleCalendarCallback(url, response) {
  removeExpiredCalendarAuthorizations();
  const state = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";
  const providerError = url.searchParams.get("error");
  const expiresAt = calendarAuthorizationStates.get(state);
  calendarAuthorizationStates.delete(state);
  if (!expiresAt || expiresAt <= Date.now()) { sendHtml(response, 400, "<strong>연결을 확인할 수 없어요</strong><p>Daybridge에서 다시 연결을 시작한 뒤 이 창을 열어 주세요.</p>"); return; }
  if (providerError || !code) { sendHtml(response, 400, "<strong>캘린더 연결이 취소되었어요</strong><p>승인하지 않은 상태입니다. 필요할 때 Daybridge에서 다시 연결할 수 있어요.</p>"); return; }
  const result = await finishGoogleCalendarAuthorization({ dataDir: DATA_DIR, redirectUri: calendarRedirectUri(), code });
  if (result.state === "connected") { sendHtml(response, 200, "<strong>Google Calendar가 연결되었어요</strong><p>Daybridge는 일정 제목이나 참석자를 읽지 않고, 바쁜 시간만 시간표에 반영합니다. 이 창은 닫아도 됩니다.</p><script>setTimeout(()=>window.close(),1200)</script>"); return; }
  sendHtml(response, 400, "<strong>연결을 완료하지 못했어요</strong><p>OAuth 설정과 권한을 확인한 뒤 Daybridge에서 다시 시도해 주세요.</p>");
}
async function dispatch(request, response, url, origin, body, boardConfig) {
    if (PACKAGE_VALIDATION && (url.pathname === "/api/storage-location" && request.method === "PUT"
      || url.pathname === "/api/calendar/connect" || url.pathname === "/api/calendar/oauth/callback")) {
      send(response, 409, {code: "package_validation_restricted", error: "This operation is disabled during package validation."}, origin); return;
    }
    if (request.method === "GET" && url.pathname === "/api/health") { send(response, 200, await runtimeHealth({ identity: RUNTIME_IDENTITY, dataDir: DATA_DIR, sourceRoot: SOURCE_ROOT, locationPath: LOCATION_PATH, defaultDataDir: DEFAULT_DATA_DIR, envDataDir: process.env.DAYBRIDGE_DATA_DIR, profilePath: PROFILE_PATH, runtimeKind: packageInfo.name === 'daybridge-bridge-runtime' ? 'bundled' : 'development', quick:url.searchParams.get('mode')==='liveness', dataLocationSource: DATA_LOCATION_SOURCE, lastDelivery }), origin); return; }
    if (request.method === "GET" && url.pathname === "/api/calendar/oauth/callback") { await handleCalendarCallback(url, response); return; }
    if (request.method === "GET" && url.pathname === "/api/calendar/status") { const result = await handleCalendarStatus(); send(response, result.status, result.body, origin); return; }
    if (request.method === "POST" && url.pathname === "/api/calendar/connect") { const result = await handleCalendarConnect(); send(response, result.status, result.body, origin); return; }
    if (request.method === "POST" && url.pathname === "/api/calendar/codex-busy") { const result = await handleCodexCalendarBusy(body); send(response, result.status, result.body, origin); return; }
    if (request.method === "POST" && url.pathname === "/api/runtime-events") { const result = await handleRuntimeEvent(body); send(response, result.status, result.body, origin); return; }
    if (request.method === "GET" && url.pathname === "/api/board") { const result = await handleBoard(url, boardConfig); send(response, result.status, result.body, origin); return; }
    if (request.method === "POST" && url.pathname === "/api/report") { const result = await handleReport(body); send(response, result.status, result.body, origin); return; }
    if (request.method === "POST" && url.pathname === "/api/quests/manual") { const result = await handleManualQuest(body); send(response, result.status, result.body, origin); return; }
    if (request.method === "GET" && url.pathname === "/api/schedule") { const result = await handleSchedule(url); send(response, result.status, result.body, origin); return; }
    if (request.method === "GET" && url.pathname === "/api/schedule/inbox") { const result = await handleScheduleInbox(url); send(response, result.status, result.body, origin); return; }
    if (request.method === "GET" && url.pathname === "/api/activity") { const activityDate = safeDate(url.searchParams.get("date")) || koreaNow().slice(0, 10); const records = await readActivityLog(DATA_DIR, activityDate, { limit: Number(url.searchParams.get("limit")) || 200 }); send(response, 200, { activityDate, records }, origin); return; }
    if (request.method === "POST" && url.pathname === "/api/schedule/rebuild") { const result = await handleScheduleRebuild(body); send(response, result.status, result.body, origin); return; }
    if (request.method === "GET" && url.pathname === "/api/schedule-settings") { send(response, 200, { settings: await loadScheduleSettings(DATA_DIR) }, origin); return; }
    if (request.method === "PUT" && url.pathname === "/api/schedule-settings") { const result = await handleScheduleSettingsUpdate(body); send(response, result.status, result.body, origin); return; }
    if (request.method === "GET" && url.pathname === "/api/storage-location") { send(response, 200, { dataDirectory: DATA_DIR, logDirectory: join(DATA_DIR, "logs"), scheduleDirectory: join(DATA_DIR, "schedules") }, origin); return; }
    if (request.method === "PUT" && url.pathname === "/api/storage-location") { const result = await handleStorageLocationUpdate(body); send(response, result.status, result.body, origin); return; }
    if (request.method === "GET" && url.pathname === "/api/daily-defaults") { send(response, 200, { dailyDefaults: await loadDailyDefaults(DATA_DIR) }, origin); return; }
    if (request.method === "PUT" && url.pathname === "/api/daily-defaults") { const result = await handleDailyDefaultsUpdate(body); send(response, result.status, result.body, origin); return; }
    if (request.method === "POST" && url.pathname === "/api/schedule/block-report") { const result = await handleScheduleBlockReport(body); send(response, result.status, result.body, origin); return; }
    if (request.method === "POST" && url.pathname === "/api/schedule/block-move") { const result = await handleScheduleBlockMove(body); send(response, result.status, result.body, origin); return; }
    if (request.method === "POST" && url.pathname === "/api/schedule/block-discard") { const result = await handleScheduleBlockDiscard(body); send(response, result.status, result.body, origin); return; }
    send(response, 404, { error: "Not found." }, origin);
}
const { applyMutation } = await import("./bridge/mutation-service.mjs");
const foreground = interactivePriority();
const server = createServer(async (request, response) => {
  const origin = request.headers.origin;
  const policy = validateRequest({ method: request.method, host: request.headers.host, origin, contentType: request.headers["content-type"], port: server.address().port });
  if (!policy.ok) { send(response, policy.status, { error: policy.code, code: policy.code }, origin); return; }
  if (Number(request.headers["content-length"]) > 128 * 1024) { send(response, 413, { error: "body_too_large", code: "body_too_large" }, origin); return; }
  if (request.method === "OPTIONS") { send(response, 204, {}, origin); return; }
  let url;
  let timing;
  let releaseInteractive;
  try {
    try { url = new URL(request.url, "http://127.0.0.1:" + server.address().port); }
    catch { throw new RequestError(400, "invalid_url", "Request URL is invalid."); }
    timing = requestTiming({ method: request.method, path: url.pathname, log: logRuntimeEvent });
    if (!["/api/health", "/api/storage-location", "/api/runtime-events", "/api/calendar/status", "/api/calendar/connect", "/api/calendar/oauth/callback"].includes(url.pathname)) releaseInteractive = foreground.enter();
    const body = ["POST", "PUT"].includes(request.method) ? await readRequestBody(request) : undefined;
    // Connection metadata can wait on a remote profile. Never discover it while
    // holding the local state gate needed by a user's status click.
    const boardConfig = request.method === "GET" && url.pathname === "/api/board" ? await loadConfig() : null;
    const buffered = { status: null, headers: null, payload: null };
    const pendingResponse = {
      writeHead(status, headers) { buffered.status = status; buffered.headers = headers; },
      end(payload) { buffered.payload = payload; },
    };
    const operation = async () => {
      timing.entered();
      await dispatch(request, pendingResponse, url, origin, body, boardConfig);
      timing.handled();
      if (buffered.status >= 400) {
        const error = new Error("API operation rejected.");
        error.httpResponse = buffered;
        throw error;
      }
    };
    const diagnostic = ["/api/health", "/api/storage-location", "/api/runtime-events", "/api/calendar/status", "/api/calendar/connect", "/api/calendar/oauth/callback"].includes(url.pathname);
    if (!diagnostic) {
      const current = bootstrapContext({appData:APP_DATA, env:{...process.env,DAYBRIDGE_EXPECTED_DATA_DIR:undefined}});
      if (current.dataDir.toLowerCase() !== DATA_DIR.toLowerCase()) {
        throw new RequestError(409,'pointer_runtime_mismatch','Storage selection changed; preserve existing data and restart the app.');
      }
    }
    if (diagnostic) await operation();
    else {
      const date = safeDate(body?.activityDate || body?.date || url.searchParams.get("date"))
        || (["/api/schedule", "/api/board", "/api/schedule/inbox", "/api/activity"].includes(url.pathname) ? koreaNow().slice(0, 10) : "global");
      const storeOperation = () => runStoreOperation(DATA_DIR, date, async () => {
        timing.entered();
        if (["POST", "PUT"].includes(request.method)) {
          const answer = await applyMutation({ dataDir: DATA_DIR, date, requestId: request.headers["x-request-id"], kind: `${request.method} ${url.pathname}`, payload: body }, async () => {
            await operation();
            return { status: buffered.status, body: JSON.parse(buffered.payload) };
          });
          if (answer.replayed) {
            send(pendingResponse, answer.result.status, answer.result.body, origin);
            buffered.headers["X-Request-Replayed"] = "true";
          }
        } else await operation();
      });
      if (request.method === "GET" && url.pathname === "/api/schedule") {
        const shared = await scheduleReads.read(JSON.stringify([DATA_DIR, date, origin]), async () => {
          await storeOperation();
          return { ...buffered };
        });
        Object.assign(buffered, shared);
      } else {
        // Preserve queue order around mutations and other derived-store reads.
        scheduleReads.barrier();
        await storeOperation();
      }
    }
    if (!diagnostic && ["POST", "PUT"].includes(request.method)) {
      timing.committed();
      const result = JSON.parse(buffered.payload);
      result.saveState = "local_saved";
      result.handoff = { state: "pending", sent: 0, pending: null, failed: 0 };
      if ("eventRecorded" in result) {
        result.eventRecorded = false;
        result.connection = "local";
      }
      buffered.payload = JSON.stringify(result);
    }
    response.writeHead(buffered.status, buffered.headers);
    response.end(buffered.payload);
    if (!diagnostic && ["POST", "PUT"].includes(request.method)) maintenance.schedule();
  } catch (error) {
    if (error.httpResponse) {
      response.writeHead(error.httpResponse.status, error.httpResponse.headers);
      response.end(error.httpResponse.payload);
      return;
    }
    if (!(error instanceof RequestError)) logRuntimeEvent("http_error", { error: error?.stack || error?.message || String(error), message: `${request.method} ${url?.pathname || "invalid URL"}` });
    send(response, error instanceof RequestError || error instanceof StoreError ? error.status : 500, { error: error instanceof Error ? sanitizeText(error.message, 160) : "Unexpected bridge error.", ...(error instanceof RequestError || error instanceof StoreError ? { code: error.code } : {}) }, origin);
  } finally {
    releaseInteractive?.();
    timing?.finish({ status: response.statusCode, disconnected: response.destroyed && !response.writableFinished });
  }
});
await mkdir(join(DATA_DIR, "boards"), { recursive: true });
logRuntimeEvent("bridge_started", { accepted: true, connection: "local" });
process.on("uncaughtException", (error) => {
  logRuntimeEvent("bridge_uncaught_exception", { error: error?.message || String(error) });
  console.error(error);
  process.exitCode = 1;
});
process.on("unhandledRejection", (reason) => {
  logRuntimeEvent("bridge_unhandled_rejection", { error: reason?.message || String(reason) });
  console.error(reason);
});
async function deliverPendingHandoffs() {
  const deliveryDataDir = DATA_DIR;
  let deliverySink = null;
  try {
    await foreground.wait();
    const config = (await readRuntimeConfiguration({ dataDir: deliveryDataDir, profilePath: PROFILE_PATH })).config;
    deliverySink = config.handoffSinkDir;
    if (PACKAGE_VALIDATION && deliverySink) throw new Error("Package validation cannot deliver to an external handoff sink.");
    const delivery = await flushHandoffOutbox({ dataDir: deliveryDataDir, sinkDir: deliverySink, beforeStore: foreground.wait });
    await repairActivityProjections(deliveryDataDir, { beforeStore: foreground.wait }).catch(error => logRuntimeEvent("activity_projection_pending", { error: error.code || "projection_failed" }));
    const result = { ...delivery, state: !config.handoffSinkDir ? "unconfigured" : delivery.pending ? "pending" : "sent" };
    const verifiedAt = delivery.sent > 0 ? now() : lastDelivery?.dataDir === deliveryDataDir && lastDelivery?.sinkDir === deliverySink && !delivery.failed ? lastDelivery.verifiedAt : null;
    lastDelivery = { ...result, dataDir: deliveryDataDir, sinkDir: deliverySink, checkedAt: now(), verifiedAt };
    return result;
  } catch (error) {
    logRuntimeEvent("handoff_delivery_error", { error: error.code || "handoff_failed" });
    lastDelivery = { state: "pending", sent: 0, pending: null, failed: 1, dataDir: deliveryDataDir, sinkDir: deliverySink, checkedAt: now(), verifiedAt: null };
    return { state: "pending", sent: 0, pending: null, failed: 1 };
  }
}
const maintenance = maintenanceWorker(deliverPendingHandoffs, { onError: error => logRuntimeEvent("handoff_delivery_error", { error: error.code || "handoff_failed" }) });
server.listen(PORT, "127.0.0.1", () => {
  console.log("Daybridge local bridge listening on http://127.0.0.1:" + server.address().port);
  maintenance.schedule();
});
setInterval(() => { maintenance.schedule(); }, 30_000).unref();
