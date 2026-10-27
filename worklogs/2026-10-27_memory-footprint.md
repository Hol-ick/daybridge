# 메모리 사용량 절감 — 2026-10-27

사용자가 메모·설정 보존, 메모리 절감과 운영 앱 반영 후 실제 사용량 비교를 요청했다. MARU 정본 main 작업공간과 기존 untracked 14개를 확인했다. 유료 Actions·공개 릴리스·push·Windows 재부팅·로그오프는 수행하지 않는다.

현재 운영 0.2.205는 위젯 외에도 숨겨진 archive/dashboard를 시작부터 생성한다. 자식 WebView2 8개가 상주하고 모든 surface의 React·조회·timer도 실행된다. 5회 관측의 중앙값은 앱 소유 전체 working set 합계 874.0MiB, private committed memory 507.0MiB다. working set은 공유 페이지를 중복 계산할 수 있으며, private commit도 물리 RAM만을 뜻하지 않는다. 이후 같은 방식으로 비교한다. 메모리를 강제로 비우거나 다른 앱을 종료하는 방법은 사용하지 않는다.

## 계획과 완료 기준

- [x] 운영 프로세스 소유권과 창 구성·close/save/shortcut·updater readiness 의존성을 확인하고 수정 전 5회 표본을 저장한다. runtime 289파일과 native/pointer JSON 15파일을 private 보존본으로 확보한다.
- [x] 숨은 archive/dashboard를 `create:false`로 바꾸고 worker에서 직렬 생성한다. 창은 설정 정의를 재사용한다. archive는 기존 저장 완료 protocol 이후에만 파기하고 dashboard도 닫을 때 WebView를 해제한다. 위젯은 이 해제 경로에 들어가지 않는다.
- [x] updater의 미생성 창을 닫힌 상태로 해석하고, 실제 startup 생성 창만 준비 완료를 기다린다. 이전 3창 고정 대기를 제거하되 bridge 검증·서명·사용 중 회피는 유지한다.
- [x] Calendar/OAuth의 SDK 진입점을 같은 pinned 패키지의 Calendar 하위 모듈로 한정한다. 새 의존성이나 인증·권한 변경은 없다.
- [x] Rust 66/66, focused JavaScript 29/29, packaging/session/window contract 12/12 통과. final release의 실제 hidden WebView2 fixture에서 archive/dashboard 생성·재사용·파기·재생성을 3회 반복(6창)하여 통과했다. 저장 실패·잘못된 ACK·in-flight save를 다루는 기존 memo/session 검사도 통과했다. 이 fixture는 실제 사용자 메모 입력이나 운영 Ctrl+D 키 입력 시험을 뜻하지 않는다.
- [x] source `afc88fe880167eb2e3c859f85903916d86e7b773`의 서명된 0.2.206을 로컬 빌드했다. 추출 payload 독립 실행 10검사와 기존 운영 앱을 이용한 update signature 확인 후 canonical 설치 경로에 설치했다. 설치 EXE는 payload hash와 일치하고 이전 프로그램 7파일·browser store·보호 15파일을 보존했다.
- [x] 새 운영 버전의 동일한 5회 메모리 표본, 데이터·설정·Run·owned bridge·위젯 native 표시 상태를 확인했다. 메모리 강제 비우기는 하지 않았다.

## 운영 결과

위젯만 표시하고 메모/관리 창은 닫은 상태에서 canonical 앱과 모든 소유 자식 프로세스를 5번 측정했다. 최초 설치 직후 private commit 중앙값은 307.0MiB, working set 합계는 553.1MiB였다. 시작 후 안정된 재측정의 더 높은 값을 최종 비교에 사용한다.

| 지표 | 이전 0.2.205 | 운영 0.2.206 | 감소 |
|---|---:|---:|---:|
| Private committed memory 중앙값 | 507.0MiB | 316.3MiB | 37.6% |
| Working set 합계 중앙값 | 874.0MiB | 588.8MiB | 32.6% |
| WebView2 프로세스 | 8 | 6 | 2개 |

모든 소유 프로세스(본체·WebView2·bundled Node·기존 supervisor·conhost)를 포함한다. Working set 합계에는 공유 페이지 중복이 있고 private commit은 물리 RAM만을 뜻하지 않는다. 두 번의 짧은 표본은 장시간 사용의 최대치나 메모리 누수 부재를 증명하지 않는다. 메모/관리 창을 열 때는 해당 창의 메모리가 추가되며 닫을 때 해제된다.

Calendar entry 축소로 운영 bridge bundle은 25,857,946 → 869,270 bytes가 됐다. 같은 pinned SDK를 사용하며 Calendar 인증/권한/저장 방식은 변경하지 않았다.

데이터 보존 검증: 원래 runtime 파일 289개 모두 존재하며 byte-identical, 원래 일정 5개의 전체 block 내용 일치, memo state/archive 2파일 hash 일치, 보호 JSON 15파일 일치, 브라우저 preference 6항목(삭제 상태 포함) 일치. pointer/profile/Run canonical 및 bundled bridge 소유권 일치. 초기 backup의 291은 `rglob('*.*')`가 점으로 시작하는 디렉터리 2개도 센 수이며 실제 보존 파일은 289개다.

최종 운영 identity는 `0.2.206+e510c854b2e6`이다. 이번 시작 로그에 overlay만 mount되고, memo shortcut 등록과 위젯 visible/topmost/not-cloaked/on-screen 상태가 확인됐다. 신규 native 오류는 없다. 운영 창은 지원되는 Computer Use inventory에 계속 노출되지 않아 실제 운영 창의 시각 캡처/키 입력 검사는 수행하지 못했다. 앞서의 UI 검증이나 hidden lifecycle fixture를 그 검사로 대체하지 않는다.

Private evidence: memory-20261027의 before/after/after-settled, memory-comparison, preservation-result, installation-206, native-window-lifecycle; installer payload receipt는 로컬 test-artifacts에 있다. 메모/설정 원문과 머신 경로는 공유 기록에 담지 않는다. Windows 재부팅·로그오프·push·유료 Actions·공개 릴리스는 하지 않았다. 후속 Windows 재시작 검증은 이번 메모리 작업의 결과와 구분하며 삭제된 자동 검사는 다시 만들지 않는다.
