# Daybridge Project Status

- Status: active
- Last updated: 2026-10-27 KST
- Repository: https://github.com/Hol-ick/daybridge

## Additional memory reduction and desktop shortcut — 2026-10-27

The operating app is now **0.2.207**, source `0b9f2e8ac93175174a98b75f16d9b9c87ad302a9`, bridge `0.2.207+e510c854b2e6`. A lightweight native supervisor replaces resident PowerShell while retaining three confirmed missing checks, explicit-exit/update gating, canonical Run ownership and a single supervisor. Its kernel liveness probe observes the existing application mutex without keeping it open. Signed payload verification and actual canonical installation passed.

With both versions restarted into widget-only idle state, five-sample medians decreased from **320.2 → 244.9MiB private commit (23.5%)** and **592.9 → 500.2MiB summed working set (15.6%)**, including the supervisor even outside the UI descendant tree. The old supervisor used 71.97MiB median private commit; the native supervisor used 1.55MiB in a separate observation. GPU, rendering and features remain enabled. Page residency varies; the pre-restart 229.6MiB working-set observation is not used as the comparison baseline.

Actual forced UI termination recovered automatically to a new canonical app/bridge instance, observed ready after 16,442ms without manual recovery. An explicit-exit marker stopped the supervisor; the marker was removed and exactly one UI and one supervisor restored. Rust 69/69, related JS 10/10, payload 10/10 and final hidden native window lifecycle checks passed. Original 289 runtime files, five tasks, memo/archive, protected settings/pointer and six browser preferences are preserved. The desktop shortcut is absent after actual installation and the Start menu and canonical Run remain available. The installer hook also gates the finish-page desktop creation callback; interactive finish clicking was not exercised. No frontend/style change, reboot/logoff, push, paid Actions or public release. See [additional memory worklog](worklogs/2026-10-27_memory2-supervisor.md). Older version claims below are historical.

## Memory footprint reduction — 2026-10-27

The operating app is now **0.2.206**, source `afc88fe880167eb2e3c859f85903916d86e7b773`, bridge `0.2.206+e510c854b2e6`. Archive and dashboard WebViews are created on demand and destroyed after close; the memo's existing durable-save acknowledgement remains the release gate. Only configured startup windows count toward updater readiness. Calendar/OAuth load the same pinned SDK's Calendar entry instead of the entire service registry.

For the installed canonical app and all owned descendants in widget-only idle state, the final five-sample medians improved from **507.0 → 316.3MiB private commit (37.6%)** and **874.0 → 588.8MiB summed working set (32.6%)**; WebView2 processes fell from 8 to 6. Summed working set can double count shared pages; private commit is not physical RAM alone. These short samples do not establish a long-duration peak or prove absence of leaks.

Signed payload checks 10/10, Rust 66/66, focused JS 29/29 and package/session/window contracts 12/12 passed. The final release passed a hidden real native WebView creation/reuse/destruction fixture for three cycles (six windows). All 289 original runtime files, five task blocks, memo state/archive, protected files and six browser preference entries were preserved. Native startup mounts only overlay, registers Ctrl+D and reports the widget visible/on-screen without new native errors. Supported capture inventory still omits the operating native window, so actual operating UI key/click and pixel verification are not claimed. No reboot/logoff, push, paid Actions or public release was performed. See [memory worklog](worklogs/2026-10-27_memory-footprint.md). Older operating-version claims below describe earlier checkpoints.

## Schedule latency repair — 2026-10-27

The operating app is now **0.2.205**, built from `e6cd5bb`, with verified update signature, extracted installer payload, canonical app/owned bundled bridge and selected data/profile/Run context. The final bridge identity is `0.2.205+a88021c02061`. No Windows reboot/logoff, public release, paid Actions or push was performed.

