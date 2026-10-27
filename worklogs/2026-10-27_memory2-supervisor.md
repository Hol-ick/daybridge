# 추가 메모리 절감과 바탕화면 바로가기 — 2026-10-27

## 목표·근거·순서

사용자는 기능 손실 없이 추가 메모리 절감, 메모·설정 보존, 운영 설치와 실제 재측정, 바탕화면 바로가기 억제를 요청했다. main `db1f9c2`에서 시작하며 기존 untracked 14개는 보존한다. 공개 릴리스·push·유료 Actions·Windows 재부팅/로그오프는 하지 않는다.

현재 0.2.206의 5회 표본은 private commit 중앙값 339.4MiB와 summed working set 229.6MiB다. PowerShell 복구 감시자 하나의 private commit은 약 72.6MiB다. 이전 작업 때의 working set보다 낮아 페이지 상주량이 변한 상태이므로, 같은 버전을 안전하게 다시 시작한 뒤 새 버전과 같은 시작 후 대기 조건에서 비교한다. 메모리 강제 비우기나 GPU/렌더링·기능 비활성화로 수치를 낮추지 않는다.

- [x] 앱·bridge 소유권, supervisor 구조, 저장 pointer와 복구/update 계약을 읽고 현재 5회 표본·runtime/memo/settings 보존본을 확보한다.
- [x] PowerShell 상주 감시를 같은 EXE의 native 경량 모드로 바꾼다. 앱 수명 kernel mutex를 읽기 전용으로 확인해 3회 연속 부재 때만 canonical 앱을 복구하고, 명시 종료·Run 소유권 변경·조회 실패·중복 감시자·업데이트 handoff를 보존한다.
- [x] NSIS POSTINSTALL hook으로 실제 앱 target인 desktop link만 제거하고 finish callback의 새 desktop link 생성을 막는다. 기존 Start menu·Run은 보존한다.
- [x] native 정책/실제 kernel liveness·관련 regression과 서명 payload 검증을 마친 뒤 0.2.207 운영 설치한다. 설치 EXE는 추출 payload hash와 대조한다.
- [x] 운영 앱의 idle 상태에서 메모리 5회 중앙값·소유 프로세스 전체를 비교한다. 복구 감시자를 새 앱의 descendant가 아니어도 포함한다. 실제 강제 종료 후 복구와 보존 검증을 수행하고, desktop 부재와 Start menu/Run을 확인한다.

Private 보존본·측정·설치 receipt는 memory2-20261027에 둔다. 공유 문서에는 메모·설정 원문과 머신 절대 경로를 넣지 않는다. Working set은 공유 페이지 중복을 포함할 수 있고 private commit은 물리 RAM만을 뜻하지 않는다. 실제 UI/Windows 로그인과 로그/소유권/메모리 관측을 구분한다.

## 결과

운영 앱은 **0.2.207**, 소스 `0b9f2e8ac93175174a98b75f16d9b9c87ad302a9`, bridge `0.2.207+e510c854b2e6`이다. 서명 검증 후 NSIS를 canonical 설치 경로에 실제 실행했고, 설치된 EXE는 추출 payload hash와 일치한다. 이전 프로그램 7파일과 native/browser 보존본을 유지했다.

같은 버전 0.2.206을 안전하게 다시 시작한 기준과, 새 0.2.207 복구 시험 후 안정된 위젯 대기 상태를 각각 5회 측정했다. 앱 본체·모든 소유 자식·native 감시자까지 포함하며, 강제 종료 복구 뒤 감시자가 UI의 자식이 아니어도 누락하지 않는다. 첫 설치 후 표본은 243.8MiB private / 494.2MiB working set이었고, 더 높은 안정 표본을 최종 결과로 사용했다.

| 지표: 5회 중앙값 | 0.2.206 재실행 기준 | 운영 0.2.207 안정 표본 | 감소 |
|---|---:|---:|---:|
| Private committed memory | 320.2MiB | 244.9MiB | 23.5% |
| Summed working set | 592.9MiB | 500.2MiB | 15.6% |

기준 PowerShell 감시자의 private commit 중앙값은 71.97MiB, 현재 native 감시자는 한 번의 별도 관측에서 1.55MiB다. 소유 PowerShell 감시자는 0개, native 감시자는 1개다. WebView2는 기존과 같은 6개이며 렌더링/GPU·기능을 비활성화하지 않았다. 전체 working set에는 공유 페이지 중복이 있고, private commit은 물리 RAM만을 뜻하지 않는다. 재실행 전 최초 working set 229.6MiB는 페이지 상주 상태가 달라 최종 감소율 비교에 쓰지 않는다.

### 기능·보존·설치 확인

- Rust 69/69, memo/session/window 계약 10/10, 추출 package 독립 실행 10/10 통과. package 검사에는 local save, bridge restart persistence, startup/경로 보호, graceful/killed-parent cleanup이 포함된다.
- 최종 release의 hidden 실제 WebView2 생성·재사용·파기를 3회 반복(6창)해 통과했다. 설치본이 아닌 복사 EXE의 supervisor mode 실행은 exit 2로 거절돼 임의 복사본이 복구 소유권을 잡지 못했다.
- idle editor guard와 실제 PID/생성 시각을 확인한 뒤 UI 소유 프로세스만 강제 종료했다. native 감시자가 canonical 앱을 자동 실행했고, 새 PID·bridge instance·같은 데이터 경로로 준비 완료됐다. 검사기의 관측 완료까지 16,442ms였으며 수동 복구는 사용하지 않았다. 이어 명시 종료/update marker가 감시자를 중지하는 것을 실제 확인하고, marker를 정리해 감시자 1개와 UI 1개를 복원했다. 이 marker 시험을 실제 트레이 종료 클릭으로 기록하지 않는다.
- 원래 runtime 파일 289개 모두 byte-identical, 기존 일정 5개 전체 block 내용 동일, memo state/archive 2파일과 보호 JSON 15파일 hash 일치, browser preference 6항목(삭제 상태 포함) 일치. pointer/profile/Run canonical과 owned bundled bridge 일치.
- 운영 native 로그에서 overlay mount·Ctrl+D shortcut 등록·위젯 visible/on-screen 상태를 확인했으며 신규 native 오류가 없다. UI 픽셀·트레이/단축키 실제 키 입력을 이 로그로 대체해 주장하지 않는다. frontend와 시각 스타일은 변경하지 않았다.
- 실제 NSIS 설치 후 사용자/공용 Desktop의 Daybridge link가 모두 없고 Start menu link의 canonical target이 유지됐다. 기존 desktop link는 private 보존본에 남겼다. POSTINSTALL에서 앱 target인 desktop link만 삭제하고 NoShortcutMode를 설정하므로 finish callback도 새 desktop link를 만들지 않는다. Start menu 생성은 앞서 수행된다. 설치된 CLI가 생성한 NSIS 코드의 hook 위치와 finish 함수 guard를 대조했으며, 대화형 finish checkbox 클릭 자체는 시험하지 않았다.

근거는 private memory2-20261027의 before-restarted/after-recovery/after-settled, memory-comparison, supervisor-memory, installation-207, native-recovery, preservation-result, shortcut-result, native-window-lifecycle와 test-artifacts의 payload receipt다. 최초 보존 utility의 291개 집계는 점을 포함한 디렉터리 2개를 포함하므로 실제 보존 파일 289개와 구분한다. Windows 재부팅·로그오프·push·유료 Actions·공개 릴리스는 하지 않았다. 장시간 최대 사용량/메모리 누수 부재나 다음 Windows 로그인 검증은 이번 짧은 관측으로 판정하지 않는다.
