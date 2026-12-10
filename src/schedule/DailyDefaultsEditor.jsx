import styles from "./DailyDefaultsEditor.module.css";
import { useState } from "react";

const WEEKDAY_OPTIONS = [
  { day: 1, short: "월", full: "월요일" },
  { day: 2, short: "화", full: "화요일" },
  { day: 3, short: "수", full: "수요일" },
  { day: 4, short: "목", full: "목요일" },
  { day: 5, short: "금", full: "금요일" },
  { day: 6, short: "토", full: "토요일" },
  { day: 0, short: "일", full: "일요일" },
];

const WEEK_OF_MONTH_OPTIONS = [
  { value: 1, label: "첫째 주" },
  { value: 2, label: "둘째 주" },
  { value: 3, label: "셋째 주" },
  { value: 4, label: "넷째 주" },
  { value: -1, label: "마지막 주" },
];

/** @type {Array<{value: import("./types").RoutineFrequency, label: string}>} */
const FREQUENCY_OPTIONS = [
  { value: "daily", label: "매일" },
  { value: "weekly", label: "매주" },
  { value: "monthly_nth_weekday", label: "매월 주차·요일" },
  { value: "monthly_day", label: "매월 날짜" },
  { value: "monthly_first_business", label: "매월 첫 영업일" },
  { value: "monthly_last_business", label: "매월 마지막 영업일" },
  { value: "quarterly", label: "분기 첫 영업일" },
];

/** @type {Array<{value: import("./types").WeekendPolicy, label: string}>} */
const WEEKEND_POLICY_OPTIONS = [
  { value: "none", label: "주말 그대로" },
  { value: "prev_friday", label: "주말→금요일" },
  { value: "next_monday", label: "주말→월요일" },
];

/** @param {import("./types").Routine} item @returns {import("./types").RoutineFrequency} */
function resolveFrequency(item) {
  if (item.frequency) return item.frequency;
  return Array.isArray(item.days) && item.days.length < 7 ? "weekly" : "daily";
}

/** @param {import("./types").Routine[]} items @param {string} id @param {Partial<import("./types").Routine>} patch */
function updateItem(items, id, patch) {
  return items.map((item) => item.id === id ? { ...item, ...patch } : item);
}

/** @param {number[]} current @param {number} day */
function nextToggledWeekdays(current, day) {
  const exists = current.includes(day);
  const nextDays = exists ? current.filter((d) => d !== day) : [...current, day].sort((a, b) => a - b);
  return nextDays.length ? nextDays : current;
}