Manual saves now respond after the durable local transaction. Single-flight background delivery and activity export run afterward; scanning sent receipts, external sink I/O and text exports do not hold the store gate. Pending candidates are revalidated after recovery before external delivery. Activity exports use an independent cross-process lease and source comparison, keeping concurrent local saves free while preserving crash recovery. Settled journal validation uses checked file identities; final-value writes retain fsync, atomic replacement and recovery journals. The UI applies the returned board without another board GET. Manual-add logs now separate queue, handler, commit and response times.

Actual operating-save samples improved from **5930/2681/2632ms** to **640/802/764ms** (median 2681 → 764ms, about 72% lower). Three final-frontend clicks using the installed operating bridge completed in **890/2170/1793ms**, with zero follow-up board reads and no page errors. One additional settled-render flow completed in 1038ms and was visually inspected after animation; the six-row insertion and final five-row list are readable. Native tool windows are still absent from both supported capture inventories, so browser-render evidence and native visible-window metadata remain distinct.

The original five tasks retain their content, order and actual states, and no temporary test block remains. The normal rebuild normalized one task's redundant state metadata and default false positioning flag without changing its actual state. Fifteen protected files match the immediate pre-install snapshot; memo state/archive two files, backend settings and six browser preference entries (five active values) are preserved. The original memo archive also matches its prior verified hash. The earlier snapshot's lastClosed bookkeeping changed without an active/pending draft or archive-content change; that newer state was preserved. All original runtime files remain present, with 203 byte-identical. Runtime resource hashes, connected handoff with zero pending/failed, and native visibility without new native errors are verified.

The initial whole regression run covered 218 cases (217 passed; the asynchronous Markdown expectation was corrected and its two-case suite passed). Subsequent affected suites passed: 22 delivery/manual/retry/runtime cases, 26 activity/outbox/storage cases, and a dead-projection-lease recovery case; strict types, frontend build and ten final installer-payload execution checks passed. See [the implementation and operating evidence](worklogs/2026-10-27_schedule-latency-fix.md).

## Operational reliability checkpoint — 2026-10-26

That checkpoint installed **0.2.203**, built from `d337760c44f74b4aa7df659542c986ba7287838f`. Installation signature and extracted-payload hash match, startup registration targets the canonical installed executable, and the bundled bridge belongs to that process. This was a locally signed operational deployment; no paid Actions run or public release was initiated.

Visibility recovery now verifies actual occlusion after changing native order, avoids ordering behind arbitrary shell/helper windows, and defers to notifications, full-screen applications, settings and active input. The healthy operational widget remained visible/topmost/unoccluded across four heartbeat observations with zero unnecessary recoveries. Native and process-supervisor streams are separate. Two malformed historical lines were archived with all original bytes intact; current native JSON lines and bridge structured/human-readable diagnostic writes are verified.

Native startup passes the selected data/pointer/profile context explicitly and rejects mismatched bootstrap/readiness/store access. Packaged runtime identity is distinct from the development checkout. The previously active alternate store was preserved, and its current-day block, two acknowledgement events, projections, outbox and idempotency receipts were reconciled into the selected store. The resulting schedule has four blocks; original settings and memo files remain preserved. Browser verification retained three table files and four user values.

Affected verification: 64 native tests; 30 distinct focused Node cases including the bootstrap failure diagnostic; strict type checking; frontend production build; ten installer payload execution checks. A controlled termination of only the owned bridge recovered automatically in 7928ms, preserving the app process, data context and all four schedule blocks. Three simultaneous schedule reads after recovery completed in 453ms each. These are local results, not Windows reboot/login evidence.

The user confirmed that the 0.2.203 widget is visible, expands normally and opens the memo archive with Ctrl+D. User acceptance for this scoped operational repair is complete; automated screenshot capture remains unavailable for this frameless tool window. Windows-login verification and the broad historical reliability goal remain separate and active. See [the scoped worklog](worklogs/2026-10-26_visibility-context.md).

The user cancelled the next-restart follow-up on 2026-10-27. The `daybridge-windows` heartbeat was deleted through the app and its automation file is absent; no replacement monitor was created. The private baseline/checker remain historical preparation evidence. Actual Windows-restart/login and post-restart UI acceptance remain unverified; see [the preparation worklog](worklogs/2026-10-26_next-windows-start.md).

