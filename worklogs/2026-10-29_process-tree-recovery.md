# Process-tree recovery — 2026-10-29

The installed 0.2.212 UI and its direct-child supervisor were both missing. The historical native log ended at 2026-10-28 21:15 KST without an explicit-exit or supervisor-stop record. The original external termination trigger remains unconfirmed.

An approved operating reproduction preserved 532 runtime files and 15 memo/settings/pointer files, then terminated only the owned UI process tree. Both UI and supervisor disappeared and did not recover during 12 seconds. The baseline operating app was restored afterward.

Persistent UI and supervisor now launch separately through the interactive desktop shell. The UI also replaces a missing supervisor, while the guardian retains three confirmed missing checks and explicit-exit/update gating. Lifecycle receipts carry PID, parent, session, job membership and creation identity; held peer handles record actual exit codes and reject stale PID reuse. Supervisor heartbeats and bootstrap failure records retain evidence independently from the UI logger. No scheduled task, Windows service or additional resident interpreter is introduced.

The isolated desktop-launch smoke closes a kill-on-close launcher job and checks that the desktop-launched process survives in the same interactive session. Validation is confined to a new TEMP fixture and starts no operating UI/bridge.

The independent launch also exposed a second cause: the packaged development shell and Explorer resolve the same AppData spelling to different physical stores. The first installed 0.2.213 GUI read a historical store; readiness verification rejected it and stopped that attempt. The program-only rollback encountered the independent guardian's executable lock. This was an intermediate failure, now superseded by the verified 0.2.214 installation below. No data snapshot was restored.

Version 0.2.214 adds a home-directory runtime-location hint pointing to the already authoritative physical pointer and profile. The user's explicit operating-update/resumption/recovery-test approval was received, and the hint is activated. Normalizing the pointer's data-directory spelling selects the exact same existing physical directory; all other pointer fields match the preserved original. No data was moved. The other 14 original protected files and the profile remain byte-identical. Native memo and browser preference paths are already shared and are not rewritten. Corrupt or missing referenced hint files fail closed instead of silently selecting an older store.

Automatic-update readiness now travels with the independent desktop launch. Verification validates the actual new GUI's executable, creation identity, version and token instead of treating a short-lived launcher PID as the GUI. Program replacement and rollback stop the separately owned guardian before copying files. Existing memo-input gating and program-only rollback remain.

Final candidate 0.2.214 is built from `cacb272332e0b8987df1b8155639e07ae4ef599c`. Native regression: 73/73 passed. The final signed installer passed all 10 extracted-payload checks and updater-signature verification. The exact extracted executable also passed the isolated launcher-job termination test: terminating the calling job killed its launcher while the separately parented desktop validation process survived in the same session. Installer SHA-256: `9e8bc7602650db78f1353b84331b748fb65fe7335dd4511ca1d0c6d40b47fd2f`; extracted executable: `3e7619795fd63fcaa097c041b0e047aea0305bd6bb2d374a929181c0585748b5`. These are candidate checks, not operating recovery proof.

The signed 0.2.214 payload is now installed and running with bridge `0.2.214+5ecd71655db7`. Operating tests passed:

| Case | Observed result |
| --- | --- |
| First UI process-tree termination | Guardian survived; a new canonical UI/bridge mounted and reported a native visible widget after 13,328ms. |
| Guardian process-tree termination | UI remained alive; its monitor replaced the guardian after 3,094ms. |
| Second UI process-tree termination | Guardian survived; a new canonical UI/bridge became ready after 12,625ms. |
| Explicit-exit suppression | Guardian stopped; intentional UI termination was not restarted during 12 seconds. |
| Real launcher-job termination | Both persistent peers were outside the caller's exact job and remained alive after it was closed; no manual relaunch was needed. |

The deployment verifier initially misclassified regenerated `ui-process.json` and `supervisor-process.json` receipts as immutable user settings. This verification-only issue was corrected by excluding those exact two runtime receipts. Its program-only rollback also needed to wait for an owned bridge process to finish exiting before copying its executable; the private replacement procedure now waits. The final installation and preservation checks passed. No older data snapshot was restored by rollback.

Final preservation: all 559 files in the fresh stopped-app runtime snapshot remain byte-identical, all five original schedule blocks match, 15 post-normalization protected files match, and six browser preference values match. Installed executable equals the verified extracted payload; canonical Run, confirmed profile, physical pointer/data root, one UI/one guardian and a bridge owned by the UI were verified. No desktop shortcut is present. Actual app and guardian exit codes, restart requests and a live current guardian heartbeat are present in separate native logs; no selected native error events occurred in the final session.

The prior automatic-review rejection was followed by the user's explicit approval; the approved launch and operating tests have completed. Computer Use returned no targetable Daybridge window, so physical UI confirmation was requested once. The user then confirmed that the current widget is visible, expands normally and opens the memo archive with Ctrl+D. This is current user-observed acceptance, separate from native visible/mounted state and shortcut registration; historical UI confirmation was not reused. No reboot/logoff, new scheduled task/service, push or public release. The reproduced failure conditions and requested current UI acceptance passed; an indefinite absence of future failures is not claimed.
