import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import MemoArchivePanel from "./memo/MemoArchivePanel.jsx";
import { useAppActions, useAppState } from "./AppContext.jsx";
import { bindOverlayMagnet, currentSurface, openDashboardSettings, openTaskPath, placeOverlayInCorner } from "./desktopWindow.js";
import Item from "./todometer/components/Item.jsx";
import NowFocusOverlay, { OverlaySettingsModal } from "./schedule/NowFocusOverlay.jsx";
import ScheduleDashboard from "./schedule/ScheduleDashboard.jsx";
import { resolveActivityDate, kstDate, millisecondsUntilNextActivityDate } from "./schedule/activity-date.js";
import { recordRuntimeEvent } from "./runtime-log.js";
import styles from "./ScheduleSurface.module.css";
import { fetchBridge, savedNotice } from "./bridge-client.js";
import { DEFAULT_SCHEDULE_SETTINGS, normalizeScheduleSettings } from "./schedule/settings-contract.js";
import { setAppearance, useAppearance } from "./appearance/theme-store.js";
import WindowChrome from "./appearance/WindowChrome.jsx";
import { saveRecoveryPreferences } from "./overlay-recovery/preferences.mjs";
import { resolveNowFocus } from "./schedule/scheduler.js";

const BRIDGE_URL = "http://127.0.0.1:39393";
const OVERLAY_PRIVACY_KEY = "daybridge.overlay-private.v1";
const OVERLAY_HOVER_FADE_KEY = "daybridge.overlay-hover-fade.v1";
const OVERLAY_FADE_HOLD_MINUTES_KEY = "daybridge.overlay-fade-hold-minutes.v1";
const OPEN_SETTINGS_KEY = "daybridge.open-settings.v1";

function initialPrivateMode() {
  try { return localStorage.getItem(OVERLAY_PRIVACY_KEY) === "true"; } catch { return false; }
}

function initialHoverFade() {
  try { return localStorage.getItem(OVERLAY_HOVER_FADE_KEY) !== "false"; } catch { return true; }
}

/** @param {unknown} value */
function clampFadeHoldMinutes(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 1 && n <= 180 ? n : 10;
}

function initialFadeHoldMinutes() {
  try { return clampFadeHoldMinutes(localStorage.getItem(OVERLAY_FADE_HOLD_MINUTES_KEY)); } catch { return 10; }
}

/** @param {unknown} error */
function errorMessage(error) { return error instanceof Error ? error.message : String(error); }
/** @param {unknown} error */
function errorStatus(error) { return error && typeof error === "object" && "status" in error ? error.status : undefined; }
/** @param {unknown} error */
function errorCode(error) { return error && typeof error === "object" && "code" in error ? error.code : undefined; }

/** @param {Response} response */
async function readJson(response) {
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    const error = Object.assign(new Error(result.error || `bridge request failed (${response.status})`), {status: response.status, code: result.code});
    throw error;
  }
  return response.json();
}

/** @param {string} date @returns {import("./schedule/ui-types").UiSchedule} */
function emptyTodoSchedule(date) {
  return {
    schemaVersion: 1,
    date,
    mode: "todo",
    timeConfigured: false,
    timezone: "Asia/Seoul",
    generatedAt: new Date().toISOString(),
    blocks: [],
    unscheduled: [],
    calendar: { coverage: "attention" },
  };
}

