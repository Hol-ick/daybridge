# 일정 추가 지연 수정과 운영 반영 — 2026-10-27

사용자가 진단에 이어 근본 수정, 메모·설정 보존, 운영 반영과 실제 추가 속도 비교를 요청했다. 기존 main 작업공간의 이전 진단 문서 3개와 무관한 untracked 항목 14개를 확인했다. 기존 비용 제한에 따라 유료 Actions·공개 릴리스·push는 수행하지 않는다. Windows 재부팅·로그오프도 하지 않는다.

## 구현·검증 계획

- [x] `scripts/storage/date-transaction.mjs`, `scripts/bridge/handoff-outbox.mjs`, `scripts/local-bridge.mjs`, `src/AppContext.jsx`, `src/ScheduleSurface.jsx`의 실제 응답 경로와 기존 transaction·retry·handoff 계약을 대조한다.
- [x] private snapshot에 운영 데이터 213파일과 pointer·memo·native JSON 15파일을 보존한다. 운영 API의 식별 가능한 임시 일정 3개로 수정 전 속도를 측정하고 정상 폐기 API로 시험 블록을 제거한다. 원래 블록 ID는 모두 유지한다.
- [x] 외부 전달 대기 중 로컬 store operation이 막히는 실패 시험과 POST 계측 부재를 재현한다.
- [x] 로컬 commit 이후 응답과 전달을 분리하고 maintenance 실행을 하나로 합친다. 외부 handoff I/O는 transaction 밖에서 하고 acknowledgement만 다시 잠근다. 안정된 event ID·파일명과 persisted outbox를 유지한다.
- [x] settled journal은 파일 정체성·크기·변경시각을 잠금 안에서 확인해 변경된 기록만 다시 검증한다. 여러 최종 값의 fsync·원자적 교체를 병렬로 실행하되 모든 성공·실패가 끝나기 전에는 잠금을 해제하지 않는다. prepared journal과 재시작 복구는 유지한다.
- [x] 수동 추가 응답의 board를 즉시 적용해 중복 board GET을 제거한다. 수동 추가의 queue/handler/commit/response 시간을 본문·개인 경로 없이 기록한다.
- [x] 전체 Node regression과 strict type/frontend build를 검증한다. 전체 실행 218건 중 217건 통과, 기존 수동 추가 시험 1건은 Markdown 즉시 생성을 기대해 실패했다. committed JSON은 즉시 검증하고 Markdown은 background 생성 완료를 기다리는 계약으로 고쳐 해당 suite 2건을 재실행해 모두 통과했다. 전체 소스의 다른 실패는 없으며 compiler/bridge 경합과 warm journal 외부 손상·crash 복구도 통과했다. 21건의 outbox/runtime/timing/maintenance 집중 검사와 strict type/frontend build도 통과했다. pnpm의 자동 의존성 재설치 시도는 중단됐고, 기존 TypeScript/Vite 실행 파일로 검증했다. 의존성을 제거하거나 재설치하지 않았다.
- [x] 서명된 새 버전을 만들고 추출 payload 실행 검사를 통과시킨다. 운영 소유권·편집 중 상태·프로그램 복구본·사용자 파일을 확인한 뒤 설치한다.
- [x] 운영 앱/bridge/pointer/Run/원본 메모·설정을 다시 확인하고 같은 방식의 추가 속도를 비교한다. 최종 UI의 추가 완료 흐름과 렌더도 확인한다. 시험 블록은 제거하고 결과·제약을 기록한다.

## 수정 전 운영 표본

| 표본 | 저장 응답 | 후속 board 조회 | 기존 폼의 합산 대기 |
|---|---:|---:|---:|
| 1 | 5,930ms | 620ms | 6,550ms |
| 2 | 2,681ms | 508ms | 3,189ms |
| 3 | 2,632ms | 511ms | 3,143ms |

합산 대기는 기존 UI가 순차적으로 기다리던 두 HTTP 작업의 합이다. 실제 마우스 클릭부터 화면이 그려질 때까지의 측정과는 구분한다. 임시 블록 제거와 원래 블록 ID 보존을 재조회로 확인했다. 전체 작업의 운영 반영·성능 인수는 아직 진행 중이다.

## 첫 운영 측정과 남은 대기 제거

0.2.204를 서명·추출 payload 10검사 후 운영 설치했다. canonical app/bridge·Run·pointer와 보호 파일 15개, browser table 3개·사용자 preference 3값을 확인했다. 원본 runtime 파일 누락은 없다. 운영 추가 응답 773/2129/1992ms로 개선됐지만, 두 번째·세 번째 요청의 새 계측은 queue 1124/1473ms를 보였다. handler는 71–99ms였고 commit은 406–912ms였다. 따라서 첫 개선만으로 연속 추가를 충분히 해결했다고 보지 않았다.

기존 sent outbox 전체 조회를 잠금 밖으로 이동했다. 실제 pending 후보는 잠금 안에서 다시 읽고 journal 복구가 끝난 뒤에만 외부로 전달하므로 미완료 transaction을 먼저 전송하지 않는다. 활동 Markdown/NDJSON 내보내기도 잠금 밖에서 수행하고, 완료 표시 전에 authoritative JSON의 records가 같은지 다시 비교한다. 오래된 export가 더 새 기록을 덮었으면 projectionPending을 다시 켜 복구 대상으로 남긴다. 이 순서 경합을 통제한 추가 시험은 새 기록 보존과 후속 재생성을 확인했다.

