import { OVERLAY_COLLAPSED_HEIGHT, OVERLAY_EXPANDED_HEIGHT } from "../desktopWindow.js";

/** @param {Date | string | number | undefined} value */
export function asDate(value) {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** @param {Date | string | number | undefined} value */
export function formatTime(value) {
  const date = asDate(value);
  if (!date) return "";

  return new Intl.DateTimeFormat("ko-KR", {
    hour: "numeric",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

/** @param {import("./ui-types").NowFocus | null | undefined} nowFocus */
export function getFocusBlock(nowFocus) {
  if (!nowFocus) return null;
  if (Object.hasOwn(nowFocus, "block")) return nowFocus.block;
  if (Object.hasOwn(nowFocus, "focusBlock")) return nowFocus.focusBlock;
  return nowFocus;
}

/** @param {Partial<import("./ui-types").UiBlock> | null | undefined} block */
export function scheduleBlockKind(block) {
  const kind = block?.kind ?? block?.type ?? block?.blockType;
  if (kind === "busy" || kind === "calendar") return "busy";
  if (kind === "buffer" || kind === "break") return "buffer";
  return "focus";
}

/** @param {import("./ui-types").UiSchedule | null | undefined} schedule */
export function getScheduleBlocks(schedule) {
  const direct = schedule?.blocks ?? schedule?.timeline ?? [];
  const focus = schedule?.focusBlocks ?? [];
  const busy = schedule?.busyBlocks ?? [];
  const buffer = schedule?.bufferBlocks ?? [];
  const blocks = direct.length ? direct : [...busy, ...focus, ...buffer];
  const listMode = schedule?.mode === "todo" || schedule?.timeConfigured === false;
  return blocks.filter((block) => typeof block?.id === "string" && block.id.length > 0 && !block.hidden && scheduleBlockKind(block) !== "buffer").sort((left, right) => {
    if (listMode) return (left.order ?? 0) - (right.order ?? 0);
    const leftTime = asDate(left.startAt ?? left.start)?.getTime() ?? 0;
    const rightTime = asDate(right.startAt ?? right.start)?.getTime() ?? 0;
    return leftTime - rightTime;
  });
}

/** @param {Partial<import("./ui-types").UiBlock> | null | undefined} block */
export function scheduleBlockTitle(block) {
  const kind = scheduleBlockKind(block);
  if (kind === "busy") return "일정 중";
  if (kind === "buffer") return "여유 시간";
  return block?.displayTitle ?? block?.scheduleTitle ?? block?.questTitle ?? block?.taskTitle ?? block?.title ?? "집중 작업";
}

export const BLOCK_STATUS_CYCLE = ["planned", "in_progress", "completed", "deferred"];
/** @type {Record<string, string>} */
export const BLOCK_STATUS_LABELS = {
  planned: "미완료",
  in_progress: "진행 중",
  completed: "완료",
  deferred: "보류",
};

const OVERLAY_CARD_HEIGHT = 57;
const OVERLAY_CARD_GAP = 6;
const OVERLAY_PANEL_TOP_PADDING = 10;
const OVERLAY_TOOLBAR_HEIGHT = 60;
const OVERLAY_TOOLBAR_GAP = 6;
const OVERLAY_MANUAL_FORM_EXTRA_HEIGHT = 8;

/** @param {number} blockCount @param {boolean} [taskOpen] */
export function expandedOverlayHeight(blockCount, taskOpen = false) {
  const listHeight = blockCount
    ? blockCount * OVERLAY_CARD_HEIGHT + Math.max(0, blockCount - 1) * OVERLAY_CARD_GAP
    : 0;
  return Math.min(
    OVERLAY_EXPANDED_HEIGHT,
    OVERLAY_COLLAPSED_HEIGHT + OVERLAY_PANEL_TOP_PADDING + listHeight + OVERLAY_TOOLBAR_GAP + OVERLAY_TOOLBAR_HEIGHT
      + (taskOpen ? OVERLAY_MANUAL_FORM_EXTRA_HEIGHT : 0),
  );
}

/** @param {string | undefined} status */
export function blockStatusLabel(status) {
  return status && Object.hasOwn(BLOCK_STATUS_LABELS, status) ? BLOCK_STATUS_LABELS[status] : BLOCK_STATUS_LABELS.planned;
}

/** @param {string | undefined} status */
export function nextBlockStatus(status) {
  const current = BLOCK_STATUS_CYCLE.indexOf(status || "");
  return BLOCK_STATUS_CYCLE[(current + 1 + BLOCK_STATUS_CYCLE.length) % BLOCK_STATUS_CYCLE.length];
}
