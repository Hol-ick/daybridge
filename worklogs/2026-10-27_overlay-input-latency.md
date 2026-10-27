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
- [ ] 관련 JS/native/typecheck/frontend build와 최종 시각 검증을 마친다.
- [ ] 서명된 0.2.208을 검증한 뒤 운영 설치하고, 실제 운영 WebView에서 반복 펼치기/접기와 메모·설정·Run·desktop 부재를 확인한다. 최종 재실행으로 debug port를 닫는다.

이 변경은 확인된 입력 대기 구조를 수정한다. 사용자 환경에서 3초가 발생한 단일 외부 원인을 확정하거나 장기 지연이 모두 사라졌다고 판정하지 않는다.
