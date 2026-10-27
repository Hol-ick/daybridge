# 추가 메모리 절감과 바탕화면 바로가기 — 2026-10-27

## 목표·근거·순서

사용자는 기능 손실 없이 추가 메모리 절감, 메모·설정 보존, 운영 설치와 실제 재측정, 바탕화면 바로가기 억제를 요청했다. main `db1f9c2`에서 시작하며 기존 untracked 14개는 보존한다. 공개 릴리스·push·유료 Actions·Windows 재부팅/로그오프는 하지 않는다.

현재 0.2.206의 5회 표본은 private commit 중앙값 339.4MiB와 summed working set 229.6MiB다. PowerShell 복구 감시자 하나의 private commit은 약 72.6MiB다. 이전 작업 때의 working set보다 낮아 페이지 상주량이 변한 상태이므로, 같은 버전을 안전하게 다시 시작한 뒤 새 버전과 같은 시작 후 대기 조건에서 비교한다. 메모리 강제 비우기나 GPU/렌더링·기능 비활성화로 수치를 낮추지 않는다.

- [x] 앱·bridge 소유권, supervisor 구조, 저장 pointer와 복구/update 계약을 읽고 현재 5회 표본·runtime/memo/settings 보존본을 확보한다.
- [ ] PowerShell 상주 감시를 같은 EXE의 native 경량 모드로 바꾼다. 앱 수명 kernel mutex를 읽기 전용으로 확인해 3회 연속 부재 때만 canonical 앱을 복구하고, 명시 종료·Run 소유권 변경·조회 실패·중복 감시자·업데이트 handoff를 보존한다.
- [ ] NSIS POSTINSTALL hook으로 실제 앱 target인 desktop link만 제거하고 finish callback의 새 desktop link 생성을 막는다. 기존 Start menu·Run은 보존한다.
- [ ] native 정책/실제 kernel liveness·관련 regression과 서명 payload 검증을 마친 뒤 0.2.207 운영 설치한다. 설치 EXE는 추출 payload hash와 대조한다.
- [ ] 운영 앱의 idle 상태에서 메모리 5회 중앙값·소유 프로세스 전체를 비교한다. 복구 감시자를 새 앱의 descendant가 아니어도 포함한다. 실제 강제 종료 후 복구와 보존 검증을 수행하고, desktop 부재와 Start menu/Run을 확인한다.

Private 보존본·측정·설치 receipt는 memory2-20261027에 둔다. 공유 문서에는 메모·설정 원문과 머신 절대 경로를 넣지 않는다. Working set은 공유 페이지 중복을 포함할 수 있고 private commit은 물리 RAM만을 뜻하지 않는다. 실제 UI/Windows 로그인과 로그/소유권/메모리 관측을 구분한다.