## Schedule latency diagnosis — 2026-10-27

The canonical installed 0.2.203 app and its owned bundled bridge are running with the selected storage context. Today's schedule-read log records a 24,803ms request (11,441ms queue; 13,362ms operation). A current read-only sample returned liveness in 156ms, full health in 188ms and the five-block schedule in 2,531ms. This confirms intermittent store-path latency while the bridge remains responsive; it does not measure the exact duration of the user's manual-add POST.

Source review found that reads, mutations and background handoff delivery share a data-root-wide transaction queue. Reads acquire durable lock files and inspect all settled journals; the 30-second delivery pass scans existing outbox/activity records, and external handoff I/O runs under the same queue. Manual-add responses also await activity projection and handoff after the local transaction commits; the UI then awaits another board refresh. Current request timing covers GETs only, leaving POST commit/projection/handoff phase attribution unmeasured. Prioritize those timings and response-critical work before changing retry deadlines or weakening durability. This turn performed diagnosis only; no application code, running process, settings, memos or schedule data were changed. See [the scoped investigation](worklogs/2026-10-27_schedule-latency-review.md).

## Reliability improvement checkpoint — 2026-10-01

Tasks 0–8 of the reliability plan have implementation and local verification evidence. The browser runtime's 32 JS/JSX/TS sources are checked with strict TypeScript settings. The latest checkpoint has 167 tests across 34 files and 16 Rust tests; the isolated browser smoke has evidence for 14 scenarios. Windows CI has pinned actions, Node/pnpm versions, frozen installation, type checks, the full regression runner, web build and native tests. Remote CI execution is a separate result from these local checks.

Task 8 also fixes metadata loss for work that could not fit into a timed schedule: task titles, prerequisites and safe provenance survive normalization, serialization and carryover. The test reproduced the loss before the fix.

Task 9 is in progress. The independent bridge runtime bundles Node v24.19.0 for Windows x64 and 49 npm dependency packages, including googleapis 170.0.0, with file hashes and full notices. An isolated runtime starts with an empty PATH, saves a manual task and preserves it after restart. Native release startup selects verified bundled resources; only debug builds allow the checkout fallback. Missing, damaged or incompatible resources produce an error.

The release executable and resources compile under `src-tauri/target/package`, separately from the historical operational executable whose hash is unchanged. The explicit native validation mode runs before startup registration, keep-alive and UI initialization. On the user's authorized Windows host, actual NSIS installation into an owned test directory and uninstallation both returned exit code 0. The installed payload passed ten isolated execution checks covering runtime identity, local save, bridge restart persistence, rejected storage/OAuth changes and process cleanup. Original startup registration and executable hashes were preserved, and the original widget was restarted. Normal installed UI/tray interaction and actual Windows login startup remain unverified; bridge restart in the validation harness does not establish those results.

The subsequent normal-mode installation test confirmed bundled bridge ownership, isolated data, startup registration pointing to the installed executable and recovery of a killed bridge with the saved item intact. It exposed first requests starting before native setup completed. Desktop mount now waits for a read-only native initialization gate; its separate ten-second deadline falls back to the existing error-capable UI. The common five-second HTTP limit is unchanged and the board's conflicting 1.8-second abort was removed. After rebuilding and reinstalling, both actual WebViews mounted after bridge readiness with zero observed initial request/bootstrap errors. The widget's first readiness wait was 4091ms. Test installations and owned bridge processes were removed, the original app and bridge were restored, and 987 protected files were unchanged. These logs prove startup ordering, not visual rendering or tray interaction.

The cross-process lock failure was reproduced before correction in actual transaction acquisition. Windows `CREATE_NEW` can temporarily return `EPERM` during rapid lock handovers. Only exclusive file creation retries `EPERM`/`EACCES`/`EBUSY` within the existing two-second deadline; writes and sync failures are not retried. Three real processes completed 450 acquisitions, and persistent denied access still failed with original bytes preserved. The earlier fixture startup timeout remains unreproduced. Receipts distinguish executable verification, installer payload verification and actual installation.