/** @param {{value?: import("./types").Routine[], onChange?: (routines: import("./types").Routine[]) => void, loading?: boolean}} props */
export default function DailyDefaultsEditor({ value = [], onChange, loading = false }) {
  const routines = Array.isArray(value) ? value : [];
  const [newTitle, setNewTitle] = useState("");
  const [newFrequency, setNewFrequency] = useState(/** @type {import("./types").RoutineFrequency} */ ("weekly"));
  const [newDays, setNewDays] = useState(/** @type {number[]} */ ([1]));
  const [newWeekOfMonth, setNewWeekOfMonth] = useState(1);
  const [newWeekday, setNewWeekday] = useState(1);
  const [newDayOfMonth, setNewDayOfMonth] = useState(1);
  const [newWeekendPolicy, setNewWeekendPolicy] = useState(/** @type {import("./types").WeekendPolicy} */ ("prev_friday"));

  const addRoutine = () => {
    const clean = newTitle.replace(/\s+/g, " ").trim().slice(0, 120);
    if (!clean || routines.some((item) => item.title.toLocaleLowerCase("ko-KR") === clean.toLocaleLowerCase("ko-KR"))) return;
    /** @type {import("./types").Routine} */
    const nextItem = {
      id: `routine-${Date.now()}`,
      title: clean,
      estimateMinutes: 25,
      days: newFrequency === "weekly" ? [...newDays] : [0, 1, 2, 3, 4, 5, 6],
      frequency: newFrequency,
      dayOfMonth: newFrequency === "monthly_day" ? newDayOfMonth : 1,
      weekOfMonth: newFrequency === "monthly_nth_weekday" ? newWeekOfMonth : 1,
      weekday: newFrequency === "monthly_nth_weekday" ? newWeekday : 1,
      weekendPolicy: newFrequency === "monthly_day" ? newWeekendPolicy : "none",
      intervalMonths: 3,
      anchorMonth: 1,
      enabled: true,
    };
    onChange?.([...routines, nextItem]);
    setNewTitle("");
  };

  /** @param {import("./types").Routine} item @param {number} day */
  const toggleWeekday = (item, day) => {
    const current = Array.isArray(item.days) ? item.days : [];
    const nextDays = nextToggledWeekdays(current, day);
    if (nextDays === current) return;
    onChange?.(updateItem(routines, item.id, { days: nextDays }));
  };

  return (
    <section className={styles.editor} aria-labelledby="daily-defaults-title">
      <header className={styles.heading}>
        <div>
          <strong id="daily-defaults-title">반복 일정 · 주기 스케줄러</strong>
          <small>매일·매주·매월(주차·요일, 날짜, 영업일)·분기 작업을 해당 날짜에 자동 추가합니다.</small>
        </div>
      </header>
      {loading ? <p className={styles.empty}>기본 일정을 불러오는 중…</p> : routines.length ? (
        <div className={styles.list}>
          {routines.map((item) => {
            const freq = resolveFrequency(item);
            return (
              <div className={[styles.itemCard, item.enabled === false ? styles.disabled : ""].filter(Boolean).join(" ")} key={item.id}>
                <div className={styles.item}>
                  <button
                    type="button"
                    className={styles.toggle}
                    aria-pressed={item.enabled !== false}
                    aria-label={`${item.title} 자동 추가`}
                    onClick={() => onChange?.(updateItem(routines, item.id, { enabled: item.enabled === false }))}
                  >
                    {item.enabled === false ? "꺼짐" : "켜짐"}
                  </button>
                  <input
                    value={item.title}
                    aria-label={`${item.title} 기본 일정 제목`}
                    onChange={(event) => onChange?.(updateItem(routines, item.id, { title: event.target.value.slice(0, 120) }))}
                  />
                  <button type="button" className={styles.remove} aria-label={`${item.title} 삭제`} onClick={() => onChange?.(routines.filter((entry) => entry.id !== item.id))}>×</button>
                </div>
                <div className={styles.scheduleRow}>
                  <select
                    className={styles.select}
                    aria-label={`${item.title} 반복 주기`}
                    value={freq}
                    onChange={(event) => {
                      const nextFreq = /** @type {import("./types").RoutineFrequency} */ (event.target.value);
                      onChange?.(updateItem(routines, item.id, {
                        frequency: nextFreq,
                        days: nextFreq === "daily" ? [0, 1, 2, 3, 4, 5, 6] : (nextFreq === "weekly" && (!item.days?.length || item.days.length === 7) ? [1] : item.days),
                        weekOfMonth: item.weekOfMonth ?? 1,
                        weekday: item.weekday ?? 1,
                      }));
                    }}
                  >
                    {FREQUENCY_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                  </select>
                  {freq === "weekly" ? (
                    <div className={styles.weekdays} role="group" aria-label={`${item.title} 요일 선택`}>
                      {WEEKDAY_OPTIONS.map(({ day, short }) => {
                        const active = (item.days || []).includes(day);
                        return (
                          <button
                            key={day}
                            type="button"
                            className={[styles.dayBtn, active ? styles.dayBtnActive : ""].filter(Boolean).join(" ")}
                            aria-pressed={active}
                            onClick={() => toggleWeekday(item, day)}
                          >
                            {short}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                  {freq === "monthly_nth_weekday" ? (
                    <div className={styles.inlineDetail}>
                      <select
                        className={styles.select}
                        aria-label={`${item.title} 반복 주차`}
                        value={item.weekOfMonth ?? 1}
                        onChange={(event) => onChange?.(updateItem(routines, item.id, { weekOfMonth: Number(event.target.value) }))}
                      >
                        {WEEK_OF_MONTH_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                      </select>
                      <select
                        className={styles.select}
                        aria-label={`${item.title} 반복 요일`}
                        value={item.weekday ?? 1}
                        onChange={(event) => onChange?.(updateItem(routines, item.id, { weekday: Number(event.target.value) }))}
                      >
                        {WEEKDAY_OPTIONS.map((opt) => <option key={opt.day} value={opt.day}>{opt.full}</option>)}
                      </select>
                    </div>
                  ) : null}
                  {freq === "monthly_day" ? (
                    <div className={styles.inlineDetail}>
                      <input
                        type="number"
                        min="1"
                        max="31"
                        className={styles.dayInput}
                        aria-label={`${item.title} 매월 날짜`}
                        value={item.dayOfMonth ?? 1}
                        onChange={(event) => {
                          const n = Math.min(31, Math.max(1, Number(event.target.value) || 1));
                          onChange?.(updateItem(routines, item.id, { dayOfMonth: n }));
                        }}
                      />
                      <span className={styles.unit}>일</span>
                      <select
                        className={styles.select}
                        aria-label={`${item.title} 주말 보정`}
                        value={item.weekendPolicy || "none"}
                        onChange={(event) => onChange?.(updateItem(routines, item.id, { weekendPolicy: /** @type {import("./types").WeekendPolicy} */ (event.target.value) }))}
                      >
                        {WEEKEND_POLICY_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                      </select>
                    </div>
                  ) : null}
                </div>
                <div className={styles.pathRow}>
                  <input
                    className={styles.pathInput}
                    value={item.launchPath || ""}
                    placeholder="우클릭 시 열 파일·폴더 경로 (선택, 예: C:\...\문서.xlsx)"
                    aria-label={`${item.title} 실행 파일 경로`}
                    onChange={(event) => onChange?.(updateItem(routines, item.id, { launchPath: event.target.value.slice(0, 500) }))}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : <span className="memo-sr-only">반복 일정 없음</span>}
      <div className={styles.addForm}>
        <div className={styles.addRow}>
          <input
            value={newTitle}
            placeholder="예: 월간 정기점검 회의"
            onChange={(event) => setNewTitle(event.target.value.slice(0, 120))}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addRoutine(); } }}
            aria-label="새 반복 일정 제목"
            disabled={loading}
          />
          <select
            className={styles.select}
            aria-label="새 반복 일정 주기"
            value={newFrequency}
            onChange={(event) => setNewFrequency(/** @type {import("./types").RoutineFrequency} */ (event.target.value))}
            disabled={loading}
          >
            {FREQUENCY_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
          </select>
          <button type="button" className={styles.add} onClick={addRoutine} disabled={loading || !newTitle.trim()}>＋ 추가</button>
        </div>
        {newFrequency === "weekly" ? (
          <div className={styles.addDetail}>
            <span className={styles.detailLabel}>매주</span>
            <div className={styles.weekdays} role="group" aria-label="새 반복 일정 요일 선택">
              {WEEKDAY_OPTIONS.map(({ day, short }) => {
                const active = newDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    className={[styles.dayBtn, active ? styles.dayBtnActive : ""].filter(Boolean).join(" ")}
                    aria-pressed={active}
                    disabled={loading}
                    onClick={() => setNewDays((prev) => nextToggledWeekdays(prev, day))}
                  >
                    {short}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
        {newFrequency === "monthly_nth_weekday" ? (
          <div className={styles.addDetail}>
            <span className={styles.detailLabel}>매월</span>
            <div className={styles.inlineDetail}>
              <select
                className={styles.select}
                aria-label="새 반복 일정 주차"
                value={newWeekOfMonth}
                disabled={loading}
                onChange={(event) => setNewWeekOfMonth(Number(event.target.value))}
              >
                {WEEK_OF_MONTH_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
              <select
                className={styles.select}
                aria-label="새 반복 일정 요일"
                value={newWeekday}
                disabled={loading}
                onChange={(event) => setNewWeekday(Number(event.target.value))}
              >
                {WEEKDAY_OPTIONS.map((opt) => <option key={opt.day} value={opt.day}>{opt.full}</option>)}
              </select>
            </div>
          </div>
        ) : null}
        {newFrequency === "monthly_day" ? (
          <div className={styles.addDetail}>
            <span className={styles.detailLabel}>매월</span>
            <div className={styles.inlineDetail}>
              <input
                type="number"
                min="1"
                max="31"
                className={styles.dayInput}
                aria-label="새 반복 일정 매월 날짜"
                value={newDayOfMonth}
                disabled={loading}
                onChange={(event) => setNewDayOfMonth(Math.min(31, Math.max(1, Number(event.target.value) || 1)))}
              />
              <span className={styles.unit}>일</span>
              <select
                className={styles.select}
                aria-label="새 반복 일정 주말 보정"
                value={newWeekendPolicy}
                disabled={loading}
                onChange={(event) => setNewWeekendPolicy(/** @type {import("./types").WeekendPolicy} */ (event.target.value))}
              >
                {WEEKEND_POLICY_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
