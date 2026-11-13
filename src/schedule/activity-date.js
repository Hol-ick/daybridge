const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const KST_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" });

/** @param {Date} [now] */
export function kstDate(now = new Date()) { return KST_DATE.format(now); }

/** @param {Date} [now] */
export function millisecondsUntilNextActivityDate(now = new Date()) {
  return Date.parse(`${kstDate(now)}T00:00:00+09:00`) + 86_400_000 - now.getTime();
}

/**
 * The overlay is a today view. A persisted board can be yesterday's board
 * when the bridge was unavailable during startup, so never let that stale
 * value decide which schedule the widget requests.
 */
/** @param {{activityDate?: string} | null | undefined} board @param {string} today */
export function resolveActivityDate(board, today) {
  if (!DATE_PATTERN.test(today)) return today;
  return board?.activityDate === today ? board.activityDate : today;
}
