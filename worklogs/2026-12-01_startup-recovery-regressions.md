# Daybridge 자동 시작·복구 회귀 검증

기준은 `main`의 `144b62a`, 작업 브랜치는 `codex/daybridge-recovery-regression`이다. 회사 PC에 설치할 후보의 코드와 테스트를 검증했다. 로그인·재부팅 검증은 아래 절차로 별도 수행한다.

## 발견한 공백과 수정

| 구간 | 공백과 검증 결과 |
| --- | --- |
| 중복 실행 | `startup_identity.rs:42`의 앱 뮤텍스는 설치 경로 테스트만 있었다. 별도 이름의 Windows 뮤텍스에서 두 번째 요청이 거절되고 최초 보유자가 종료한 뒤 다시 획득되는지 확인했다. `scripts/bridge/http-utils.test.mjs:5`는 쓰기 거부 후 대기 중인 요청과 다음 요청이 차례대로 처리되는지 확인한다. |
| 종료 마커·크래시 잔여 파일 | `startup_schedule.rs:82`에서 읽기 실패와 파일 부재를 구분했다. 스케줄러 진입점과 watchdog에 같은 판정을 적용했다. 이전 부팅·세션의 구조화된 마커는 복구를 막지 않는다. 현재 세션의 정상 종료, 읽기 오류, 의미를 확정할 수 없는 마커는 자동 실행을 보류한다. `process_lifecycle.rs:188`에서 오래된 프로세스 영수증과 쓰다 만 파일이 새 프로세스 확인을 방해하지 않는지 검증했다. |
| 부분 교체·롤백 | `update_install.rs:196`에서 새 앱 종료에 실패해도 파일 복원을 진행하던 동작을 수정했다. 설치 실패와 재시작 준비 실패에서 이전 실행 파일·런타임·제거 프로그램이 복원된 뒤 재실행되는지 확인했다. 설치 프로세스가 남아 있거나 새 앱 종료가 막힌 경우 현재 프로그램과 백업을 보존하고 재시작을 보류한다. 모의 테스트에서 포인터와 메모 해시를 대조했다. |
| 부팅 지연·접근 오류 | `desktop_launch.rs:8`에서 Windows 셸 호출을 모의해 준비가 늦으면 재시도하고, 15회 실패하면 마지막 오류를 반환하는지 확인했다. `scripts/bootstrap-context.test.mjs:14`는 포인터 지연과 `EACCES`를, `scripts/bootstrap-context.test.mjs:48`은 MARU 경로가 열리기 전의 로컬 상태와 이후 연결 판정을 확인한다. |

## 실행 결과

- Windows Rust 1.98.1에서 `cargo test --locked --manifest-path src-tauri/Cargo.toml` 통과. 81개 통과, 실패 0개. 마커 경로 오류와 새 앱 종료 실패는 수정 전 각각 재현했다.
- Windows Node 24.19.0에서 `node scripts/test-all.mjs` 통과. 테스트 파일 53개, 테스트 240개 통과, 실패 0개. Rust 컴파일과 겹친 실행에서는 기존 다중 프로세스 저장 테스트가 2초 잠금 대기 한도에 도달했다. 해당 테스트를 단독으로 재실행한 뒤 전체 스위트도 별도로 통과했다.
- 실제 Windows 앱, 자동 시작 등록, 재부팅은 회사 PC 확인 범위다. 업데이트 감시자 자체가 중단되거나 전원이 끊긴 경우에는 [업데이트 진단 절차](../docs/AUTOMATIC_UPDATES.md)에 따라 `result.json`과 백업으로 상태를 확인한다.

## 회사 PC에서 재부팅 후 5분 점검

재부팅 전에 작업과 메모를 저장한다. 검증할 설치본의 버전과 리비전을 알아 둔다. 재부팅 후 이전 부팅의 종료 마커까지 확인하려면 재부팅 전에 트레이 메뉴에서 Daybridge를 정상 종료한다. 로그인 시점부터 시간을 잰다.

| 시간 | 할 일과 통과 기준 |
| --- | --- |
| 0:00–1:00 | 로그인 후 Daybridge가 자동으로 표시되는지 확인한다. 일정과 메모를 읽기 전용으로 열어 기존 자료가 보이는지 확인한다. 아래 상태 조회에서 `service`가 `daybridge`, `status`가 `ok`인지 보고 `instanceId`와 `dataDir`를 기록한다. 지연이 있으면 최초 표시 시각을 남긴다. |
| 1:00–2:00 | 시작 메뉴에서 Daybridge를 두 번 연다. 위젯 한 개, `--desktop-ui` 한 개, `--process-supervisor` 한 개가 유지되고 브리지 `instanceId`가 그대로면 통과다. 짧게 나타났다가 사라지는 실행 요청 프로세스는 집계에서 제외한다. |
| 2:00–3:30 | 저장 작업을 마친 상태에서 작업 관리자 **세부 정보**의 PID를 확인하고 `--desktop-ui` 프로세스 하나만 종료한다. 새 UI PID와 브리지 `ok`를 확인한다. 기존 일정·메모 내용과 `dataDir`가 유지됐는지 확인한다. |
| 3:30–4:30 | 트레이 메뉴에서 정상 종료한다. 20초 뒤에도 위젯과 UI 프로세스가 종료 상태면 통과다. 시작 메뉴에서 다시 열어 위젯 한 개가 돌아오는지 확인한다. |
| 4:30–5:00 | 로그에서 이번 로그인 이후의 `app_started`, `process_watchdog_started`, 강제 종료 뒤의 `process_relaunch_started`를 확인한다. 자동 시작에 실패했으면 같은 시각의 `desktop_launch_failed`, `runtime_location_failed`, `scheduled_task_registration_error`를 확인한다. 정상 로그인에서 네트워크가 바로 연결됐으면 지연 재현 여부는 미확인으로 기록한다. |

아래 명령으로 브리지 상태와 프로세스 PID를 조회할 수 있다. 로컬 로그는 `%APPDATA%\com.daybridge.widget\logs`의 `runtime-events.ndjson`, `launch-events.ndjson`, `keep-alive-events.ndjson`이다. `app_started`의 `version`과 `revision`으로 검증한 설치본을 식별한다.

```powershell
Invoke-RestMethod 'http://127.0.0.1:39393/api/health?mode=liveness' -TimeoutSec 3 |
  Select-Object service, status, instanceId, dataDir, configurationMismatch
Get-CimInstance Win32_Process -Filter "Name='daybridge.exe'" |
  Select-Object ProcessId, CommandLine
```

5분 주기 작업의 실제 발동은 이번 로그인 시간대에 실행 이력이 확인됐을 때 통과로 기록한다. 업데이트 실패 기록이 있다면 `%LOCALAPPDATA%\com.daybridge.widget\updates`의 해당 실행 폴더에서 `result.json`의 `phase`와 `code`, 재시작된 앱 버전, 기존 자료 표시를 확인한다.
