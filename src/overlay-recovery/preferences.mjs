import { invoke, isTauri } from "@tauri-apps/api/core";

export const RECOVERY_KEY = "daybridge.overlay-recovery.v1";
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** @typedef {{enabled: boolean, delaySeconds: number, hideOutsideWorkHours: boolean, workStart: string, workEnd: string}} RecoveryConfig */

/** @param {unknown} value @returns {RecoveryConfig} */
export function normalizeRecovery(value) {
  if (value === null || value === undefined) {
    return { enabled: true, delaySeconds: 10, hideOutsideWorkHours: true, workStart: "09:00", workEnd: "18:00" };
  }
  const config = /** @type {Record<string,unknown>} */ (value);
  if (typeof config.enabled !== "boolean" || typeof config.delaySeconds !== "number"
    || !Number.isInteger(config.delaySeconds) || config.delaySeconds < 1 || config.delaySeconds > 300) {
    throw new TypeError("복구 대기는 1~300초로 입력해 주세요.");
  }
  const hideOutsideWorkHours = config.hideOutsideWorkHours === undefined || config.hideOutsideWorkHours === null
    ? true
    : config.hideOutsideWorkHours;
  if (typeof hideOutsideWorkHours !== "boolean") {
    throw new TypeError("업무 외 시간 숨김 설정을 확인해 주세요.");
  }
  const workStart = config.workStart === undefined || config.workStart === null ? "09:00" : String(config.workStart).trim();
  const workEnd = config.workEnd === undefined || config.workEnd === null ? "18:00" : String(config.workEnd).trim();
  if (!HHMM.test(workStart) || !HHMM.test(workEnd) || workStart >= workEnd) {
    throw new TypeError("근무 시작·종료 시간을 확인해 주세요.");
  }
  return { enabled: config.enabled, delaySeconds: config.delaySeconds, hideOutsideWorkHours, workStart, workEnd };
}

export async function loadRecoveryPreferences() {
  return normalizeRecovery(isTauri() ? await invoke("get_overlay_recovery_settings")
    : JSON.parse(localStorage.getItem(RECOVERY_KEY) || "null"));
}

/** @param {unknown} value */
export async function saveRecoveryPreferences(value) {
  const next = normalizeRecovery(value);
  if (isTauri()) return normalizeRecovery(await invoke("set_overlay_recovery_settings", { settings: next }));
  localStorage.setItem(RECOVERY_KEY, JSON.stringify(next));
  return next;
}
