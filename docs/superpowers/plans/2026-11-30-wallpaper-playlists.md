# Wallpaper playlists implementation plan

**Goal:** Play ordered, named collections of library wallpapers on the desktop with a crossfade.
**Spec:** [Approved behavior](../specs/2026-11-30-wallpaper-playlists-design.md).
**Architecture / stack:** Shared TypeScript reducer for local state, one Electron main-process timeout, decoded image layers per desktop surface, React manager controls. Reuse local wallpaper IDs and existing trusted manager dispatch; no new dependencies.

1. **State and scheduling.** Add `shared/slideshow.ts`, extend `AppState.slideshow` and `Action` with create/update/delete/play/pause/step. Validate IDs, intervals and list structure, clean up references when a wallpaper is deleted. Exclude lists from minified renderer state and portable content backups. Add `electron/slideshow-clock.ts` and integrate it with broadcast, desktop lifecycle and shutdown. Test old profiles, empty/single lists, removal, paused stepping and superseded timer callbacks in `tests/slideshow.test.ts`.
2. **Rendering.** In `src/wallpaper.ts` replace immediate `src` swaps with a reusable decoded-image crossfade. Maintain an opaque base, invalidate stale decodes, release old layers, respect reduced motion. Preserve layout guides and native widget focus while updating their scene backgrounds.
3. **Manager.** Add a playlist player under `src/components/` with a settings switch and library shortcut in `src/App.tsx`. Keep editor selection local to the manager. Use stacked artwork, transport controls, named list editing, interval presets, multi-selection, order/removal and clear empty states. Reuse the same reducer/API for previews.
4. **Verification and delivery.** Use an isolated Electron profile to exercise real manager controls, automatic progression with manager hidden, multiple screens, fade completion, deletion and restart. Run unit tests, typecheck and production build, then package v0.12.0 x64 side-by-side and verify SHA-256.