Current source behavior: window close requests exit the app through explicit shutdown; there is no 18:00 app/computer shutdown. The default optional routine is the daily 25-minute supplement reminder. Strict checking covers runtime JS/JSX/TS. Runtime diagnostics expose pointer/profile mismatch without moving operational data. The bundled release does not depend on a development checkout or system Node.

Tasks 9–10 and the overall Codex goal remain active. The user authorized switching from a VM to host Windows testing and removing the test VM. The VM was unregistered and its files were removed to the Recycle Bin after automatic approval policy blocked permanent deletion. The original widget was briefly stopped and restored for installation testing. Its restart relaunched the bridge, which now selects the existing persisted data pointer rather than the previous bridge's stale directory. No data migration, pointer edit, Calendar authorization or public release was performed. The older sections below describe prior implementation history; use the latest [reliability worklog](worklogs/2026-10-01_reliability-improvement.md) for the current checkpoint.

Remote CI correction: four push runs failed at native regression with Tauri 2.12.1/windows 0.62.2 HWND types crossing into the app's windows 0.61.3 API. The ignored local Cargo.lock kept local tests on Tauri 2.11.5. The app now tracks that tested lockfile, pins Tauri/tauri-build/windows, uses `--locked` for native tests and distribution builds, and explicitly enables the Job Object Threading feature. [Run 36826782515](https://github.com/Hol-ick/daybridge/actions/runs/36826782515) completed successfully for that correction, including native tests, release build and package execution. Later source changes require their own remote CI evidence.

