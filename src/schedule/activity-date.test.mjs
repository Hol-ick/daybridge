import test from "node:test";
import assert from "node:assert/strict";
import { resolveActivityDate, kstDate, millisecondsUntilNextActivityDate } from "./activity-date.js";

test("today view ignores a persisted board from an earlier date", () => {
  assert.equal(resolveActivityDate({ activityDate: "2026-08-25" }, "2026-08-27"), "2026-08-27");
});

test("today view keeps today's board date", () => {
  assert.equal(resolveActivityDate({ activityDate: "2026-08-27" }, "2026-08-27"), "2026-08-27");
});

test("today view falls back to the supplied current date when the board is absent", () => {
  assert.equal(resolveActivityDate(null, "2026-08-27"), "2026-08-27");
});

test("KST midnight changes the activity date without changing the host clock", () => {
  const before=new Date("2026-11-13T23:59:59+09:00");
  const after=new Date("2026-11-14T00:00:00+09:00");
  assert.equal(kstDate(before),"2026-11-13");
  assert.equal(kstDate(after),"2026-11-14");
  assert.equal(millisecondsUntilNextActivityDate(before),1000);
  assert.equal(millisecondsUntilNextActivityDate(after),86_400_000);
});
