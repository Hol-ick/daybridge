import assert from "node:assert/strict";
import test from "node:test";

import { buildRoutineCandidates, matchesRoutineDate } from "./routine-planner.js";

test("the daily default routine fills an otherwise empty day", () => {
  const routines = buildRoutineCandidates({ date: "2026-08-24", board: { quests: [] } });
  assert.deepEqual(routines.map((item) => [item.id, item.title, item.estimateMinutes, item.sourceKind, item.category]), [["routine-supplement", "영양제 먹기", 25, "routine", "health"]]);
  assert.deepEqual(buildRoutineCandidates({ date: "2026-08-23", board: { quests: [] } }).map((item) => item.title), ["영양제 먹기"]);
});

test("briefing work with the same title suppresses a duplicate routine", () => {
  const routines = buildRoutineCandidates({ date: "2026-08-24", board: { quests: [{ title: "영양제 먹기" }] } });
  assert.deepEqual(routines, []);
});

test("routine choices respect enabled state and their declared days", () => {
  const routines = buildRoutineCandidates({ date: "2026-08-23", board: { quests: [] }, routines: [{ id: "weekend", title: "리눅스 학습", estimateMinutes: 25, days: [0] }, { id: "disabled", title: "숨김", estimateMinutes: 25, days: [0], enabled: false }] });
  assert.deepEqual(routines.map((item) => item.title), ["리눅스 학습"]);
});

test("monthly_first_business schedules eNisis inspection coordination on the first business day of each month", () => {
  const enisisRoutine = {
    id: "enisis-monthly-check",
    title: "eNisis 정기점검 일정 조율",
    estimateMinutes: 25,
    frequency: /** @type {const} */ ("monthly_first_business"),
    days: [0, 1, 2, 3, 4, 5, 6],
    enabled: true,
  };
  // 2026-12-01 is Tuesday (first business day of Dec 2026) -> appears
  const dec1 = buildRoutineCandidates({ date: "2026-12-01", board: { quests: [] }, routines: [enisisRoutine] });
  assert.deepEqual(dec1.map((item) => item.title), ["eNisis 정기점검 일정 조율"]);
  // 2026-12-04 is Friday (mid-week) -> does not appear
  const dec4 = buildRoutineCandidates({ date: "2026-12-04", board: { quests: [] }, routines: [enisisRoutine] });
  assert.deepEqual(dec4, []);
  // 2026-11-01 is Sunday -> shifts automatically to Monday 2026-11-02
  assert.equal(matchesRoutineDate(enisisRoutine, "2026-11-01"), false);
  assert.equal(matchesRoutineDate(enisisRoutine, "2026-11-02"), true);
});

test("monthly_last_business, monthly_day with weekend shift, and quarterly schedules trigger on exact dates", () => {
  const expenseLastBiz = {
    id: "expense-month-end",
    title: "월말 경비처리",
    estimateMinutes: 50,
    frequency: /** @type {const} */ ("monthly_last_business"),
    days: [0, 1, 2, 3, 4, 5, 6],
  };
  // 2026-10-31 is Saturday -> last business day is Friday 2026-10-30
  assert.equal(matchesRoutineDate(expenseLastBiz, "2026-10-31"), false);
  assert.equal(matchesRoutineDate(expenseLastBiz, "2026-10-30"), true);

  const expense25th = {
    id: "expense-25th",
    title: "경비처리 자료 정리",
    estimateMinutes: 25,
    frequency: /** @type {const} */ ("monthly_day"),
    dayOfMonth: 25,
    weekendPolicy: /** @type {const} */ ("prev_friday"),
    days: [0, 1, 2, 3, 4, 5, 6],
  };
  // 2026-10-25 is Sunday -> prev_friday shifts to 2026-10-23
  assert.equal(matchesRoutineDate(expense25th, "2026-10-25"), false);
  assert.equal(matchesRoutineDate(expense25th, "2026-10-23"), true);

  const quarterlyAudit = {
    id: "quarterly-check",
    title: "분기 정기점검",
    estimateMinutes: 50,
    frequency: /** @type {const} */ ("quarterly"),
    intervalMonths: 3,
    anchorMonth: 1,
    days: [0, 1, 2, 3, 4, 5, 6],
  };
  // Oct 2026 (month 10 = anchor 1 + 9) first business day is Thu 2026-10-01; Nov 2026 is skipped
  assert.equal(matchesRoutineDate(quarterlyAudit, "2026-10-01"), true);
  assert.equal(matchesRoutineDate(quarterlyAudit, "2026-11-02"), false);
});

test("monthly_nth_weekday matches specific Nth weekday and last weekday of month", () => {
  const secondWednesday = {
    id: "monthly-2nd-wed",
    title: "월간 점검 회의",
    estimateMinutes: 50,
    frequency: /** @type {const} */ ("monthly_nth_weekday"),
    weekOfMonth: 2,
    weekday: 3, // Wednesday
    days: [0, 1, 2, 3, 4, 5, 6],
  };
  // Dec 2026 Wednesdays: 2 (1st), 9 (2nd), 16 (3rd), 23 (4th), 30 (5th/last)
  assert.equal(matchesRoutineDate(secondWednesday, "2026-12-02"), false);
  assert.equal(matchesRoutineDate(secondWednesday, "2026-12-09"), true);
  assert.equal(matchesRoutineDate(secondWednesday, "2026-12-16"), false);

  const lastFriday = {
    id: "monthly-last-fri",
    title: "월말 팀 회고",
    estimateMinutes: 50,
    frequency: /** @type {const} */ ("monthly_nth_weekday"),
    weekOfMonth: -1,
    weekday: 5, // Friday
    days: [0, 1, 2, 3, 4, 5, 6],
  };
  // Dec 2026 Fridays: 4, 11, 18, 25 (last)
  assert.equal(matchesRoutineDate(lastFriday, "2026-12-18"), false);
  assert.equal(matchesRoutineDate(lastFriday, "2026-12-25"), true);
  // Dec 2026 5th Wednesday as last Wednesday
  const lastWednesday = { ...lastFriday, id: "monthly-last-wed", weekday: 3 };
  assert.equal(matchesRoutineDate(lastWednesday, "2026-12-23"), false);
  assert.equal(matchesRoutineDate(lastWednesday, "2026-12-30"), true);
});

test("routine launchPath is preserved into task candidates", () => {
  const candidates = buildRoutineCandidates({
    date: "2026-12-10",
    board: { quests: [] },
    routines: [{
      id: "expense-sheet",
      title: "경비처리 작성",
      estimateMinutes: 25,
      frequency: /** @type {const} */ ("daily"),
      days: [0, 1, 2, 3, 4, 5, 6],
      launchPath: '"C:\\Work\\expense.xlsx"',
      enabled: true,
    }],
  });
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].launchPath, "C:\\Work\\expense.xlsx");
});
