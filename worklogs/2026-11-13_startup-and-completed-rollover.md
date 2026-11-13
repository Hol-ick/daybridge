# Startup and completed-card rollover — 2026-11-13

The operating app remains version **0.2.214**, with revised build `6d3d94f2f0747a368a93697c38e1dfa64b97e509`. The user requested this version on Windows startup, no new scheduled task and no immediate reboot.

## Startup

HKCU Run and the Start Menu shortcut both select the canonical installed executable, not a checkout or temporary candidate. No Daybridge disabled entry was found under HKCU/HKLM StartupApproved Run, Run32 or StartupFolder. No additional Daybridge startup shortcut or desktop shortcut was present. The existing home runtime-location hint selects the same physical pointer, profile and schedule store in launcher and desktop contexts. These files exist and the running bridge confirms the selected store without a configuration mismatch.

The revised signed package was installed, then the canonical startup command was executed in a normal app restart. Native logs confirm the revised build, overlay mount and visible/non-cloaked/on-screen state. The user separately confirmed current widget visibility and expansion. This verifies the startup configuration and ordinary launch; an actual future Windows reboot/login remains untested by instruction. No scheduled task/service or follow-up automation was created.

## Completed cards

ScheduleSurface previously calculated the current date only during renders while its child clock updated independently. Its minute refresh could keep requesting the captured previous date. A KST-midnight timeout now updates the parent date, the existing minute refresh checks it, and focus/visibility events re-check it after suspension. This adds no frequent background polling. An older date's delayed load/report response cannot replace the new day's schedule. Completed cards from an earlier date are omitted immediately, including while today's bridge response is pending; same-day completion remains visible. Existing carryover continues to retain unfinished work and exclude completed work.

This is a presentation change, not deletion of completion history. No new helper copy, control, preference or UI setting was added.

## Validation

- KST-boundary and carryover unit tests: 10 passed; carryover HTTP regressions: 8 passed.
- Isolated rendered widget: completed and unfinished cards before midnight; completed card absent with the next-day response held; unfinished card retained; next-day load; date re-check after a suspended day; no page errors. Both final images were inspected. Windows time was not changed.
- Existing optimistic interaction checks passed with reduced motion: immediate projection, held reply, rollback/retry, rapid same-card and different-card sequencing, automatic next-task start and no redundant board reads. The animation-position assertion also fails on the unchanged baseline in the current browser; no unrelated animation change was made.
- Typecheck and frontend build passed. The signed installer passed the ten extracted-payload checks, native signature verification and actual installation. Installed executable SHA-256: `fb97e2b1ade37ff5665e6868f2b9821d1db2eaeaa12a0da73db7aca75ac6a720`.
- Final authoritative snapshot/restart: 857 existing runtime files are byte-identical, 27 completed history blocks are preserved, 17 protected pointer/profile/memo/settings files and six browser preference values match. Current native session has no selected bootstrap/context/JavaScript errors.

The private preservation utility initially selected a legacy AppData pointer. That snapshot was not used to restore or overwrite any user data. It was corrected to use the app's pinned physical pointer; the reported preservation result is from the authoritative snapshot and subsequent verification restart. Likewise, packaging signing used the existing protected key's physical location when the current shell no longer exposed its legacy alias. No key was created or replaced, and no key material was recorded.

The operating app is running normally. Build/source and operating acceptance are complete; no Windows reboot/logoff, public release, new scheduled task or new service was performed.
