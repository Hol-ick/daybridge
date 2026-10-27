# 일정 상태 저장 응답성 — 2026-10-27

사용자는 물리 마우스로 위젯이 열리지만 내부 일정 상태 변경이 안 된다고 구체화했다. 펼치기 CDP 수치와 상태 저장 성공은 별도다. 0.2.208 실제 로그에는 상태 POST timeout과 busy bridge의 identity 검증 실패가 있고 schedule GET의 대기 시간이 수초 이상이었다. 원래 일정 상태를 건드리지 않는 임시 운영 일정의 네 번 저장은 1227/3142/1512/1103ms였다. 검사 후 해당 블록을 제거했으며 원래 블록 ID와 상태가 모두 같다.

## 변경과 재현

- 기존 로컬 작업의 상태 보고는 외부 inbox 재탐색을 생략하고, 로컬 트랜잭션에 불필요한 외부 연동 설정 조회도 제거한다. 누락된 작업은 계속 inbox를 읽는다. 연동 설정 검증과 전달은 백그라운드에서 유지한다.
- 과거 outbox receipt 조회는 16개 병렬 읽기 대신 한 개씩 처리해 filesystem worker를 점유하지 않는다. 모든 receipt 검증, 안정된 event ID, commit 이후 전달과 재시도, 충돌 보호는 유지한다.
- native 500ms liveness 확인은 bootstrap과 같은 작은 로컬 pointer를 동기 조회해 비동기 filesystem pool 대기로 정상 bridge를 오인하지 않는다. pointer drift/손상 검사는 유지한다. full diagnostics는 그대로다.
- 상태 응답에 commit된 board를 포함해 성공 직후 중복 GET을 없앤다. 요청 중 카드는 '저장 중'과 aria-busy로 즉시 반응하고 같은 카드의 중복 요청/drag를 막는다. 성공 전 상태를 완료로 표시하지 않으며 실패하면 원래 상태에서 재시도할 수 있다.
- 상태 변경/이동/삭제에도 queue/handler/commit/response 시간만 기록한다. 요청 본문은 기록하지 않는다.

수정 전 새 회귀 검사는 filesystem pool 점유 중 liveness 지연, 손상된 외부 설정 때문에 로컬 상태 변경이 500이 되는 문제, 상태 POST timing 누락으로 각각 실패했다. 수정 후 모두 통과했다. 연동/진단의 병렬 실행에서 시간 제한 실패가 있었고, 프로젝트의 순차 실행 정책으로 진단 10개가 통과했다. outbox restart 전달 한 검사는 부하 중 기한을 넘겼지만 독립 재실행에서 통과했다. 기존 outbox 나머지, idempotent retry, schedule 상태/auto-start 회귀는 통과했다.

표시 fixture는 저장 reply를 보류한 채 busy 표시·중복 차단을 확인하고, 실패 후 상태 보존 및 재시도 성공을 확인했다. 성공 후 board GET은 0회, page error 0개다. 저장 중/완료 화면을 실제 이미지로 열어 확인했다. 기존 native reply 지연·실패 시 펼치기 회귀도 통과했다.

## 운영 반영

다음 로컬 서명 설치본 준비 중. 현재 운영은 0.2.208이며 진단 연결이 일시적으로 켜져 있다. 설치 후 실제 저장 시간, 원래 일정/메모/설정 보존, 소유권/로그 및 진단 연결 종료를 별도로 확인해야 한다. Windows 재부팅, 공개 릴리스, push, 유료 Actions는 범위 밖이다.

### 0.2.209 측정 및 추가 원인

0.2.209 서명/payload 검증과 운영 설치는 통과했지만 상태 저장 2517/1417/1762/1587ms로 충분한 개선이 없었다. 이 결과를 완료로 인정하지 않았다. 새 시간 로그가 queue 499–965ms, commit 587–1686ms를 보여 줬다. 활성 복구 폴더에 지난 날짜의 settled journal 25개와 현재 날짜/global 2개가 있었으며, 모든 저장과 읽기에서 과거 파일의 metadata까지 재확인하고 있었다.

과거 날짜의 settled journal은 실제 복구가 필요한 prepared journal과 분리해 `.transactions/settled/`에 원본 byte 그대로 보관하도록 변경했다. 활성 journal은 계속 metadata drift/손상을 확인하고, 모든 prepared recovery가 성공한 뒤에만 과거 settled 파일을 옮긴다. 데이터 경계 밖 junction을 거부하고, 과거 날짜 일정을 다시 수정하면 새 journal을 정상 생성한다. 복구·경합·compiler 호환·새 archive 회귀를 포함한 23개 검사가 통과했다.

검증된 동일 store/date lock protocol로 운영의 과거 settled journal 25개를 보관했다. hash 대조로 모두 원본과 동일하며 활성 journal은 2개, 데이터 pointer는 동일하다. 이후 같은 0.2.209에서 네 번 상태 저장은 1317/883/975/1098ms였다. 표본 수가 적고 디스크 부하에 따라 달라질 수 있어 지연 완전 해소로 일반화하지 않는다. 이 처리가 다음 날짜에도 자동 유지되도록 0.2.210에 포함해 최종 운영 반영을 준비한다.
