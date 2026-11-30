---
id: REQ-015
title: "Open the bar's real desktop panels on the workbench canvas from the emitted descriptor"
kind: requirement
status: in-progress
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-015/
branch: ticket/REQ-015-desktop-panels-canvas
---

# Open the bar's real desktop panels on the workbench canvas

## Requirement

`ags-bar` v0.6.43 emits `$XDG_STATE_HOME/ags/bar-layout.json` with the full
panel inventory (`panels`, ten `DesktopPanelDefinition`s: settings, the Wi-Fi
and Bluetooth pages, the Wi-Fi/Bluetooth/battery popups, the sound panel, the
tray, the sound-settings popover and the speed-test popover) plus the
declarative `state` snapshot. Each panel names the control that opens it
(`trigger.nodeId`).

The workbench canvas must render those panels from the descriptor through the
platform kit (`ags-platform` v1.6.0 `renderDesktopPanels` / `renderDesktopPanel`,
`kit/desktop/panels/*`), inert, and wire the triggers:

- clicking the bar control whose node id matches a panel's trigger opens that
  panel, anchored/stacked the way the real popup is;
- panel-internal triggers open their sub-panels (settings tiles -> pages, the
  Wi-Fi popup gear -> speed-test settings, the sound-panel gear -> audio
  settings);
- back, click-away and Esc close, and the open stack drives visibility;
- every icon slot in every panel is manageable: its address maps to the engine
  slot and opens the slot manager popover.
- no invented panels, rows or widget markup - the kit renders, the workbench
  only routes.

The existing bar canvas, slot manager popover (style filter, placeholders,
staging/drawer/save) and the missing-descriptor notice stay unchanged. A
descriptor without `panels` (the v0.6.41/42 artifact) keeps the current
single-panel behaviour.

## Acceptance

- [ ] The descriptor adapter reads `panels` + `state`; the platform descriptor
      validates and still round-trips.
- [ ] Every declared panel renders exactly once by id through
      `renderDesktopPanels`, with its declared icon slots in render order.
- [ ] Every panel slot address maps to exactly one engine slot.
- [ ] Trigger clicks open/close the right panel; sub-panel navigation and back
      are driven by the descriptor's `trigger` / `parent` / `role` fields.
- [ ] Inert rendering: zero handlers (click/toggle/slider/segment) on the panel
      tree; the canvas attaches only its own slot/trigger controllers.
- [ ] Existing 11 fixtures stay green; new panel fixtures cover render, trigger
      open/close, sub-panel navigation, panel-slot manager and inert controls.
- [ ] `make gates` green (typecheck + bundle included).
- [ ] Annotated tag `v0.13.0`; `v0.12.1` is never moved.
- [ ] Live proof: launch the app, open the settings panel and the Wi-Fi popup
      through their bar triggers, screenshot under `/tmp/opencode/`, log free of
      CRITICAL/rejections.

## Notes

- Tuple moves to `ags-platform` v1.6.0 (the panel kit); `contracts` stays
  v0.14.0. This is an app-local pin bump: no composition pin is edited.
- `apps.yaml` still names `icme` at the previous tag; the new pin value is
  reported in this ticket after the release.

## Evidence

Filled in at release.
