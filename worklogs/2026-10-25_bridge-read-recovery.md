# Schedule read delays and bridge recovery

Scope: investigate the newly reported three-surface schedule timeouts at 2026-10-25 15:08 KST, preserve active data, and make only evidence-grounded fixes. The earlier fifteen successful requests cover their earlier observation window only.

The installed 0.2.194 application owns the bundled bridge listening on 39393. The active data pointer and health data directory agree with the migrated workspace. At 15:08 the three schedule timeout events have no concurrent native restart event. Earlier 13:36 logs show watchdog and WebView recovery overlapping and replacing a responsive bridge twice. These are distinct observations; the historical first I/O stall is not proven by the replacement logs.

The new read-only live probe reproduced latency: health completed in 46–438 ms while schedule reads took up to 9844 ms, and two other reads exceeded the probe's 12-second limit. This observation overlapped local build/test load and does not prove what triggered the 15:08 incident. All 109 protected memo, pointer, schedule, board, event, activity and configuration files retained their hashes. No operating process was manually stopped or restarted for this probe.

Implementation plan and acceptance:

- [x] Serialize native startup/recovery and recheck health after acquiring the gate. Recovery reuses a bridge that became healthy; only initial startup retains the older-runtime replacement path. Run the blocking recovery work off the UI thread.
- [x] Share only identical pending schedule reads across surfaces, keyed by data root, date and origin. Keep no completed-response cache. Every other store operation introduces a barrier, so later reads cannot join a snapshot from before a mutation.
- [x] Record slow read timing as pre-handler wait, handler time, status and disconnect state. Allowlist route names and exclude query strings, content, paths, credentials and notes.
- [x] Test concurrent recovery and real HTTP live-lock contention, mutation barriers, retry/error behavior and data preservation. Final native suite: 59 passed. Related Node suites: 40 distinct tests passed. An earlier parallel run had two fixture startup timeouts; the complete affected suites passed when run serially. Type check and frontend build passed using existing dependency executables. The frontend asset identities are unchanged.
- [ ] Build and independently validate a signed local operational candidate; confirm operational application separately from source tests.

The cost API returned HTTP 404, so current Actions spend/budget could not be verified. No paid workflow, remote push or public deployment is authorized by this evidence. Dependency auto-purge/reinstallation was not accepted: the copied dependency tree works with its existing executables. Operational installation and publication remain separate from local implementation/testing, and current installation is still 0.2.194 at this checkpoint.
