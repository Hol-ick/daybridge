import styles from "./DailyDefaultsEditor.module.css";
import { useState } from "react";

const WEEKDAY_LABELS = ["일", "월", "화", "수", "목", "금", "토"];

/** @type {Array<{value: import("./types").RoutineFrequency, label: string}>} */
const FREQUENCY_OPTIONS = [
  { value: "daily", label: "매일" },
  { value: "weekly", label: "매주 요일" },
  { value: "monthly_first_business", label: "매월 첫 영업일 (월초)" },
  { value: "monthly_last_business", label: "매월 마지막 영업일 (월말)" },
  { value: "monthly_day", label: "매월 특정일" },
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

/** @param {{value?: import("./types").Routine[], onChange?: (routines: import("./types").Routine[]) => void, loading?: boolean}} props */
export default function DailyDefaultsEditor({ value = [], onChange, loading = false }) {
  const routines = Array.isArray(value) ? value : [];
  const [newTitle, setNewTitle] = useState("");
  const [newFrequency, setNewFrequency] = useState(/** @type {import("./types").RoutineFrequency} */ ("monthly_first_business"));

  const addRoutine = () => {
    const clean = newTitle.replace(/\s+/g, " ").trim().slice(0, 120);
    if (!clean || routines.some((item) => item.title.toLocaleLowerCase("ko-KR") === clean.toLocaleLowerCase("ko-KR"))) return;
    /** @type {import("./types").Routine} */
    const nextItem = {
      id: `routine-${Date.now()}`,
      title: clean,
      estimateMinutes: 25,
      days: newFrequency === "weekly" ? [1] : [0, 1, 2, 3, 4, 5, 6],
      frequency: newFrequency,
      dayOfMonth: 1,
      weekendPolicy: newFrequency === "monthly_day" ? "prev_friday" : "none",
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
    const exists = current.includes(day);
    const nextDays = exists ? current.filter((d) => d !== day) : [...current, day].sort((a, b) => a - b);
    if (!nextDays.length) return;
    onChange?.(updateItem(routines, item.id, { days: nextDays }));
  };

  return (
    <section className={styles.editor} aria-labelledby="daily-defaults-title">
      <header className={styles.heading}>
        <div>
          <strong id="daily-defaults-title">반복 일정 · 주기 스케줄러</strong>
          <small>매일·매주·월초·월말·분기 작업을 해당 날짜에 자동 추가합니다.</small>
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
                      }));
                    }}
                  >
                    {FREQUENCY_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                  </select>
                  {freq === "weekly" ? (
                    <div className={styles.weekdays} role="group" aria-label={`${item.title} 요일 선택`}>
                      {WEEKDAY_LABELS.map((label, dayIndex) => {
                        const active = (item.days || []).includes(dayIndex);
                        return (
                          <button
                            key={label}
                            type="button"
                            className={[styles.dayBtn, active ? styles.dayBtnActive : ""].filter(Boolean).join(" ")}
                            aria-pressed={active}
                            onClick={() => toggleWeekday(item, dayIndex)}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                  {freq === "monthly_day" ? (
                    <div className={styles.monthlyDetail}>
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
              </div>
            );
          })}
        </div>
      ) : <span className="memo-sr-only">반복 일정 없음</span>}
      <div className={styles.addRow}>
        <input
          value={newTitle}
          placeholder="예: eNisis 정기점검 일정 조율"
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
    </section>
  );
}
