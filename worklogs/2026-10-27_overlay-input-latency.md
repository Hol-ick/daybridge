# 위젯 클릭·펼치기 응답 지연 — 2026-10-27

사용자는 위젯 클릭·펼치기 전반이 약 3초 늦다고 보고했다. 운영 0.2.207, main 7ac3dfe에서 시작하며 메모·설정·바탕화면 바로가기 억제를 보존한다. 실제 루트와 preflight PASS, 기존 untracked 14개를 확인했다. 공개 릴리스·push·유료 Actions·Windows 재부팅은 하지 않는다.

## 관찰과 원인 범위

- 재실행 후 실제 운영 WebView에 task-local loopback CDP로 연결했다. 순수 펼치기 3회의 click→DOM/paint 관측은 160/87/91ms, native 읽기 IPC는 24.5/3.5/2.7ms였다. 사용자가 보고한 3초가 이 짧은 관측에서 계속 재현된 것은 아니다. 이 측정은 Windows의 실제 마우스 입력 대기 전체를 증명하지 않는다.
- frontend는 native region Promise의 finally에서만 setExpanded(true)를 호출한다. region command는 UI thread에서 log writer mutex와 파일 I/O까지 기다린 후 ACK한다. native telemetry 명령도 sync UI handler에서 로그와 readiness 처리를 수행한다. 따라서 느린 창 제어/로그 ACK가 화면 반응의 선행 조건이며, 오래된 펼치기 ACK가 뒤늦게 도착하면 접기보다 우선하는 race도 있다.
- 운영 WebView의 invoke 함수는 immutable이라 시험용 대입으로 응답을 지연시키는 시도는 적용되지 않았다. 그 private 결과는 invalidFaultInjection으로 명시했다. 이를 사용자 지연 재현 증거로 쓰지 않는다.
- 공식 Tauri mockIPC를 사용하는 격리 브라우저에서 native region 응답을 계속 보류하면 기존 화면의 400ms 펼치기 검사가 false로 실패한다. 실제 사용자 데이터와 운영 API로 쓰기는 하지 않는 fixture다.

## 변경·검증 순서

- [x] 메모·설정·runtime private 보존본을 확보하고 실제 운영 baseline을 읽는다. 디버그 endpoint는 loopback task-local로만 켰으며 최종 운영 재실행 때 제거한다.
- [x] 펼치기는 즉시 state를 바꾸고 layout effect에서 native region을 요청한다. 네이티브 응답은 state를 덮어쓰지 않는다. 접기 transition과 native click-through 영역은 유지한다.
- [x] native region 적용 뒤의 로그 I/O를 worker로 넘기고 telemetry command도 async worker에서 기록한다. 로그 이벤트와 surface-ready 계약은 유지한다.
- [x] 보류된 reply/늦은 reply/실패 응답 fixture에서 즉시 반응·접기 보존·오류 처리 검사를 통과했다. 최초 green 펼치기 127ms.
- [x] 관련 JS/native/typecheck/frontend build와 최종 시각 검증을 마친다.
- [x] 서명된 0.2.208을 검증한 뒤 운영 설치하고, 실제 운영 WebView에서 반복 펼치기/접기와 메모·설정·Run·desktop 부재를 확인한다. 최종 재실행으로 debug port를 닫는다.

이 변경은 확인된 입력 대기 구조를 수정한다. 사용자 환경에서 3초가 발생한 단일 외부 원인을 확정하거나 장기 지연이 모두 사라졌다고 판정하지 않는다.

## 운영 반영 결과

소스 `463538ae05d6a423ad6eb3fd3e4db038325523d8`의 서명된 **0.2.208**을 실제 운영 설치했다. Native 69/69, 관련 JS 21/21, TypeScript, Vite build, 독립 추출 payload 10검사가 통과했다. 설치 EXE hash는 검증한 payload와 일치한다. 최종 fixture는 103ms에 펼쳐졌고 보류된 native reply, 늦은 reply, 실패 reply의 상태/오류 처리가 통과했다. 펼친/접힌 최종 fixture 이미지를 실제 열어 배치·잘림을 확인했다.

설치된 운영 UI 소유 프로세스의 자식 WebView라는 것을 확인한 loopback 연결에서 실제 위젯을 5회씩 펼치고 접었다. 펼치기 click→DOM update+2 frames는 **168/90/54/54/67ms**, 접기는 **64/45/75/57/76ms**였다. DOM 변경 자체는 펼치기 1.7~3.5ms였다. 이 숫자는 완전한 CSS animation 종료까지의 시간이 아니다. 실제 운영 expanded 이미지도 애니메이션 종료 후 열어 확인했고 기존 light palette와 카드/도구/하단 요약의 배치가 유지됐다. 테스트는 CDP 입력이며 Windows의 물리 마우스 입력 전 구간을 대체하지 않는다. 현재 짧은 관측에서 3초는 재현되지 않았다.

측정 후 정상 실행으로 다시 시작해 9338 diagnostic/5188 preview listener가 모두 닫힌 것을 확인했다. 실제 새 운영 identity는 `0.2.208+e510c854b2e6`, native 로그의 revision은 위 source와 일치한다. 원래 runtime 295파일 모두 byte-identical, 일정 5개 전체 block 내용 동일, memo state/archive 2파일·보호 JSON 15파일 hash 동일, 브라우저 preference 6항목 동일, pointer/profile/Run canonical과 위젯 native 표시·단축키 등록 정상이다. Desktop shortcut은 없고 Start menu target은 유지됐다. source의 native 경량 감시자/보조 창 해제 구조와 메모 저장 protocol을 유지했다.

근거는 private latency208의 input-red/input-green, before/after-interaction, input-summary, native/related/typecheck/frontend-build, payload, installation-208, normal-restart, preservation-result, cleanup-shortcuts, after-standard 자료다. 최초 backup utility의 297은 dot directory 2개를 포함한 집계이고 실제 파일은 295개다. 로그 원본은 보존했으며 Windows 재부팅·로그오프·공개 릴리스·push·유료 Actions를 실행하지 않았다. 실제 마우스 체감 확인에서 사용자는 반응이 거의 없다고 답했다. 이 문제는 미해결이며 CDP 수치를 물리 입력의 정상 동작으로 인정하지 않는다. Windows hit-testing과 입력 전달을 추가 조사한다. 사용자 보고의 간헐 3초가 장시간 사용까지 완전히 사라졌다고 확정하지 않는다.

## 사용자 재검증 실패 후 추가 조사

실제 마우스에서 거의 반응이 없다는 사용자 보고를 받았다. native Win32 WindowFromPoint를 읽은 한 시점에는 위젯의 세 지점이 모두 ShellExperienceHost의 새 알림 CoreWindow로 매핑됐다. 후속 조회에서는 그 알림 창이 cloaked/zero-height 상태여서, 일시적인 toast 가림과 지속적인 클릭 전달 문제를 구분해야 한다. 다른 앱·알림 설정을 변경하거나 종료하지 않았다. 지원 CUA inventory에도 Daybridge tool window는 여전히 노출되지 않는다.
