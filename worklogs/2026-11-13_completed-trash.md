# Completed-card trash drag — 2026-11-13

The user confirmed that the missing trash interaction affected **completed** cards. The existing UI disabled dragging for that status, and the bridge separately rejected completed-card discard with HTTP 400. Both failures were reproduced before the fix: the card advertised `data-drag-enabled=false` and the new HTTP regression received 400 instead of 200.

Completed focus cards now accept dragging to the existing trash target. They remain excluded from reordering: hovering/releasing over another card does not send a move or status request. Open-card reordering and click status changes remain intact. The bridge permits completed focus-card discard using the existing persisted discard receipt; the quest's completion report is preserved and rebuilding does not resurrect the removed card. Deferred/skipped/calendar restrictions are unchanged. No helper copy or new UI control was added.

Validation:

- A Playwright mouse-input test, rather than dispatched DOM drag events, passed for completed, in-progress and planned cards. Each case produced one discard request, retained the other card and sent no accidental status/move request. Completed-card cancellation over another card also preserved completion and sent no mutation.
- Schedule move/store/carryover tests: 27 passed, including before/after completion-report equality and no resurrection after rebuild.
- Current-date rollover, reduced-motion optimistic interaction, typecheck and production frontend build passed. Final trash-hover and post-discard screenshots were inspected.
- Signed installer payload: ten checks passed. The operating app remains 0.2.214, build `7f14dc2c43fab809d1efc305d9817815128d9299`, bridge `0.2.214+c1a21312739e`. Installed executable SHA-256: `5b93832e9e117c76b0796a351f39d536de463ad53f9f8d03c3dd153670b621fd`.
- Before any user acceptance deletion, all 861 files in the authoritative pre-install snapshot remained byte-identical, with 27 completed history blocks, 17 protected files and six browser preferences preserved. Canonical Run, profile/store identity, native overlay mount/visibility and the absence of selected native/JavaScript errors were verified. No operating task was deleted by the agent for validation.

The user separately verified the current Windows widget using the item they originally intended to remove and confirmed that both the trash target and discard work normally. This is operating user acceptance, separate from fixture mouse checks. The preservation comparison above was performed before that intended user deletion. The verification server is stopped. No Windows reboot, scheduled task/service or public release was performed.
