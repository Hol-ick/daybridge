# Stable trash target for every task status — 2026-11-13

The widget appended a trash row during dragging and added its height to the native interaction region. Deferred and skipped tasks also remained excluded by both the card drag gate and the discard API.

The existing 64px summary/timer region now becomes the trash target only during a task drag, and returns to the title/timer after release or cancellation. No additional row, reveal motion or window height is introduced. The dragged preview is hidden while over the trash target so the release label stays legible. Planned, in-progress, completed, deferred and skipped tasks can all be discarded. Closed tasks still cannot be reordered; external calendar availability remains read-only.

Validation before packaging:

- Real Playwright mouse drags passed for all five task states. Surface and original card geometry remained stable during drag and hover; the trash exactly occupied the original summary rectangle. Closed-state cancellation restored the timer, preserved the card and sent no mutation. Each accepted drop sent one discard and no accidental status/move request.
- Backend move/store/carryover regressions: 29/29 passed, including completed/deferred/skipped discard, preserved report bytes and no resurrection after rebuild.
- Date rollover, immediate optimistic status display, failed-save rollback/retry, rapid queued clicks, typecheck and frontend build passed. Final before/hover images were opened and inspected.
- Source build: `6980c4b1f07b1f2fd43a9db091446b7044e3bb2c`. Operating 0.2.214 is installed with bridge `0.2.214+eb951a9d1e4e`. Signed installer payload checks passed 10/10, signature and installed executable equality were verified. Before user acceptance deletion, all 861 runtime files, 27 completed history blocks, 17 protected memo/settings files and six browser preferences matched the stopped-app snapshot. Canonical Run/store/profile identity, one UI/guardian/owned bridge and natively visible widget were confirmed, with no selected native errors. No Windows reboot or scheduled task was introduced. No production task was deleted by automated testing.

The user confirmed on the current operating widget that the timer region becomes the trash target, the widget size stays fixed and dropping the intended task discards it normally. This is current Windows UI acceptance, separate from fixture mouse tests. Native window geometry tests also passed 5/5. The owned preview server was stopped after verification. No public release or push was performed.
