# Process-tree recovery — 2026-10-29

The installed 0.2.212 UI and its direct-child supervisor were both missing. The historical native log ended at 2026-10-28 21:15 KST without an explicit-exit or supervisor-stop record. The original external termination trigger remains unconfirmed.

An approved operating reproduction preserved 532 runtime files and 15 memo/settings/pointer files, then terminated only the owned UI process tree. Both UI and supervisor disappeared and did not recover during 12 seconds. The baseline operating app was restored afterward.

Persistent UI and supervisor now launch separately through the interactive desktop shell. The UI also replaces a missing supervisor, while the guardian retains three confirmed missing checks and explicit-exit/update gating. Lifecycle receipts carry PID, parent, session, job membership and creation identity; held peer handles record actual exit codes and reject stale PID reuse. Supervisor heartbeats and bootstrap failure records retain evidence independently from the UI logger. No scheduled task, Windows service or additional resident interpreter is introduced.

The isolated desktop-launch smoke closes a kill-on-close launcher job and checks that the desktop-launched process survives in the same interactive session. Validation is confined to a new TEMP fixture and starts no operating UI/bridge.

Native regression: 70/70 passed after the local validation copy received its missing packaged runtime fixture. Source was copied to local validation storage to avoid slow synchronization-drive traversal; the operating data pointer is unchanged. Signed packaging, actual installation, operating process-tree/guardian/launcher-job tests and final preservation checks are still pending. No operating fix or indefinite absence of recurrence is claimed yet.
