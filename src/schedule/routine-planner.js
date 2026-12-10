/**
 * Recurring task scheduler for Daybridge.
 * Supports daily, weekly (selected weekdays), monthly (specific day / first business day / last business day),
 * and quarterly (first business day of every N months) schedules with optional weekend adjustment.
 */
export const DEFAULT_ROUTINES = Object.freeze([
  Object.freeze({ id: "supplement", title: "영양제 먹기", estimateMinutes: 25, days: [0, 1, 2, 3, 4, 5, 6], frequency: "daily", category: "health" }),
]);

const VALID_FREQUENCIES = new Set([
  "daily",
  "weekly",
  "monthly_day",
  "monthly_nth_weekday",
  "monthly_first_business",
  "monthly_last_business",
  "quarterly",
]);
const VALID_WEEKEND_POLICIES = new Set(["none", "prev_friday", "next_monday"]);
const VALID_WEEK_OF_MONTH = new Set([1, 2, 3, 4, -1]);

/** @param {string} date */
function parseDateParts(date) {
  const [year, month, day] = date.split("-").map(Number);
  return { year, month, day };
}

/** @param {number} year @param {number} month @param {number} day */
function formatDateParts(year, month, day) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** @param {number} year @param {number} month */
function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** @param {string} date */
function weekday(date) {
  return new Date(`${date}T12:00:00+09:00`).getUTCDay();
}

/** @param {string} date @param {number} deltaDays */
function shiftDate(date, deltaDays) {
  const { year, month, day } = parseDateParts(date);
  const moved = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatDateParts(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate());
}

/** @param {number} year @param {number} month */
function firstBusinessDayOfMonth(year, month) {
  for (let day = 1; day <= 7; day += 1) {
    const candidate = formatDateParts(year, month, day);
    const wd = weekday(candidate);
    if (wd >= 1 && wd <= 5) return candidate;
  }
  return formatDateParts(year, month, 1);
}

/** @param {number} year @param {number} month */
function lastBusinessDayOfMonth(year, month) {
  const last = daysInMonth(year, month);
  for (let day = last; day >= Math.max(1, last - 6); day -= 1) {
    const candidate = formatDateParts(year, month, day);
    const wd = weekday(candidate);
    if (wd >= 1 && wd <= 5) return candidate;
  }
  return formatDateParts(year, month, last);
}

/** @param {string} date @param {import("./types").WeekendPolicy} policy */
function applyWeekendPolicy(date, policy) {
  const wd = weekday(date);
  if (wd >= 1 && wd <= 5 || policy === "none") return date;
  if (policy === "prev_friday") return shiftDate(date, wd === 6 ? -1 : -2);
  if (policy === "next_monday") return shiftDate(date, wd === 6 ? 2 : 1);
  return date;
}

/** @param {number} year @param {number} month @param {number} dayOfMonth @param {import("./types").WeekendPolicy} policy */
function resolveMonthlyTargetDate(year, month, dayOfMonth, policy) {
  const clamped = Math.min(Math.max(1, dayOfMonth), daysInMonth(year, month));
  return applyWeekendPolicy(formatDateParts(year, month, clamped), policy);
}

/** @param {unknown} value @param {number} [limit] */
function clean(value, limit = 100) { return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit); }
/** @param {unknown} value */
function validMinutes(value) { const minutes = Number(value); return Number.isInteger(minutes) && (minutes === 25 || minutes === 50) ? minutes : null; }

