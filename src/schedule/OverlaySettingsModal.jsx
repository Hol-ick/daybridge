import { useEffect, useState } from "react";
import { openDaybridgeDataDirectory } from "../desktopWindow.js";
import styles from "./NowFocusOverlay.module.css";
import DailyDefaultsEditor from "./DailyDefaultsEditor.jsx";
import { DEFAULT_MEALS } from "./settings-contract.js";
import CloseButton from "../appearance/CloseButton.jsx";
import PalettePicker from "../appearance/PalettePicker.jsx";
import { loadRecoveryPreferences } from "../overlay-recovery/preferences.mjs";

/** @type {Record<import("./types").MealKey, string>} */
const MEAL_LABELS = { breakfast: "아침", lunch: "점심", dinner: "저녁" };

/** @param {import("./ui-types").SettingsProps} props */
export function OverlaySettingsModal({ privateMode, hoverFade = true, fadeHoldMinutes = 10, onClose, showCloseButton = true, onSubmit, onRefreshWidget, refreshingWidget, dailyDefaults, onDailyDefaultsChange, dailyDefaultsLoading, scheduleSettings, onScheduleSettingsChange, scheduleSettingsLoading, appearance, onAppearanceChange, storageDirectory, onStorageDirectoryChange, storageDirectoryLoading, notice = "" }) {
  /** @type {import("./ui-types").SettingsDraft} */
  const settings = scheduleSettings || { dayStart: "", dayEnd: "", timeConfigured: false, breaks: [], meals: DEFAULT_MEALS };
  const meals = settings.meals || { breakfast: {...DEFAULT_MEALS.breakfast, enabled: false}, lunch: {...DEFAULT_MEALS.lunch, enabled: false}, dinner: {...DEFAULT_MEALS.dinner, enabled: false} };
  const [activeTab, setActiveTab] = useState("schedule");
  const [privateDraft, setPrivateDraft] = useState(privateMode === true);
  useEffect(() => setPrivateDraft(privateMode === true), [privateMode]);
  const [hoverFadeDraft, setHoverFadeDraft] = useState(hoverFade !== false);
  useEffect(() => setHoverFadeDraft(hoverFade !== false), [hoverFade]);
  const [fadeHoldMinutesDraft, setFadeHoldMinutesDraft] = useState(String(fadeHoldMinutes || 10));
  useEffect(() => setFadeHoldMinutesDraft(String(fadeHoldMinutes || 10)), [fadeHoldMinutes]);
  const [recovery, setRecovery] = useState(/** @type {{enabled: boolean, delaySeconds: string, hideOutsideWorkHours: boolean, workStart: string, workEnd: string} | null} */ (null));
  const [recoveryError, setRecoveryError] = useState("");
  useEffect(() => {
    let alive = true;
    void loadRecoveryPreferences().then(value => { if (alive) setRecovery({...value, delaySeconds: String(value.delaySeconds)}); })
      .catch(error => { if (alive) setRecoveryError(String(error)); });
    return () => { alive = false; };
  }, []);
  const [closing, setClosing] = useState(false);
  const requestClose = () => { if (closing) return; setClosing(true); window.setTimeout(() => onClose?.(), 180); };
  const updateSettings = (/** @type {Partial<import("./ui-types").SettingsDraft>} */ patch) => onScheduleSettingsChange?.({ ...settings, ...patch });
  const updateMeal = (/** @type {import("./types").MealKey} */ key, /** @type {Partial<import("./types").Meal>} */ patch) => {
    const nextMeals = { ...meals, [key]: { ...meals[key], ...patch } };
    updateSettings({ meals: nextMeals, breaks: Object.values(nextMeals).filter((item) => item.enabled).map(({ start, end, label }) => ({ start, end, label })) });
  };
  const timeConfigured = settings.timeConfigured === true;
  const effectiveWorkStart = (timeConfigured && settings.dayStart) || recovery?.workStart || "09:00";
  const effectiveWorkEnd = (timeConfigured && settings.dayEnd) || recovery?.workEnd || "18:00";
  return (
    <div className={`${styles.settingsModal} ${closing ? styles.settingsModalClosing : ""}`} role="dialog" aria-modal={showCloseButton} aria-label="위젯 설정" data-testid="now-focus-overlay-settings-modal" data-tauri-drag-region="false">
      <form className={styles.settingsForm} onSubmit={onSubmit} data-testid="now-focus-overlay-settings-sheet">
        {recovery ? <>
          <input type="hidden" name="overlayRecoveryEnabled" value={String(recovery.enabled)}/>
          <input type="hidden" name="overlayRecoveryDelaySeconds" value={recovery.delaySeconds}/>
          <input type="hidden" name="overlayHideOutsideWorkHours" value={String(recovery.hideOutsideWorkHours)}/>
          <input type="hidden" name="overlayWorkStart" value={effectiveWorkStart}/>
          <input type="hidden" name="overlayWorkEnd" value={effectiveWorkEnd}/>
        </> : null}
        <header className={styles.settingsHeader} data-tauri-drag-region="true">
          <div>
            <strong>설정</strong>
          </div>
          {showCloseButton ? <CloseButton label="설정 닫기" onClick={requestClose}/> : null}
        </header>
        {activeTab !== "display" ? <>
          <input type="hidden" name="privateOverlay" value={privateDraft ? "on" : ""} />
          <input type="hidden" name="hoverFadeOverlay" value={hoverFadeDraft ? "on" : ""} />
          <input type="hidden" name="fadeHoldMinutes" value={fadeHoldMinutesDraft} />
        </> : null}
        <div className={styles.settingsLayout}>
          <nav className={styles.settingsNav} aria-label="설정 메뉴">
            <button type="button" className={activeTab === "schedule" ? styles.settingsNavActive : styles.settingsNavButton} aria-current={activeTab === "schedule" ? "page" : undefined} onClick={() => setActiveTab("schedule")}>시간표</button>
            <button type="button" className={activeTab === "display" ? styles.settingsNavActive : styles.settingsNavButton} aria-current={activeTab === "display" ? "page" : undefined} onClick={() => setActiveTab("display")}>화면</button>
            <button type="button" className={activeTab === "defaults" ? styles.settingsNavActive : styles.settingsNavButton} aria-current={activeTab === "defaults" ? "page" : undefined} onClick={() => setActiveTab("defaults")}>반복 일정</button>
          </nav>
          <main className={styles.settingsContent}>
            {activeTab === "schedule" ? <>
              <section className={styles.settingsSection} aria-label="근무 시간">
                <label className={styles.settingsCheckbox}>
                  <span><strong>시간표 사용</strong><small>출근·퇴근 시간을 설정해 50분 단위 블록으로 배치합니다.</small></span>
                  <input className={styles.settingsToggleInput} type="checkbox" checked={timeConfigured} onChange={(event) => updateSettings({ timeConfigured: event.target.checked, dayStart: event.target.checked ? (settings.dayStart || "09:00") : "", dayEnd: event.target.checked ? (settings.dayEnd || "18:00") : "" })} />
                  <span className={styles.settingsToggleTrack} aria-hidden="true" />
                </label>
                {timeConfigured ? <div className={styles.settingsSubGroup}><div className={styles.settingsRow}>
                  <label className={styles.settingsField}><span>출근</span><input type="time" disabled={!timeConfigured} value={settings.dayStart ?? "09:00"} onChange={(event) => updateSettings({ dayStart: event.target.value })} /></label>
                  <label className={styles.settingsField}><span>퇴근</span><input type="time" disabled={!timeConfigured} value={settings.dayEnd ?? "18:00"} onChange={(event) => updateSettings({ dayEnd: event.target.value })} /></label>
                </div>
                <label className={`${styles.settingsField} ${styles.settingsInterval}`}><span>작업 사이 간격</span><span className={styles.intervalValue}><input type="number" min="0" max="30" step="1" value={settings.bufferMinutes ?? 10} onChange={(event) => updateSettings({ bufferMinutes: event.target.value })} disabled={scheduleSettingsLoading} /><span>분</span></span></label></div> : null}
              </section>
              <section className={styles.settingsSection} aria-label="식사 시간">
                <span className={styles.settingsSectionLabel}>식사 시간</span>
                {!settings.meals && settings.breaks?.length ? <span className="memo-sr-only">휴식: {settings.breaks.map(item => `${item.label} ${item.start}–${item.end}`).join(", ")}</span> : null}
                {(/** @type {import("./types").MealKey[]} */ (Object.keys(DEFAULT_MEALS))).map((key) => <div className={styles.mealSettingRow} key={key}>
                  <label className={styles.settingsCheckbox}><span><strong>{MEAL_LABELS[key]}</strong></span><input className={styles.settingsToggleInput} type="checkbox" checked={meals[key].enabled === true} onChange={(event) => updateMeal(key, { enabled: event.target.checked })} /><span className={styles.settingsToggleTrack} aria-hidden="true" /></label>
                  {meals[key].enabled ? <div className={styles.settingsRow}><label className={styles.settingsField}><span>시작</span><input type="time" value={meals[key].start ?? DEFAULT_MEALS[key].start} onChange={(event) => updateMeal(key, { start: event.target.value })} /></label><label className={styles.settingsField}><span>종료</span><input type="time" value={meals[key].end ?? DEFAULT_MEALS[key].end} onChange={(event) => updateMeal(key, { end: event.target.value })} /></label></div> : null}
                </div>)}
              </section>
            </> : null}
            {activeTab === "display" ? <>
              <section className={styles.settingsSection} aria-label="표시 옵션">
                <label className={styles.settingsCheckbox}>
                  <span><strong>위젯에서 작업명 숨기기</strong><small>화면 공유나 자리 비움 시 작업 제목 대신 ‘집중 시간’으로 표시합니다.</small></span>
                  <input className={styles.settingsToggleInput} name="privateOverlay" type="checkbox" checked={privateDraft} onChange={event=>setPrivateDraft(event.target.checked)} />
                  <span className={styles.settingsToggleTrack} aria-hidden="true" />
                </label>
                <label className={styles.settingsCheckbox}>
                  <span><strong>마우스 올리면 반투명</strong><small>접힌 위젯에 마우스를 올리면 부드럽게 투명해져 뒤 화면을 볼 수 있습니다.</small></span>
                  <input className={styles.settingsToggleInput} name="hoverFadeOverlay" type="checkbox" checked={hoverFadeDraft} onChange={event=>setHoverFadeDraft(event.target.checked)} />
                  <span className={styles.settingsToggleTrack} aria-hidden="true" />
                </label>
                <div className={styles.settingsSubRow}>
                  <label className={`${styles.settingsField} ${styles.settingsInterval}`}>
                    <span>단축키(Ctrl+Alt+D) 반투명 유지</span>
                    <span className={styles.intervalValue}>
                      <input type="number" name="fadeHoldMinutes" min="1" max="180" step="1" required value={fadeHoldMinutesDraft} onChange={event=>setFadeHoldMinutesDraft(event.target.value)} />
                      <span>분</span>
                    </span>
                  </label>
                </div>
                {recovery ? <label className={styles.settingsCheckbox}>
                  <span><strong>업무 외 시간 위젯 숨기기</strong><small>평일 {effectiveWorkStart}–{effectiveWorkEnd} 외·주말에 숨깁니다. 트레이에서 다시 열 수 있어요.</small></span>
                  <input className={styles.settingsToggleInput} type="checkbox" checked={recovery.hideOutsideWorkHours} onChange={event=>setRecovery({...recovery,hideOutsideWorkHours:event.target.checked})} />
                  <span className={styles.settingsToggleTrack} aria-hidden="true" />
                </label> : null}
              </section>
              <section className={styles.settingsSection} aria-label="위젯 자동 복구">
                {recovery ? <>
                  <label className={styles.settingsCheckbox}>
                    <span><strong>자동 전면 복구</strong><small>위젯이 다른 창 뒤에 가려지면 지정 시간 뒤 자동으로 맨 앞으로 복구합니다.</small></span>
                    <input className={styles.settingsToggleInput} type="checkbox" checked={recovery.enabled} onChange={event=>setRecovery({...recovery,enabled:event.target.checked})}/>
                    <span className={styles.settingsToggleTrack} aria-hidden="true"/>
                  </label>
                  <div className={`${styles.settingsSubRow} ${!recovery.enabled ? styles.settingsSubRowDisabled : ""}`}>
                    <label className={`${styles.settingsField} ${styles.settingsInterval}`}>
                      <span>복구 대기 시간</span>
                      <span className={styles.intervalValue}>
                        <input type="number" min="1" max="300" step="1" required disabled={!recovery.enabled} value={recovery.delaySeconds} onChange={event=>setRecovery({...recovery,delaySeconds:event.target.value})}/>
                        <span>초</span>
                      </span>
                    </label>
                  </div>
                </> : null}
                {recoveryError ? <span role="alert">{recoveryError}</span> : null}
              </section>
              <section className={styles.settingsSection} aria-label="색상 테마">
                <div className={styles.settingsSectionHeader}>
                  <span className={styles.settingsSectionLabel}>앱 색상</span>
                  <small className={styles.settingsHint}>선택 즉시 적용</small>
                </div>
                <PalettePicker appearance={appearance} onChange={onAppearanceChange}/>
              </section>
              <section className={styles.settingsSection} aria-label="저장 폴더">
                <details className={styles.storageDetails}>
                  <summary>데이터 저장 폴더</summary>
                  <label className={styles.settingsField}>
                    <span>경로</span>
                    <input type="text" aria-label="일정·설정·활동 로그 경로" value={storageDirectory || ""} onChange={(event) => onStorageDirectoryChange?.(event.target.value)} disabled={storageDirectoryLoading} />
                  </label>
                </details>
              </section>
            </> : null}
            {activeTab === "defaults" ? <>
              <section className={styles.settingsSection} aria-label="반복 일정">
                <DailyDefaultsEditor value={dailyDefaults} onChange={onDailyDefaultsChange} loading={dailyDefaultsLoading} />
              </section>
            </> : null}
          </main>
        </div>
        <footer className={styles.settingsFooter}>
          <div className={styles.settingsUtilityRow}>
            <button
              className={styles.settingsUtility}
              type="button"
              onClick={onRefreshWidget}
              disabled={refreshingWidget || !onRefreshWidget}
              data-testid="now-focus-overlay-refresh"
              data-tauri-drag-region="false"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M20 11a8.1 8.1 0 0 0-14.2-4.4L4 8.5M4 4v4.5h4.5M4 13a8.1 8.1 0 0 0 14.2 4.4l1.8-1.9M20 20v-4.5h-4.5" /></svg>
              <span>{refreshingWidget ? "새로고침 중…" : "위젯 새로고침"}</span>
            </button>
            <button className={styles.settingsUtility} type="button" onClick={() => { void openDaybridgeDataDirectory(storageDirectory).catch(() => {}); }} data-testid="now-focus-overlay-open-data" data-tauri-drag-region="false">
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3.5 6.5h6l2 2h9v10.5h-17zM3.5 6.5v-2h6l2 2" /></svg>
              <span>저장 폴더 열기</span>
            </button>
          </div>
          <div className={styles.settingsFooterActions}>
            {notice ? <span className={styles.settingsStatus} role="status" aria-live="polite" data-testid="daybridge-settings-toast">{notice}</span> : null}
            <button className={styles.settingsSave} type="submit" disabled={dailyDefaultsLoading || scheduleSettingsLoading}>저장</button>
          </div>
        </footer>
      </form>
    </div>
  );
}