The startup gate implementation at `c15957b012287f36bea963ed25b78c46f0d6bf03` also has its own successful [Windows run 36838125323](https://github.com/Hol-ick/daybridge/actions/runs/36838125323), including 167 Node tests, 16 Rust tests, release build and independent package verification. These results cover that source revision; a later documentation commit does not change the identity of the tested artifacts.

The user chose to verify Windows startup at their next ordinary login. A candidate extracted from the verified NSIS payload was staged outside the checkout and registered as the next-login Run value. The original executable remains running in the current session; the original Run value is retained for recovery, and the storage pointer was not edited. This staging is separate from the earlier actual NSIS installation/uninstallation test. The candidate hash matches `installer-payload.json`'s `packageExecution.executableSha256`, not the raw release executable's hash. A local read-only checker currently reports `waiting_for_normal_login`. A quiet Codex heartbeat checks for a new interactive login before inspecting candidate process identity, bundled bridge ownership, native readiness/mount events and startup settings. Neither this preparation nor successful startup logs prove actual UI/tray interaction or Windows login completion.

## Objective

Turn MARU's evidence-linked daily work and learning candidates into a calm Windows timetable widget. It must show one actionable "do this now" focus block while respecting the user's Google Calendar availability without changing the original notes or calendar by default.

## Current milestone

The schedule-first web foundation is implemented: detailed closeout → Quest Plan → task candidates + calendar-availability seam → carryover-aware `DailySchedule` → current-focus timetable widget. The Google Calendar OAuth adapter remains pending; until it is connected, the schedule explicitly reports calendar coverage as `attention` and assumes no imported busy windows.

## Verified progress

- The Quest Extractor keeps the full closeout as source evidence, removes the fixed three-item limit, classifies user execution/review/decision work, and keeps automation/Codex/policy items in an auditable excluded list.
- Missions and quests use stable IDs. The compiler preserves step receipts and increments carryover when unfinished work reaches a new board date.
- Explicit `depends_on` and sequential execution lock only the declared next step; independent quests remain parallel.
- The MARU closeout runner now creates the derived Quest Plan before compiling the following business day's local board.
- Daybridge continuation is completion-driven: the closeout automation invokes `daybridge_continuation.py` after a ready packet, so a closeout that runs past ten minutes is not skipped by a fixed-time follow-up.
- The desktop surface shows compact parent quest cards; clicking one expands a full-width detail area below that card's action row with its summary, done-when line, and compact sub-quest cards. Only one parent card can be open at a time.
- The former Daybridge-specific card renderer has been replaced by an adapted todometer React renderer: its progress meter, dark palette, task-card rhythm, CSS-module structure, SVG controls, and completion response are used directly. Daybridge keeps the quest adapter, parent/sub-quest data model, MARU bridge, and Tauri shell around that renderer. The reuse boundary and attribution are recorded in `THIRD_PARTY_NOTICES.md`.
- Manual status, check-in, source, achievement, project, XP, and connection-copy UI remain hidden. The compact card supports progress, completion, `내일 계속`, resume, and sequential sub-quest receipts.
- The accordion unfold, staggered sub-quest reveal, and completion response respect reduced-motion preference. The isolated browser smoke check confirms the collapsed default, single-card expansion, sub-quest completion, and absence of removed controls.
- The Tauri shell defines a transparent frameless always-on-top window plus tray show/hide/quit behavior. Closing the window hides it to the tray.
- TypeScript, production Vite build, compiler tests, runner/profile self-tests, local bridge syntax, and browser smoke/visual checks passed. The card-deck smoke check was run against an isolated preview fixture.
- A schedule-first implementation plan now defines a deep `DailySchedule` module, Google Calendar busy-only read adapter, local-only schedule persistence, and a single current-focus card. Calendar writes are intentionally out of scope until the user explicitly asks for them.
- `DailySchedule` now has a tested Korea-time scheduler: must/should/could ordering, explicit dependencies, fixed hourly focus blocks (`HH:00–HH:50`), transition buffers, carryover, locked work, unscheduled reasons, and current-focus resolution.
- The schedule boundary compacts briefing prose into short action labels such as `영양제 먹기`, `Kiosk 주문 검증`, and `고객 택배 접수 검증`; source quest detail remains on the board.
- The local bridge lazily creates and atomically stores daily schedules, exposes schedule/rebuild/settings/block-report endpoints, and mirrors only sanitized block receipts to MARU.
- The desktop surface is split into a quiet 288×64 always-on-top overlay and a separately opened management dashboard. Clicking the overlay expands a same-width 288×520 management panel upward while keeping the summary row anchored to the bottom; the panel lists today's blocks with one-line marquee titles and leaves only two compact bottom tools: a half-width `+` manual-task button and a half-width gear settings button. Opening either modal temporarily widens the native overlay to 420px so the form is not clipped inside the compact widget, then restores 288px on close. The expanded panel has no visible collapse button, and overlay cards no longer expose complete/defer buttons. The collapsed overlay contains only the focus time, task title (or a privacy-safe generic label), and a large `HH:MM` leave-time timer. Its transparent, shadowless host no longer paints a larger background rectangle around the card, and the card can be dragged with magnetic corner snapping. The dashboard contains timeline, rebalancing, settings, and task detail.
- Web production build, 55 Node tests, and the dashboard/overlay Playwright smoke flow passed. Smoke는 대시보드에서 수동 작업을 100분으로 추가하고 저장 후 폼이 닫히는 실제 command path까지 확인하며, 오버레이에서 포인터 기반 시간표 카드 드래그·FLIP 순서 이동·한 줄 marquee·버튼 제거·동일 높이 휴지통·420px `+` 수동 추가 모달·420px `⚙` 설정 모달까지 확인한다. Completed/skipped/deferred blocks are excluded from current-focus resolution, so a successful report immediately advances the card. Rust/Cargo, MSVC, Windows SDK, WebView2가 모두 Tauri 진단에서 확인됐고 `cargo check`가 통과했다. 실제 브리지 재생성 결과도 정각 시작·50분 종료와 짧은 제목을 확인했다.
- 로컬 개발 환경은 설치 프로그램 없이 `pnpm dev:all`로 UI와 bridge를 함께 실행한다. VS Code task/launch 설정은 UI 브라우저 디버그와 Node bridge attach를 제공하며, bridge debugger는 평소 개발 환경과 동시에 실행하지 않는다. 오버레이 카드는 288×64px로 창과 같은 크기이며 모니터 작업 영역 모서리에 여백 없이 정렬된다.
- 배포 빌드만 현재 사용자 계정의 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\Daybridge`에 자기 실행 파일 경로를 등록한다. 개발 빌드는 로컬 Vite 서버 의존성 때문에 시작 프로그램에 등록하지 않으며, 배포본을 한 번 실행하면 재로그인 때 위젯이 자동으로 시작된다.
- 배포용 오버레이 webview는 로컬 시각 `18:00`을 감시하고, 퇴근 시각이 되면 Tauri `exit_app` 명령으로 트레이에 숨겨진 상태까지 포함한 Daybridge 프로세스 전체를 종료한다. 18시 이후 실행된 배포본은 즉시 종료하며, 개발 모드에는 적용하지 않는다.
- 오버레이 위치는 Tauri 네이티브 `Moved` 이벤트로 앱 데이터에 저장되고 재실행 때 복원된다. 최초 pointerdown에서 native drag를 시작하며, 저장된 임의 위치는 작업 영역 안으로 보정되고 모서리 64px 이내에서만 자석 정렬된다. 실제 Windows 창 이동·재실행 복원을 확인했다.
- 오버레이 카드는 native 창과 동일한 288×64px로 렌더링한다. 카드와 창의 크기를 일치시켜 모서리 정렬이 시각적으로도 창 끝과 일치한다.
- 확장 애니메이션에서는 오버레이 호스트가 네이티브 창 전체를 채우고 카드 자체를 하단에 붙인다. 열 때 네이티브 창을 먼저 520px로 키운 뒤 카드 높이를 64→520px로 늘려 상단만 위로 이동시키고, 닫을 때는 카드가 먼저 520→64px로 접힌 뒤 네이티브 창을 줄인다.
- 오버레이는 드래그 카드 전체를 텍스트 선택 불가로 설정하고 pointerdown 때 남은 브라우저 선택 영역을 지워, 제목이 선택된 채 고정되는 상태를 막는다.
- 288px 오버레이의 작은 실물 크기를 기준으로 접힌 제목·펼친 일정명을 17px, 시작 시각을 12/17px, 퇴근 카운트다운을 27px로 키우고 행·footer 여백을 줄여 전체 64/520px 크기와 하단 고정을 유지한다.
- 시간표 기본 창은 `09:00–18:00`으로 맞추고, 카운트다운 경계는 오전 `09:00`, 점심 `11:30`, 오후 `13:00`, 퇴근 `18:00`을 사용한다. 기존 로컬 기본 설정도 `18:00`으로 마이그레이션했다.
- 활성 집중 일정이 없을 때 오버레이는 기존 `다음 집중 시간 준비 중` 문구를 없애고 왼쪽 제목 슬롯에 경계 라벨, 오른쪽 고정 슬롯에 큰 시간을 배치해 `점심시간까지 02:16`처럼 읽히게 한다. 제목 폭은 타이머 영역을 침범하지 않으며, 긴 제목은 내부 marquee로 이동한다. `block: null` 응답은 실제 빈 상태로 해석한다.
- 오버레이 확장 패널과 전체 시간표의 `작업 추가`에서 제목과 `50·100·150분`을 입력할 수 있다. 수동 작업은 현재 날짜 보드에 `수동 추가` 출처로 저장되고, 저장 즉시 시간표를 재생성해 50분 단위 블록 여러 개로 남은 시간에 배치한다. 브리지는 수동 추가 이벤트도 민감정보를 제거한 receipt로 MARU handoff sink에 미러링한다.
- 스케줄러는 기본 `11:30–13:00` 점심시간을 숨겨진 busy 블록으로 예약하고, `09:00–11:30`과 `13:00–18:00` 안의 `HH:00–HH:50` 단위만 작업 슬롯으로 만든다. 오래된 점심 겹침 배치는 재생성 때 버리고 합법적인 슬롯으로 옮기며, 오버레이·대시보드에는 점심/여유 블록을 작업 카드로 표시하지 않는다.
- 확장 카드는 상단에 시작 시각, 하단에 한 줄 작업명을 배치한다. 열려 있는 집중 카드만 mouse/pointer 공통 문서 이벤트와 방향키로 순서를 바꿀 수 있고, 브리지는 완료·보류·캘린더·점심 블록을 이동 대상으로 거부한 뒤 새 순서에 `locked/userPositioned`를 기록하고 sanitized `schedule_block_moved` receipt를 미러링한다. 카드 전체를 클릭하거나 Enter/Space로 누르면 `미완료 → 진행 중 → 완료 → 보류` 상태가 순환되고 즉시 상태 receipt를 보낸다.
- 확장 카드의 시간은 윗줄에, 작업명은 한 줄 marquee로 아랫줄에 표시해 긴 제목도 카드 폭을 넘지 않고 이동하며 읽을 수 있다. Tauri에서 HTML5 drag가 누락되는 경계를 피하도록 mouse/pointer 이동을 직접 추적해 카드 드래그를 시작·drop하고, 카드 자체는 `min-width:0`과 `overflow:hidden`으로 목록 너비를 절대 침범하지 않는다. 드래그 중에는 원본 자리를 점선 슬롯으로 남기고 마우스 좌표를 따라가는 회전·그림자 고스트 카드와 `이동 중` 표시를 렌더링한다. 고스트가 놓일 대상 카드는 펄스·상승·확대 애니메이션을 적용하고, 앞/뒤 삽입 위치를 초록색 라인으로 표시한다. 드롭이 확정되면 새 DOM 순서를 FLIP으로 측정해 source/target과 주변 카드가 서로의 실제 위치까지 이동하고, target은 삽입 방향으로 자리를 만드는 짧은 강조 모션을 재생한다. 하단에는 드래그한 카드와 같은 실제 높이의 휴지통 카드가 나타나며, 놓으면 해당 50분 단위만 오늘 시간표에서 폐기하고 `discardedBlocks`로 보존해 재배치 때 다시 생성하지 않는다. 오버레이에서 `미룸`·`완료`·`접기` 버튼은 제거했고, 하단 도구는 `+` 수동 추가와 `⚙` 설정 모달만 남겼다.
- packaged Tauri origin(`http(s)://tauri.localhost`, `tauri://localhost`)을 로컬 브리지 CORS 허용 목록에 포함해 release 위젯에서도 수동 작업 POST·상태 보고가 차단되지 않는다. 확장 패널은 `오늘 일정 0/0` 헤더를 제거했으며, 바깥 pointerdown과 native window blur에서 자동으로 접힌다. 빈 상태와 수동 입력의 대비·포커스·오류 피드백을 보강했다.
- 오버레이 제목 버튼은 native drag와 분리되어 클릭 시 같은 폭의 관리 패널을 아래쪽 요약 행에서 위로 펼친다. 패널은 하단을 transform 기준으로 삼아 열릴 때 아래→위, 닫힐 때 위→아래 방향을 유지한다. 네이티브 창도 하단을 고정한 채 520px까지 확장하며, 펼침·접힘은 CSS 높이/투명도 애니메이션으로 연결한다. 패널에서는 여유 시간 블록을 제외한 실제 일정만 시작 시각과 할 일을 가로로 크게 보여주고, 각 일정은 `17:00`처럼 종료 시각 없이 시작 시각만 16px로 강조한다. 하단 `+`는 수동 작업 폼을, `⚙`는 기존 시간표 설정 저장·재배치 모달을 연다. 실제 이동 때만 드래그를 시작하며, 활성 집중 블록이 없을 때 오전에는 `09:00→11:30`, 점심에는 `11:30→13:00`, 오후에는 `13:00→18:00` 구간의 다음 경계까지 남은 시간을 `HH:MM` 형식으로 크게 표시한다. 일정 시간이 없는 빈 상태에서는 `시간표 확인` 같은 보조 문구를 숨기고 제목만 남긴다. 타이머는 30초 주기로 갱신된다.

## Current blocker

The Google Calendar runtime connection still requires a user-authorized local OAuth setup; no calendar events will be written. The native toolchain and live overlay drag/restore path are verified; multi-monitor behavior remains observational.

## Next actions

1. Add the read-only Google Calendar OAuth busy-window adapter after the user authorizes a local OAuth client; retain the existing `attention` fallback until then.
2. Start `pnpm bridge` in one terminal and `pnpm dev:widget` in another when changing native window behavior; verify the two Tauri windows, tray actions, lower-right placement, and always-on-top overlay.
3. Observe the next actual MARU daily Quest Plan and verify that its current-date tasks create an actionable schedule rather than the empty-state fallback.

## Boundaries and risks

- Original diaries, worklogs, closeout sources, and canonical indexes remain read-only to Daybridge.
- A user click is a status receipt, not independent proof of task completion.
- Calendar integration exposes only busy time ranges to scheduling. Event titles, attendees, descriptions, links, locations, tokens, and credentials are not written to Daybridge or MARU artifacts.
- The machine-local Daybridge checkout and Node runtime paths must never enter repository fixtures or shared MARU documents.
- Public release, telemetry, cloud sync, authentication, and licensing remain separate decisions.

## 2026-10-25 일정 읽기·복구 경합 운영 수정

현재 운영 앱은 로컬 서명 수정본0.2.199/source6456400이다. 재발한15:08 세 화면 timeout 이후 별도 비파괴 조회에서 health46~438ms, 일정 최대9844ms, 다른 읽기 두 건12초 초과를 관측했다. 이 관측은 로컬 빌드/검사 부하와 겹쳤으며 당시15:08 최초 지연 원인을 확정하지 않는다. 앞선 정상15회는 이전 관측 구간의 근거로만 유지한다.

확인된13:36 감시자·화면 복구 경합과 정상 bridge 연속 교체를 막도록 native 복구를 직렬화하고 잠금 뒤 health를 다시 확인한다. 초기 기동의 구판 교체와 복구 시 정상 bridge 재사용을 구분한다. 동일한 진행 중 일정 조회는 data/date/origin별 한 번으로 합치고 다른 저장소 작업이 들어오면 경계를 나눠 mutation 순서를 유지한다. 완료된 응답을 캐시하지 않는다. 느린 읽기에는 요청 본문·개인 경로 없이 대기/처리 시간을 구분해 기록한다.

Rust59개와 관련 Node40개, 타입·frontend·서명 NSIS payload10 검사 통과. 초기에 병렬 실행한 fixture 기동 timeout2건은 별도로 남겼으며 최종 관련 suite는 순차 실행에서 모두 통과했다. 기존 의존성 제거·재설치는 하지 않았다. native 설치 감시자의 서명 재확인·프로그램 백업·로컬 설치 completed 및 새기동 readiness를 확인했다. 운영 EXE/추출 payload 일치, canonical app1·owned bridge·Run·surface3, 보호 파일109개 해시·브라우저 테이블3개·기존 사용자 설정4값 보존. 세 화면 동시 조회9회200/266~312ms, bridge instance 유지, 새기동106초 관측에서 timeout·복구 오류0. 당일 보드 없음404는 별도다. Windows 재부팅/로그아웃·원본 이동/삭제/복원·휴지통 정리는 하지 않았다.

구현과 로컬 운영 반영은 완료했으나 장기 간헐 지연의 완전 해소·실제 UI 클릭·Windows 로그인은 미검증이다. GitHub 비용 API404로 현재 비용/예산을 확인하지 못해 push·원격 CI·공개 자동 배포는 보류했다. 상세 근거와 남은 경계: worklogs/2026-10-25_bridge-read-recovery.md. 다음 재발 시 새 http_read_slow의 대기/처리 시간과 정확한 listener/instance를 대조한다.