/** @param {Partial<import("./types").Routine>} raw @param {number} index */
function normalizeRoutine(raw, index) {
  const id = clean(raw?.id || `routine-${index + 1}`, 80).toLowerCase().replace(/[^a-z0-9가-힣]+/g, "-").replace(/^-|-$/g, "");
  const title = clean(raw?.title, 120);
  const estimateMinutes = validMinutes(raw?.estimateMinutes ?? raw?.durationMinutes);
  const days = [...new Set((Array.isArray(raw?.days) ? raw.days : [0, 1, 2, 3, 4, 5, 6]).map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))];
  const rawFreq = typeof raw?.frequency === "string" && VALID_FREQUENCIES.has(raw.frequency) ? raw.frequency : null;
  /** @type {import("./types").RoutineFrequency} */
  const frequency = /** @type {import("./types").RoutineFrequency} */ (
    rawFreq || (days.length === 7 ? "daily" : "weekly")
  );
  const rawDay = Number(raw?.dayOfMonth);
  const dayOfMonth = Number.isInteger(rawDay) && rawDay >= 1 && rawDay <= 31 ? rawDay : 1;
  const rawWeekOfMonth = Number(raw?.weekOfMonth);
  const weekOfMonth = VALID_WEEK_OF_MONTH.has(rawWeekOfMonth) ? rawWeekOfMonth : 1;
  const rawWeekday = Number(raw?.weekday);
  const targetWeekday = Number.isInteger(rawWeekday) && rawWeekday >= 0 && rawWeekday <= 6 ? rawWeekday : 1;
  /** @type {import("./types").WeekendPolicy} */
  const weekendPolicy = /** @type {import("./types").WeekendPolicy} */ (
    typeof raw?.weekendPolicy === "string" && VALID_WEEKEND_POLICIES.has(raw.weekendPolicy) ? raw.weekendPolicy : "none"
  );
  const rawInterval = Number(raw?.intervalMonths);
  const intervalMonths = Number.isInteger(rawInterval) && rawInterval >= 1 && rawInterval <= 12 ? rawInterval : 3;
  const rawAnchor = Number(raw?.anchorMonth);
  const anchorMonth = Number.isInteger(rawAnchor) && rawAnchor >= 1 && rawAnchor <= 12 ? rawAnchor : 1;

  const rawLaunchPath = typeof raw?.launchPath === "string"
    ? raw.launchPath.trim().replace(/^"+|"+$/g, "").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 500)
    : "";

  if (!id || !title || !estimateMinutes || raw?.enabled === false) return null;
  if ((frequency === "daily" || frequency === "weekly") && !days.length) return null;

  return {
    id: `routine-${id}`,
    title,
    estimateMinutes,
    remainingMinutes: estimateMinutes,
    priority: /** @type {const} */ ("could"),
    state: /** @type {const} */ ("ready"),
    dependsOn: [],
    execution: /** @type {const} */ ("independent"),
    sourceRefs: [],
    sourceKind: /** @type {const} */ ("routine"),
    category: clean(raw?.category || "routine", 40),
    ...(rawLaunchPath ? { launchPath: rawLaunchPath } : {}),
    days,
    frequency,
    dayOfMonth,
    weekOfMonth,
    weekday: targetWeekday,
    weekendPolicy,
    intervalMonths,
    anchorMonth,
  };
}

/**
 * Checks whether a normalized routine should appear on a given YYYY-MM-DD date.
 * @param {Partial<import("./types").Routine>} routine
 * @param {string} date
 */
export function matchesRoutineDate(routine, date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const normalized = normalizeRoutine(routine, 0);
  if (!normalized) return false;
  const { year, month } = parseDateParts(date);

  if (normalized.frequency === "daily") return normalized.days.includes(weekday(date));
  if (normalized.frequency === "weekly") return normalized.days.includes(weekday(date));
  if (normalized.frequency === "monthly_first_business") {
    return date === firstBusinessDayOfMonth(year, month);
  }
  if (normalized.frequency === "monthly_last_business") {
    return date === lastBusinessDayOfMonth(year, month);
  }
  if (normalized.frequency === "monthly_nth_weekday") {
    if (weekday(date) !== normalized.weekday) return false;
    const { day } = parseDateParts(date);
    if (normalized.weekOfMonth === -1) {
      return day + 7 > daysInMonth(year, month);
    }
    return Math.floor((day - 1) / 7) + 1 === normalized.weekOfMonth;
  }
  if (normalized.frequency === "monthly_day") {
    // Check current, previous, and next month to handle weekend shifts crossing month boundaries.
    const months = [
      month === 1 ? { y: year - 1, m: 12 } : { y: year, m: month - 1 },
      { y: year, m: month },
      month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 },
    ];
    return months.some(({ y, m }) => resolveMonthlyTargetDate(y, m, normalized.dayOfMonth, normalized.weekendPolicy) === date);
  }
  if (normalized.frequency === "quarterly") {
    const offset = ((month - normalized.anchorMonth) % normalized.intervalMonths + normalized.intervalMonths) % normalized.intervalMonths;
    if (offset !== 0) return false;
    return date === firstBusinessDayOfMonth(year, month);
  }
  return false;
}

/** Turns the briefing board plus personal routine defaults into optional task candidates. */
/** @param {{date?: string, board?: {quests?: Array<{title?: string}>}, routines?: readonly Partial<import("./types").Routine>[]}} [options] */
export function buildRoutineCandidates({ date, board, routines = DEFAULT_ROUTINES } = {}) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new TypeError("Routine planning needs a YYYY-MM-DD date");
  const titles = new Set((Array.isArray(board?.quests) ? board.quests : []).map((quest) => clean(quest?.title).toLowerCase()).filter(Boolean));
  const selected = (Array.isArray(routines) ? routines : []).map(normalizeRoutine).filter(routine => routine !== null)
    .filter((routine) => matchesRoutineDate(routine, date))
    .filter((routine) => !titles.has(routine.title.toLowerCase()));
  // Allow periodic business routines alongside daily defaults without silent truncation.
  return selected.slice(0, 10).map(({ days, frequency, dayOfMonth, weekOfMonth, weekday: _weekday, weekendPolicy, intervalMonths, anchorMonth, ...candidate }) => candidate);
}
