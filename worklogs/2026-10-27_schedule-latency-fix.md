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
- [ ] 서명된 새 버전을 만들고 추출 payload 실행 검사를 통과시킨다. 운영 소유권·편집 중 상태·프로그램 복구본·사용자 파일을 확인한 뒤 설치한다.
- [ ] 운영 앱/bridge/pointer/Run/원본 메모·설정을 다시 확인하고 같은 방식의 추가 속도를 비교한다. 최종 UI의 추가 완료 흐름과 렌더도 확인한다. 시험 블록은 제거하고 결과·제약을 기록한다.

## 수정 전 운영 표본

| 표본 | 저장 응답 | 후속 board 조회 | 기존 폼의 합산 대기 |
|---|---:|---:|---:|
| 1 | 5,930ms | 620ms | 6,550ms |
| 2 | 2,681ms | 508ms | 3,189ms |
| 3 | 2,632ms | 511ms | 3,143ms |

합산 대기는 기존 UI가 순차적으로 기다리던 두 HTTP 작업의 합이다. 실제 마우스 클릭부터 화면이 그려질 때까지의 측정과는 구분한다. 임시 블록 제거와 원래 블록 ID 보존을 재조회로 확인했다. 전체 작업의 운영 반영·성능 인수는 아직 진행 중이다.
