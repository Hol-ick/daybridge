# 2026-12-18 Overlay GPU & Canvas Optimization

## Summary
- Eliminated continuous idle GPU compositing caused by the always-running `overlay-title-marquee` infinite CSS animation across both the collapsed summary card and hidden expanded schedule rows.
- Shrunk the default native overlay transparent canvas from `760x720` (`547,200 px`) to the actual maximum card footprint `288x520` (`149,760 px`, `-72.6%` surface area) while keeping the fixed-canvas `SetWindowRgn` expand/collapse animation contract intact.
- Preserved the centered `720x680` settings modal viewport by bounding `set_overlay_interaction_region` dynamically against `SETTINGS_MODAL_OPEN` and allowing `maxWidth: 720, maxHeight: 680` in `tauri.conf.json`.

## Changed Files
- `src/schedule/NowFocusOverlay.module.css`: Disabled idle animation on `.titleTrackMoving` (`animation: none`) and enabled `overlay-title-marquee` only on `:hover` / `:focus-visible` (respecting `prefers-reduced-motion: reduce`).
- `src/desktopWindow.js` & `src/desktopWindow.test.mjs`: Updated `OVERLAY_CANVAS_WIDTH` / `OVERLAY_CANVAS_HEIGHT` to `288x520` and aligned interaction region unit tests.
- `src-tauri/tauri.conf.json`: Set `overlay` window default/min size to `288x520` and max size to `720x680`.
- `src-tauri/src/main.rs`: Updated `OVERLAY_CANVAS_WIDTH`/`HEIGHT` to `288x520`, added `overlay_region_bounds(settings_open)` so settings mode still clamps to `720x680`, and added unit test `overlay_region_bounds_stay_compact_until_settings_open`.
- `scripts/native-overlay-bounds.test.mjs`: Added contract test verifying compact canvas sizing and no idle infinite marquee animation.

## Verification
- `pnpm check`: pass
- `pnpm test` (54 suites): pass
- `pnpm build`: pass
- `cargo test`: 91 passed, 0 failed
