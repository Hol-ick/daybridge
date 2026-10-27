# 메모리 사용량 절감 — 2026-10-27

사용자가 메모·설정 보존, 메모리 절감과 운영 앱 반영 후 실제 사용량 비교를 요청했다. MARU 정본 main 작업공간과 기존 untracked 14개를 확인했다. 유료 Actions·공개 릴리스·push·Windows 재부팅·로그오프는 수행하지 않는다.

현재 운영 0.2.205는 위젯 외에도 숨겨진 archive/dashboard를 시작부터 생성한다. 자식 WebView2 8개가 상주하고 모든 surface의 React·조회·timer도 실행된다. 5회 관측의 중앙값은 앱 소유 전체 working set 합계 874.0MiB, private committed memory 507.0MiB다. working set은 공유 페이지를 중복 계산할 수 있으며, private commit도 물리 RAM만을 뜻하지 않는다. 이후 같은 방식으로 비교한다. 메모리를 강제로 비우거나 다른 앱을 종료하는 방법은 사용하지 않는다.

## 계획과 완료 기준

- [x] 운영 프로세스 소유권과 창 구성·close/save/shortcut·updater readiness 의존성을 확인하고 수정 전 5회 표본을 저장한다. runtime 291파일과 native/pointer JSON 15파일을 private 보존본으로 확보한다.
- [x] 숨은 archive/dashboard를 `create:false`로 바꾸고 worker에서 직렬 생성한다. 창은 설정 정의를 재사용한다. archive는 기존 저장 완료 protocol 이후에만 파기하고 dashboard도 닫을 때 WebView를 해제한다. 위젯은 이 해제 경로에 들어가지 않는다.
- [x] updater의 미생성 창을 닫힌 상태로 해석하고, 실제 startup 생성 창만 준비 완료를 기다린다. 이전 3창 고정 대기를 제거하되 bridge 검증·서명·사용 중 회피는 유지한다.
- [x] Calendar/OAuth의 SDK 진입점을 같은 pinned 패키지의 Calendar 하위 모듈로 한정한다. 새 의존성이나 인증·권한 변경은 없다.
- [ ] native와 memo/archive/OAuth/packaging 검사를 실행하고 실제 native 창의 생성·파기·재생성 fixture를 확인한다. 메모 저장 실패 시 창을 보존하고 정상 닫기 후 재열기를 검증한다.
- [ ] 서명된 새 버전과 추출 payload 실행을 검증하고 프로그램 복구본·메모·설정을 보존한 뒤 운영 설치한다.
- [ ] 새 운영 버전에서 동일한 5회 메모리 표본과 데이터·설정·Run·bridge·위젯 표시를 확인한다. 실제 감소와 측정 한계를 구분해 기록한다.
