# 예약 삭제와 일정 추가 지연 조사 — 2026-10-27

사용자가 재시작 확인 예약을 삭제하고 일정 추가가 오래 걸리는 현상을 확인하도록 요청했다. 예약 삭제와 읽기 전용 진단을 수행했다. 성능 수정이나 운영 앱 재설치는 이번 결과에 포함하지 않는다.

## 예약 삭제

앱의 automation 도구가 `daybridge-windows` 삭제를 `deleteStatus: deleted`로 반환했고 해당 automation 파일 부재를 확인했다. 15분 간격 재시작 후속 확인은 종료했다. 다른 예약과 앱 내부의 복구 감시자는 변경하지 않았다. 기존 private 재시작 기준·검사기는 보존했으며 실제 Windows 재시작·새 로그인 검증은 미완료다.

## 현재 운영 상태와 관측

- 정본 설치 앱 0.2.203, 소스 `d337760c44f74b4aa7df659542c986ba7287838f`; 앱이 소유한 동봉 bridge와 선택된 pointer/profile/data 문맥을 확인했다. bridge 상태는 `0.2.203+e433178a0b74`다.
- 읽기 전용 동시 표본: liveness 156ms, full health 188ms, 당일 일정 조회 2,531ms/200. 당일 일정은 5블록이다. 프로세스를 재시작하거나 운영 일정에 시험 항목을 넣지 않았다.
- 당일 `http_read_slow` 19건 중 09:33:37 KST의 `/api/schedule`은 총 24,803ms, queue 11,441ms, operation 13,362ms, 최종 200이다. 같은 시각의 합쳐진 읽기 23,386ms는 operation 0으로 기록됐다. 합쳐진 대기를 별도의 파일 처리 시간으로 더하지 않는다.
- 09:51:56, 09:52:13의 `manual_task_added` 기록은 있으나 POST 시작/단계별 시간은 없다. 조회 지연과 응답 경로는 확인했지만 실제 수동 추가 한 건의 단계별 소요 시간을 확정하지 못했다.
- 앱 소유 프로세스의 짧은 5초 표본에서 CPU는 낮았다. WebView2 8개 working set 합계 약 380MB, 앱 소유 전체 약 533MB다. 공유 페이지 중복 계산 가능성이 있고, 한 표본으로 메모리 누수를 판정하지 않는다.
- 선택 저장소의 transaction journal은 27개/약 89KB이며 모두 settled다. 전체 읽기·JSON 해석 표본은 760ms, 128ms, 111ms였다. outbox 30개, activity 27개로 대용량 본문보다 잦은 소규모 I/O를 먼저 조사할 근거다. 동기화 드라이브 자체가 모든 지연의 원인이라고 단정하지 않는다.
- 현재 Calendar 상태는 `unconfigured / oauth_client_missing`이다. Google API 왕복이 이번 지연의 원인이라는 근거는 없다.
- bridge 로그의 과거 시작/예외 누적 건수는 현재 실행의 장애 횟수로 사용하지 않았다.

## 확인된 처리 구조

1. `scripts/storage/date-transaction.mjs:136`의 큐는 날짜가 아닌 data root 전체를 기준으로 직렬화한다. 읽기도 `runStoreOperation`을 통해 lock 파일을 생성·동기화하고 `recoverPrepared`에서 기존 journal을 확인한다. 읽기와 쓰기, 백그라운드 전달이 서로 기다릴 수 있다.
2. `scripts/bridge/handoff-outbox.mjs`의 전달은 같은 store operation 안에서 기존 outbox를 열어 검사하고 외부 sink의 읽기·쓰기를 수행한다. `scripts/local-bridge.mjs:978`의 전달은 activity projection 복구 검사도 수행하며 30초마다 실행된다. 이미 처리한 모든 activity를 매번 다시 쓰는 구조는 아니다. 단일 실행 중복 방지 장치는 없지만 실제 30초 이상 겹친 실행은 이번에 입증하지 않았다.
3. `scripts/local-bridge.mjs:942`는 수동 추가의 로컬 transaction이 끝난 뒤에도 activity projection과 handoff를 기다려 HTTP 응답을 보낸다. 즉 저장 이후의 파생 파일·외부 전달 시간이 사용자 대기에 포함된다.
4. `src/ScheduleSurface.jsx:137`은 응답의 schedule을 적용한 뒤 `await refresh()`로 board를 다시 조회한다. 이 후속 조회가 느리면 입력 완료 처리도 늦어진다.
5. `src/bridge-client.js`의 요청 제한은 시도당 5초다. 지연 시 같은 request ID로 재시도하므로 중복 저장 방지는 유지되지만 응답 경로의 대기를 없애지는 못한다. `scripts/bridge/request-timing.mjs`는 GET만 측정하므로 POST 구간별 지연은 추가 계측이 필요하다.

## 다음 수정의 우선순위와 검증 기준

먼저 수동 추가의 큐 대기·로컬 commit·projection·handoff·응답과 UI 후속 refresh 시간을 분리해 기록한다. 본문·개인 경로·인증값은 계측에 넣지 않는다. 로컬 durable commit 이후 응답과 화면 반영을 먼저 끝내고, 파생 파일·외부 handoff는 중복 실행을 막는 비동기 전달로 처리하는 방향을 검토한다. 전달 pending/failed 상태와 복구 시 재전송 가능성은 유지해야 한다.

저장소의 넓은 잠금과 journal 재검사 범위는 일관성·다중 프로세스 소유권·crash recovery를 보존하면서 줄인다. fsync 제거, timeout 연장, 파일 삭제로 증상을 가리는 방식은 적용하지 않았다. 성공 응답에 이미 포함된 상태를 사용해 필수 경로의 중복 board 조회를 줄일 수 있다. 메모리 개선은 숨은 창의 생성·유지 비용을 별도로 측정한 뒤 판단한다.

수정 후에는 격리 저장소에서 병렬 조회·수동 추가·전달 지연·재시도·강제 종료 후 복구를 함께 검증하고, 운영 앱의 실제 일정 추가 시간과 메모·설정 보존을 별도로 확인해야 한다. 이번에는 코드·설정·운영 데이터 변경, 앱 종료·재시작, Windows 재부팅·로그오프, push·유료 Actions·공개 릴리스를 수행하지 않았다.