후속 집중 검사 22건은 최종 실행에서 모두 통과했다. 첫 실행의 12건은 개발 소스 그래프를 읽는 fixture의 5초 기동 제한에서 응답 없이 만료됐다. fixture 기동 예산만 15초로 분리한 뒤 재실행했으며, 앱 HTTP 5초 제한과 재시도 정책은 바꾸지 않았다. 단독 activity log 검사도 통과했다. 최종 운영 버전·성능과 화면 확인은 아래에 이어 기록한다.

내보내기 작업은 별도의 날짜별 lease로도 직렬화했다. 일반 일정 저장은 이 lease를 기다리지 않는다. 이는 두 프로세스의 export 순서가 뒤집히거나 오래된 writer가 완료 표시 전에 종료되는 경우에도, 새 JSON이 내보내기 완료로 잘못 인정되는 것을 막는다. activity/outbox/storage 집중 검사 26건과 죽은 projection lease 소유자 회수 시험 1건을 통과했다. 기존 journal 손상·프로세스 강제 종료·복수 프로세스 경합 시험도 포함된다. 원래 메모 보관 파일의 이전 검증 해시 일치와 최신 state/archive 2파일의 추가 보존본도 확인했다.

## 최종 운영 결과

최종 소스 `e6cd5bb`의 서명된 **0.2.205**를 운영 앱에 설치했다. 업데이트 서명, NSIS 추출 executable 해시와 payload 실행 10항목, 설치된 동봉 runtime 4파일의 manifest 해시를 검증했다. 프로그램 복구본 7파일은 private snapshot에 보존했다. 실제 앱/bridge 소유권·pointer·profile·Run이 정본을 가리키며, bridge identity는 `0.2.205+a88021c02061`이다. handoff는 connected, pending 0, failed 0이다.

| 표본 | 수정 전 저장 응답 | 최종 저장 응답 |
|---|---:|---:|
| 1 | 5,930ms | 640ms |
| 2 | 2,681ms | 802ms |
| 3 | 2,632ms | 764ms |
| 중앙값 | 2,681ms | 764ms |

중앙값 기준 약 71.5% 감소했다. 기존 후속 board GET까지 합친 순차 HTTP 대기의 중앙값은 3,189ms였고, 새 흐름은 그 GET을 하지 않는다. 최종 프런트엔드를 격리 Chromium에서 열고 실제 설치된 운영 bridge에 연결한 추가 3회는 클릭부터 입력 폼 닫힘까지 890/2170/1793ms, 후속 board GET 0건, pageerror 0건이었다. 매번 초기화한 화면의 초기 조회가 포함되므로 저장 응답만의 표본과 구분한다. 보충한 한 번의 렌더 확인은 1038ms에 폼이 닫혔고, 애니메이션 종료 후 6개 목록과 시험 항목 제거 후 5개 목록의 실제 이미지를 열어 겹침·잘림 없이 표시됨을 확인했다.

native 앱 창은 두 지원 도구의 목록에 노출되지 않았다. 따라서 실제 설치·저장·native visible/on-screen 상태와 브라우저에서의 최종 프런트엔드 클릭·픽셀 검증을 구분하며, native 창을 직접 클릭·캡처했다고 기록하지 않는다. networkidle 기반의 보충 시도는 주기적 요청 때문에 초기 진입에서 만료됐고 일정 추가는 수행하지 않았다. 성공한 세 클릭의 근거를 이 실패로 대체하지 않았다.

원래 5개 일정의 본문·순서·실제 상태를 보존했고 임시 시험 블록은 0개다. 정상 rebuild 과정에서 한 항목의 taskMetadata.state가 실제 in_progress 상태에 맞춰지고, 생략됐던 userPositioned가 false로 정규화된 것은 구분했다. 실제 상태나 사용자 지정 위치의 의미는 바뀌지 않았다. 원본 runtime 파일 누락은 없고 203파일은 byte-identical이다. backend 시간표·반복 설정, 최종 설치 직전의 보호 파일 15개, 메모 state/archive 2파일, browser preference 6항목(활성 값 5개)을 확인했다. 최초 snapshot과의 memo 차이는 lastClosed bookkeeping뿐이며 active/pending draft·원문 보관 파일은 바뀌지 않았다. 최신 상태를 이전 snapshot으로 되돌리지 않았다.

브라우저 WAL 회전으로 이전 키가 현재 WAL에서 보이지 않아 처음의 WAL 단독 검증은 실패했다. 원본을 수정하지 않고 SSTable과 WAL의 sequence를 함께 해석해 같은 실제 저장값을 확인했다. 원래 table 3개도 보존돼 있다. 최종 native 진단에 신규 bootstrap/context/autostart/visibility 오류는 없고 위젯은 visible/topmost/on-screen이다. Windows 재부팅·로그오프는 없었다. 재시작 확인 예약은 삭제 상태를 유지한다. 현재 요청의 수정·운영 반영·측정은 완료했으며, 과거의 실제 Windows 새 로그인 검증을 완료로 승격하지 않는다.