export default function ScheduleSurface() {
  const { board, expandedQuestId } = useAppState();
  const { toggleQuest, refresh, applyBoard } = useAppActions();
  const [surface] = useState(currentSurface);
  const [today, setToday] = useState(kstDate);
  const [schedule, setSchedule] = useState(/** @type {import("./schedule/ui-types").UiSchedule | null} */ (null));
  const [nowFocus, setNowFocus] = useState(/** @type {import("./schedule/ui-types").NowFocus | null} */ (null));
  const [calendarCoverage, setCalendarCoverage] = useState("attention");
  const [calendarConnection, setCalendarConnection] = useState({ state: "attention", reason: "status_pending" });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  useEffect(() => {
    if (!isTauri() || surface !== "overlay") return;
    let disposed = false;
    let unlisten = () => {};
    void listen("memo-archive-visibility", event => { setArchiveOpen(event.payload === true); }).then(stop => { if (disposed) stop(); else unlisten = stop; });
    return () => { disposed = true; unlisten(); };
  }, [surface]);
  const [overlayMagnetPulse, setOverlayMagnetPulse] = useState(false);
  const [privateMode, setPrivateMode] = useState(initialPrivateMode);
  const [hoverFade, setHoverFade] = useState(initialHoverFade);
  const [fadeHoldMinutes, setFadeHoldMinutes] = useState(initialFadeHoldMinutes);
  const [fadeHoldUntil, setFadeHoldUntil] = useState(/** @type {number | null} */ (null));
  const fadeHoldMinutesRef = useRef(fadeHoldMinutes);
  fadeHoldMinutesRef.current = fadeHoldMinutes;
  const toggleFadeHold = useCallback(() => {
    setFadeHoldUntil((current) => (current && current > Date.now() ? null : Date.now() + fadeHoldMinutesRef.current * 60_000));
  }, []);
  useEffect(() => {
    const onStorage = (/** @type {StorageEvent} */ event) => {
      if (event.key === OVERLAY_PRIVACY_KEY) setPrivateMode(event.newValue === "true");
      if (event.key === OVERLAY_HOVER_FADE_KEY) setHoverFade(event.newValue !== "false");
      if (event.key === OVERLAY_FADE_HOLD_MINUTES_KEY) setFadeHoldMinutes(clampFadeHoldMinutes(event.newValue));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  useEffect(() => {
    if (surface !== "overlay") return;
    const onKeyDown = (/** @type {KeyboardEvent} */ event) => {
      if (event.ctrlKey && event.altKey && !event.shiftKey && (event.code === "KeyD" || event.key.toLowerCase() === "d")) {
        event.preventDefault();
        toggleFadeHold();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    if (!isTauri()) return () => window.removeEventListener("keydown", onKeyDown);
    let disposed = false;
    let unlisten = () => {};
    void listen("daybridge:overlay-fade-hold-toggle", () => toggleFadeHold()).then(stop => { if (disposed) stop(); else unlisten = stop; });
    return () => {
      disposed = true;
      unlisten();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [surface, toggleFadeHold]);
  useEffect(() => {
    if (!fadeHoldUntil) return;
    const remaining = fadeHoldUntil - Date.now();
    if (remaining <= 0) { setFadeHoldUntil(null); return; }
    const timer = window.setTimeout(() => setFadeHoldUntil(null), remaining);
    return () => window.clearTimeout(timer);
  }, [fadeHoldUntil]);
  const [notice, setNotice] = useState("");
  const pendingReports = useRef(/** @type {Map<string, {version: number, status: string}>} */ (new Map()));
  const reportVersion = useRef(0);
  const blockReportQueue = useRef(Promise.resolve());
  const [pendingReportIds, setPendingReportIds] = useState(/** @type {string[]} */ ([]));
  const [optimisticStatuses, setOptimisticStatuses] = useState(/** @type {Record<string, import('./schedule/types').ScheduleBlock['status']>} */ ({}));
  const [refreshingWidget, setRefreshingWidget] = useState(false);
  const [dailyDefaultsDraft, setDailyDefaultsDraft] = useState(/** @type {import("./schedule/types").Routine[]} */ ([]));
  const [dailyDefaultsLoaded, setDailyDefaultsLoaded] = useState(false);
  const [dailyDefaultsLoading, setDailyDefaultsLoading] = useState(false);
  const [scheduleSettingsDraft, setScheduleSettingsDraft] = useState(/** @type {import("./schedule/ui-types").SettingsDraft} */ (DEFAULT_SCHEDULE_SETTINGS));
  const [scheduleSettingsLoaded, setScheduleSettingsLoaded] = useState(false);
  const [scheduleSettingsLoading, setScheduleSettingsLoading] = useState(false);
  const appearance = useAppearance();
  const [storageDirectoryDraft, setStorageDirectoryDraft] = useState("");
  const [storageDirectoryLoaded, setStorageDirectoryLoaded] = useState(false);
  const [storageDirectoryLoading, setStorageDirectoryLoading] = useState(false);
  // The overlay always represents today. A board persisted while the bridge
  // was unavailable must not pin schedule requests to yesterday's date.
  const activityDate = resolveActivityDate(board, today);
  useEffect(() => {
    const checkDate = () => setToday(kstDate());
    const onVisible = () => { if (document.visibilityState === "visible") checkDate(); };
    const midnight = window.setTimeout(checkDate, Math.max(1, millisecondsUntilNextActivityDate()));
    window.addEventListener("focus", checkDate);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(midnight);
      window.removeEventListener("focus", checkDate);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [activityDate]);

  useEffect(() => {
    document.body.dataset.surface = surface;
    recordRuntimeEvent("surface_mounted", { surface });
    return () => { delete document.body.dataset.surface; };
  }, [surface]);

  const loadSchedule = useCallback(async ({ rebuild = false, quiet = false } = {}) => {
    const requestDate = activityDate;
    if (!quiet || rebuild) recordRuntimeEvent("schedule_load_start", { date: requestDate, rebuild, quiet });
    try {
      const request = rebuild
        ? fetchBridge(`${BRIDGE_URL}/api/schedule/rebuild`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ activityDate: requestDate }) })
        : fetchBridge(`${BRIDGE_URL}/api/schedule?date=${requestDate}`);
      const result = await readJson(await request);
      if (!result?.schedule) throw new Error("schedule payload missing");
      if (requestDate !== kstDate()) return null;
      setSchedule(result.schedule);
      setNowFocus(result.nowFocus);
      setCalendarCoverage(result.schedule?.calendar?.coverage || "attention");
      if (!quiet || rebuild) recordRuntimeEvent("schedule_load_success", { date: requestDate, rebuild, blocks: Array.isArray(result.schedule?.blocks) ? result.schedule.blocks.length : 0, focusBlocks: Array.isArray(result.schedule?.blocks) ? result.schedule.blocks.filter((/** @type {import("./schedule/ui-types").UiBlock} */ block) => block?.type === "focus").length : 0, nowFocus: result.nowFocus?.state || "none" });
      if (!quiet) setNotice(rebuild ? savedNotice("오늘 남은 시간을 다시 배치했어요", result) : "");
      return result;
    } catch (error) {
      recordRuntimeEvent("schedule_load_error", { date: requestDate, rebuild, error: errorMessage(error) });
      // A date with no board is a normal empty-todo state, not a reason to
      // retain yesterday's cards. Retaining them made their status requests
      // target today's missing board and appear to ignore card clicks.
      if (requestDate !== kstDate()) return null;
      if (errorStatus(error) === 404) {
        setSchedule(emptyTodoSchedule(requestDate));
        setNowFocus({ state: "todo_list", block: null, nextFocus: null });
        setCalendarCoverage("attention");
        if (!quiet) recordRuntimeEvent("schedule_cleared_for_missing_date", { date: requestDate, rebuild });
        if (!quiet) setNotice("");
        return { schedule: emptyTodoSchedule(requestDate), nowFocus: { state: "todo_list", block: null, nextFocus: null } };
      }
      if (!quiet) setNotice("시간표를 불러오지 못했어요");
      return null;
    }
  }, [activityDate]);

  const addManualTask = useCallback(async (/** @type {{title: string}} */ { title }) => {
    try {
      const result = await readJson(await fetchBridge(`${BRIDGE_URL}/api/quests/manual`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activityDate, title }),
      }));
      setSchedule(result.schedule);
      setNowFocus(result.nowFocus);
      applyBoard(result.board);
      if (isTauri()) void emit("daybridge:schedule-changed");
      recordRuntimeEvent("manual_task_added", { date: activityDate, title });
      setNotice(savedNotice(`${title}을 오늘 할 일에 추가했어요`, result));
      return true;
    } catch (error) {
      recordRuntimeEvent("manual_task_add_error", { date: activityDate, title, error: errorMessage(error) });
      setNotice(errorStatus(error) === 400
        ? "작업을 추가하지 못했어요. 제목을 확인해 주세요"
        : "작업 저장을 확인하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요");
      return false;
    }
  }, [activityDate, applyBoard]);

  const loadCalendarStatus = useCallback(async ({ quiet = false } = {}) => {
    try {
      const result = await readJson(await fetchBridge(`${BRIDGE_URL}/api/calendar/status`));
      if (!result?.calendar) throw new Error("calendar payload missing");
      setCalendarConnection(result.calendar || { state: "attention", reason: "status_unavailable" });
      if (!quiet) recordRuntimeEvent("calendar_status", { state: result.calendar?.state, reason: result.calendar?.reason });
      return result.calendar;
    } catch (error) {
      recordRuntimeEvent("calendar_status_error", { error: errorMessage(error) });
      if (!quiet) setNotice("캘린더 연결 상태를 확인하지 못했어요");
      return null;
    }
  }, []);

  const loadDailyDefaults = useCallback(async () => {
    if (dailyDefaultsLoading) return false;
    setDailyDefaultsLoading(true);
    try {
      const result = await readJson(await fetchBridge(`${BRIDGE_URL}/api/daily-defaults`));
      const routines = Array.isArray(result?.dailyDefaults?.routines) ? result.dailyDefaults.routines : [];
      setDailyDefaultsDraft(routines);
      setDailyDefaultsLoaded(true);
      return true;
    } catch (error) {
      recordRuntimeEvent("daily_defaults_load_error", { error: errorMessage(error), surface });
      setNotice("매일 기본 일정을 불러오지 못했어요");
      return false;
    } finally {
      setDailyDefaultsLoading(false);
    }
  }, [dailyDefaultsLoading, surface]);
  const loadScheduleSettings = useCallback(async () => {
    if (scheduleSettingsLoading) return false;
    setScheduleSettingsLoading(true);
    try {
      const result = await readJson(await fetchBridge(`${BRIDGE_URL}/api/schedule-settings`));
      setScheduleSettingsDraft(normalizeScheduleSettings(result.settings));
      setScheduleSettingsLoaded(true);
      return true;
    } catch (error) {
      recordRuntimeEvent("schedule_settings_load_error", { error: errorMessage(error), surface });
      if (errorCode(error) === "invalid_settings") {
        setScheduleSettingsLoaded(true);
        setNotice("저장된 시간 설정을 확인해 주세요. 올바른 값으로 저장하면 다시 사용할 수 있어요");
      } else setNotice("시간 설정을 불러오지 못했어요");
      return false;
    } finally { setScheduleSettingsLoading(false); }
  }, [scheduleSettingsLoading, surface]);
  const loadStorageLocation = useCallback(async () => {
    if (storageDirectoryLoading) return false;
    setStorageDirectoryLoading(true);
    try {
      const result = await readJson(await fetchBridge(`${BRIDGE_URL}/api/storage-location`));
      setStorageDirectoryDraft(result?.dataDirectory || "");
      setStorageDirectoryLoaded(true);
      return true;
    } catch (error) {
      recordRuntimeEvent("storage_location_load_error", { error: errorMessage(error), surface });
      setNotice("로컬 폴더 경로를 불러오지 못했어요");
      return false;
    } finally { setStorageDirectoryLoading(false); }
  }, [storageDirectoryLoading, surface]);

  useEffect(() => { void loadSchedule({ quiet: true }); }, [loadSchedule]);
  useEffect(() => { void loadCalendarStatus({ quiet: true }); }, [loadCalendarStatus]);
  useEffect(() => {
    if (!notice) return undefined;
    const timeoutId = window.setTimeout(() => setNotice(""), 2800);
    return () => window.clearTimeout(timeoutId);
  }, [notice]);
  useEffect(() => {
    if (surface !== "dashboard") return undefined;
    const consumeOpenRequest = () => {
      let requested = false;
      try { requested = localStorage.getItem(OPEN_SETTINGS_KEY) === "true"; if (requested) localStorage.removeItem(OPEN_SETTINGS_KEY); } catch {}
      if (!requested) return;
      setSettingsOpen(true);
      if (!dailyDefaultsLoaded) void loadDailyDefaults();
      if (!scheduleSettingsLoaded) void loadScheduleSettings();
      if (!storageDirectoryLoaded) void loadStorageLocation();
    };
    consumeOpenRequest();
    /** @type {(() => void) | undefined} */
    let unlisten;
    let disposed = false;
    if (isTauri()) {
      void listen("daybridge:open-settings", () => consumeOpenRequest()).then((stopListening) => {
        if (disposed) stopListening();
        else unlisten = stopListening;
      }).catch((error) => recordRuntimeEvent("settings_listener_error", { error: errorMessage(error) }));
    }
    const timer = window.setInterval(consumeOpenRequest, 200);
    const stop = window.setTimeout(() => window.clearInterval(timer), 3_000);
    return () => { disposed = true; window.clearInterval(timer); window.clearTimeout(stop); unlisten?.(); };
  }, [dailyDefaultsLoaded, loadDailyDefaults, loadScheduleSettings, loadStorageLocation, scheduleSettingsLoaded, storageDirectoryLoaded, surface]);
  useEffect(() => {
    const interval = window.setInterval(() => {
      const date = kstDate();
      setToday(date);
      if (date === activityDate) void loadSchedule({ quiet: true });
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [loadSchedule, activityDate]);
  useEffect(() => {
    const syncPrivacyMode = (/** @type {StorageEvent} */ event) => {
      if (event.key === OVERLAY_PRIVACY_KEY) setPrivateMode(event.newValue === "true");
    };
    window.addEventListener("storage", syncPrivacyMode);
    return () => window.removeEventListener("storage", syncPrivacyMode);
  }, []);
  useEffect(() => { if (surface === "overlay") void placeOverlayInCorner(); }, [surface]);
  useEffect(() => {
    if (surface !== "overlay") return undefined;
    let disposed = false;
    /** @type {(() => void) | undefined} */
    let cleanup;
    /** @type {number | null} */
    let pulseTimer = null;
    const pulseOnSnap = () => {
      if (disposed) return;
      setOverlayMagnetPulse(false);
      window.requestAnimationFrame(() => {
        if (!disposed) setOverlayMagnetPulse(true);
      });
      if (pulseTimer) window.clearTimeout(pulseTimer);
      pulseTimer = window.setTimeout(() => {
        if (!disposed) setOverlayMagnetPulse(false);
      }, 360);
    };
    void bindOverlayMagnet({ onSnap: pulseOnSnap }).then((dispose) => {
      if (disposed) dispose();
      else cleanup = dispose;
    });
    return () => {
      disposed = true;
      if (pulseTimer) window.clearTimeout(pulseTimer);
      setOverlayMagnetPulse(false);
      cleanup?.();
    };
  }, [surface]);

  const reportBlock = useCallback(async (/** @type {string} */ blockId, /** @type {string} */ status) => {
    if (pendingReports.current.get(blockId)?.status === status) return false;
    const displayedDate = typeof schedule?.date === "string" ? schedule.date : "";
    // The midnight refresh and the user's click can overlap. Never send an
    // action for a card rendered from a different day's schedule.
    if (displayedDate && displayedDate !== activityDate) {
      recordRuntimeEvent("schedule_block_report_stale_date", { displayedDate, requestedDate: activityDate, blockId, status });
      setSchedule(emptyTodoSchedule(activityDate));
      setNowFocus({ state: "todo_list", block: null, nextFocus: null });
      setNotice("날짜가 바뀌어 오늘 일정을 불러오는 중이에요");
      void loadSchedule({ quiet: true });
      return false;
    }
    const version = ++reportVersion.current;
    pendingReports.current.set(blockId, { version, status });
    setPendingReportIds([...pendingReports.current.keys()]);
    setOptimisticStatuses(previous => ({ ...previous, [blockId]: /** @type {import('./schedule/types').ScheduleBlock['status']} */ (status) }));
    try {
      const sending = blockReportQueue.current.catch(() => {}).then(async () => readJson(await fetchBridge(`${BRIDGE_URL}/api/schedule/block-report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activityDate, blockId, status, note: status === "completed" ? "집중 블록 완료" : "집중 블록을 다음으로 미룸" }),
      })));
      // The bridge commits one mutation at a time. Start each request's network
      // deadline when it is sent, rather than while earlier clicks are saving.
      blockReportQueue.current = sending.then(() => {}, () => {});
      const result = await sending;
      if (activityDate !== kstDate()) return true;
      setSchedule(result.schedule);
      setNowFocus(result.nowFocus);
      setNotice("");
      recordRuntimeEvent("schedule_block_reported", { date: activityDate, blockId, status, autoStartedBlockId: result?.autoStarted?.id || null });
      if (result.board) applyBoard(result.board);
      else void refresh();
      return true;
    } catch (error) {
      recordRuntimeEvent("schedule_block_report_error", { date: activityDate, blockId, status, error: errorMessage(error) });
      setNotice("진행 상태를 저장하지 못했어요");
      return false;
    } finally {
      // An older reply must not erase a later click on the same card.
      if (pendingReports.current.get(blockId)?.version === version) {
        pendingReports.current.delete(blockId);
        setPendingReportIds([...pendingReports.current.keys()]);
        setOptimisticStatuses(previous => { const next = { ...previous }; delete next[blockId]; return next; });
      }
    }
  }, [activityDate, applyBoard, loadSchedule, refresh, schedule]);

  const moveBlock = useCallback(async (/** @type {string} */ blockId, /** @type {string} */ targetBlockId, /** @type {"before" | "after"} */ position) => {
    try {
      const result = await readJson(await fetchBridge(`${BRIDGE_URL}/api/schedule/block-move`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activityDate, blockId, targetBlockId, position }),
      }));
      setSchedule(result.schedule);
      setNowFocus(result.nowFocus);
      setNotice(savedNotice("시간표 위치를 바꿨어요", result));
      recordRuntimeEvent("schedule_block_moved", { date: activityDate, blockId, targetBlockId, position });
      void refresh();
      return true;
    } catch (error) {
      recordRuntimeEvent("schedule_block_move_error", { date: activityDate, blockId, targetBlockId, position, error: errorMessage(error) });
      setNotice("목록 안에서만 순서를 바꿀 수 있어요");
      return false;
    }
  }, [activityDate, refresh]);

  const discardBlock = useCallback(async (/** @type {string} */ blockId) => {
    const discardedBlock = Array.isArray(schedule?.blocks) ? schedule.blocks.find((block) => block?.id === blockId) : null;
    const title = discardedBlock?.title || discardedBlock?.scheduleTitle || discardedBlock?.displayTitle || "제목 없음";
    try {
      const result = await readJson(await fetchBridge(`${BRIDGE_URL}/api/schedule/block-discard`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activityDate, blockId }),
      }));
      setSchedule(result.schedule);
      setNowFocus(result.nowFocus);
      setNotice(savedNotice("작업을 오늘 시간표에서 폐기했어요", result));
      recordRuntimeEvent("schedule_block_discarded", { date: activityDate, title });
      void refresh();
      return true;
    } catch (error) {
      recordRuntimeEvent("schedule_block_discard_error", { date: activityDate, title, error: errorMessage(error) });
      setNotice("이 작업을 폐기하지 못했어요");
      return false;
    }
  }, [activityDate, refresh, schedule]);

  const openSettings = useCallback(() => {
    if (surface === "overlay") {
      try { localStorage.setItem(OPEN_SETTINGS_KEY, "true"); } catch {}
      void openDashboardSettings();
      return;
    }
    setSettingsOpen(true);
    if (!dailyDefaultsLoaded) void loadDailyDefaults();
    if (!scheduleSettingsLoaded) void loadScheduleSettings();
    if (!storageDirectoryLoaded) void loadStorageLocation();
  }, [dailyDefaultsLoaded, loadDailyDefaults, scheduleSettingsLoaded, loadScheduleSettings, storageDirectoryLoaded, loadStorageLocation, surface]);

  const refreshWidget = useCallback(async () => {
    if (refreshingWidget) return;
    setRefreshingWidget(true);
    try {
      if (isTauri()) await invoke("show_overlay");
      const [scheduleResult, calendarResult] = await Promise.all([
        loadSchedule({ quiet: true }),
        loadCalendarStatus({ quiet: true }),
      ]);
      if (!scheduleResult || !calendarResult) throw new Error("refresh data unavailable");
      recordRuntimeEvent("overlay_manual_refresh", { source: "settings", surface });
      setNotice("위젯 새로고침 완료");
    } catch (error) {
      recordRuntimeEvent("overlay_manual_refresh_error", { source: "settings", surface, error: errorMessage(error) });
      setNotice("위젯을 새로고침하지 못했어요");
    } finally {
      setRefreshingWidget(false);
    }
  }, [loadCalendarStatus, loadSchedule, refreshingWidget, surface]);

  const connectCalendar = useCallback(async () => {
    try {
      const result = await readJson(await fetchBridge(`${BRIDGE_URL}/api/calendar/connect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }));
      setCalendarConnection(result.calendar || { state: "attention", reason: "status_unavailable" });
      if (result.authorizationUrl) {
        window.open(result.authorizationUrl, "_blank", "noopener,noreferrer");
        setNotice("Google 승인 창을 열었어요");
        window.setTimeout(() => { void loadCalendarStatus({ quiet: true }); }, 1_500);
      } else if (result.calendar?.state === "unconfigured") {
        setNotice("Google Calendar 연결 준비가 필요해요");
      } else if (result.calendar?.state === "connected" && result.calendar?.reason === "codex_relay") {
        setNotice("Codex Calendar의 바쁜 시간을 사용 중이에요");
      } else {
        setNotice("캘린더 연결을 시작하지 못했어요");
      }
    } catch { setNotice("캘린더 연결을 시작하지 못했어요"); }
  }, [loadCalendarStatus]);

  const saveSettings = useCallback(async (/** @type {import("react").SubmitEvent<HTMLFormElement>} */ event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (form.has("overlayRecoveryEnabled")) {
      try {
        await saveRecoveryPreferences({
          enabled: form.get("overlayRecoveryEnabled") === "true",
          delaySeconds: Number(form.get("overlayRecoveryDelaySeconds")),
          hideOutsideWorkHours: form.get("overlayHideOutsideWorkHours") !== "false",
          workStart: String(form.get("overlayWorkStart") || "09:00"),
          workEnd: String(form.get("overlayWorkEnd") || "18:00"),
        });
      }
      catch (error) { setNotice(errorMessage(error)); return; }
    }
    const nextPrivateMode = form.get("privateOverlay") === "on";
    setPrivateMode(nextPrivateMode);
    try { localStorage.setItem(OVERLAY_PRIVACY_KEY, String(nextPrivateMode)); } catch { /* local privacy preference is optional */ }
    const nextHoverFade = form.get("hoverFadeOverlay") === "on";
    setHoverFade(nextHoverFade);
    try { localStorage.setItem(OVERLAY_HOVER_FADE_KEY, String(nextHoverFade)); } catch { /* local hover-fade preference is optional */ }
    if (form.has("fadeHoldMinutes")) {
      const nextFadeHoldMinutes = clampFadeHoldMinutes(form.get("fadeHoldMinutes"));
      setFadeHoldMinutes(nextFadeHoldMinutes);
      try { localStorage.setItem(OVERLAY_FADE_HOLD_MINUTES_KEY, String(nextFadeHoldMinutes)); } catch { /* local fade-hold preference is optional */ }
    }
    if (!dailyDefaultsLoaded) {
      setNotice("매일 기본 일정을 불러오는 중이에요");
      return;
    }
    try {
      const validatedSettings = normalizeScheduleSettings(scheduleSettingsDraft);
      if (storageDirectoryDraft.trim()) {
        const storageResult = await readJson(await fetchBridge(`${BRIDGE_URL}/api/storage-location`, {
          method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dataDirectory: storageDirectoryDraft.trim() }),
        }));
        setStorageDirectoryDraft(storageResult.dataDirectory);
      }
      const scheduleResult = await readJson(await fetchBridge(`${BRIDGE_URL}/api/schedule-settings`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activityDate, ...validatedSettings }),
      }));
      setScheduleSettingsDraft(scheduleResult.settings);
      if (scheduleResult.schedule) {
        setSchedule(scheduleResult.schedule);
        setNowFocus(scheduleResult.nowFocus);
      } else await loadSchedule({ rebuild: true, quiet: true });
      const result = await readJson(await fetchBridge(`${BRIDGE_URL}/api/daily-defaults`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activityDate, dailyDefaults: { routines: dailyDefaultsDraft } }),
      }));
      setDailyDefaultsDraft(Array.isArray(result?.dailyDefaults?.routines) ? result.dailyDefaults.routines : []);
      if (result.schedule) {
        setSchedule(result.schedule);
        setNowFocus(result.nowFocus);
      }
      setNotice(savedNotice("설정 저장됨", result));
    } catch (error) {
      recordRuntimeEvent("daily_defaults_save_error", { error: errorMessage(error), surface });
      setNotice(error instanceof TypeError || errorCode(error) === "invalid_settings" ? errorMessage(error) : "설정을 저장하지 못했어요");
    }
  }, [activityDate, dailyDefaultsDraft, dailyDefaultsLoaded, loadSchedule, scheduleSettingsDraft, storageDirectoryDraft, surface]);

  const displayedSchedule = useMemo(() => {
    const previousDay = schedule && schedule.date < activityDate;
    if (!schedule || !previousDay && !Object.keys(optimisticStatuses).length) return schedule;
    return { ...schedule, blocks: schedule.blocks.filter(block => block?.id).map(block => optimisticStatuses[block.id]
      ? { ...block, status: optimisticStatuses[block.id] } : block)
      .filter(block => !previousDay || block.status !== "completed") };
  }, [schedule, optimisticStatuses, activityDate]);
  const displayedNowFocus = useMemo(() => displayedSchedule && displayedSchedule !== schedule
    ? resolveNowFocus(displayedSchedule, `${new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 19)}+09:00`)
    : nowFocus, [displayedSchedule, schedule, nowFocus]);
  const selectedQuest = useMemo(() => board?.quests?.find((quest) => quest.id === expandedQuestId) || null, [board?.quests, expandedQuestId]);
  useEffect(() => {
    if (!isTauri()) return;
    let disposed=false;
    let stop=()=>{};
    void listen("daybridge:schedule-changed", () => { void loadSchedule({quiet:true}); }).then(unlisten=>{if(disposed)unlisten();else stop=unlisten;});
    return()=>{disposed=true;stop();};
  },[loadSchedule]);
  const handleOpenTaskPath = useCallback(async (/** @type {string} */ path) => {
    try {
      const opened = await openTaskPath(path);
      if (opened) setNotice("연결된 파일을 열었어요");
    } catch (error) {
      recordRuntimeEvent("task_path_open_error", { error: errorMessage(error), surface });
      setNotice(errorMessage(error) || "파일을 열지 못했어요");
    }
  }, [surface]);
  if (surface === "archive") return <MemoArchivePanel onClose={async() => { if(isTauri()) await invoke("close_memo_archive"); else window.close(); }} onAddTask={addManualTask} />;
  if (surface === "overlay") {
    return <NowFocusOverlay
      schedule={displayedSchedule}
      nowFocus={displayedNowFocus}
      privateMode={privateMode}
      onReportBlock={(blockId, status) => { void reportBlock(blockId, status); }}
      onOpenTaskPath={handleOpenTaskPath}
      pendingReportIds={pendingReportIds}
      onAddManualTask={addManualTask}
      onMoveBlock={moveBlock}
      onDiscardBlock={discardBlock}
      settingsOpen={settingsOpen}
      hoverFade={hoverFade}
      fadeHoldMinutes={fadeHoldMinutes}
      fadeHoldActive={Boolean(fadeHoldUntil)}
      onOpenSettings={openSettings}
      onOpenMemoArchive={() => {
        if(isTauri()) { setArchiveOpen(true); void invoke("open_memo_archive_directory").catch(()=>{setArchiveOpen(false);setNotice("메모 보관함을 열지 못했어요");}); }
        else window.open(`${window.location.pathname}?surface=archive`, 'daybridge-archive', 'width=720,height=680');
      }}
      archiveOpen={archiveOpen}
      onCloseMemoArchive={() => setArchiveOpen(false)}
      onCloseSettings={() => setSettingsOpen(false)}
      onSaveSettings={saveSettings}
      onRefreshWidget={refreshWidget}
      refreshingWidget={refreshingWidget}
      dailyDefaults={dailyDefaultsDraft}
      onDailyDefaultsChange={setDailyDefaultsDraft}
      dailyDefaultsLoading={dailyDefaultsLoading || !dailyDefaultsLoaded}
      scheduleSettings={scheduleSettingsDraft}
      onScheduleSettingsChange={setScheduleSettingsDraft}
      scheduleSettingsLoading={scheduleSettingsLoading}
      appearance={appearance}
      onAppearanceChange={setAppearance}
      notice={notice}
      storageDirectory={storageDirectoryDraft}
      onStorageDirectoryChange={setStorageDirectoryDraft}
      storageDirectoryLoading={storageDirectoryLoading || !storageDirectoryLoaded}
      magnetPulse={overlayMagnetPulse}
    />;
  }

  return <><WindowChrome/><div className={styles.shell}>
    <ScheduleDashboard
      schedule={displayedSchedule}
      nowFocus={displayedNowFocus}
      calendarCoverage={calendarCoverage}
      calendarConnection={calendarConnection}
      onOpenQuest={toggleQuest}
      onCompleteBlock={(blockId) => { void reportBlock(blockId, "completed"); }}
      onDeferBlock={(blockId) => { void reportBlock(blockId, "deferred"); }}
      onOpenSettings={openSettings}
      onConnectCalendar={connectCalendar}
      onAddManualTask={addManualTask}
    />
    <p className={styles.notice} role="status" data-visible={notice ? "true" : "false"}>{notice}</p>
    {selectedQuest ? <section className={styles.questDetail} aria-label="선택한 작업 상세"><Item quest={selectedQuest} /></section> : null}
    {settingsOpen ? <OverlaySettingsModal
      showCloseButton={false}
      privateMode={privateMode}
      hoverFade={hoverFade}
      fadeHoldMinutes={fadeHoldMinutes}
      onClose={() => setSettingsOpen(false)}
      onSubmit={saveSettings}
      onRefreshWidget={refreshWidget}
      refreshingWidget={refreshingWidget}
      dailyDefaults={dailyDefaultsDraft}
      onDailyDefaultsChange={setDailyDefaultsDraft}
      dailyDefaultsLoading={dailyDefaultsLoading || !dailyDefaultsLoaded}
      scheduleSettings={scheduleSettingsDraft}
      onScheduleSettingsChange={setScheduleSettingsDraft}
      scheduleSettingsLoading={scheduleSettingsLoading}
      appearance={appearance}
      onAppearanceChange={setAppearance}
      storageDirectory={storageDirectoryDraft}
      onStorageDirectoryChange={setStorageDirectoryDraft}
      storageDirectoryLoading={storageDirectoryLoading || !storageDirectoryLoaded}
      notice={notice}
    /> : null}
  </div></>;
}
