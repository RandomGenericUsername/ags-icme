---
id: REQ-014
title: "Render the real bar on the workbench canvas from the bar's descriptor via the platform desktop kit"
kind: requirement
status: in-progress
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-014/
branch: ticket/REQ-014-descriptor-driven-canvas
---

# Render the real bar on the workbench canvas from the bar's descriptor via the platform desktop kit

## Requirement

The canvas must mirror the REAL bar, not a demo table. `ags-bar` v0.6.41 emits
`$XDG_STATE_HOME/ags/bar-layout.json` (order, live conditionals, real settings
panel rows); `ags-platform` v1.5.0 ships the shared desktop kit
(`DesktopBarDescriptor`, `BarShell`, `IconSlot`, `AudioWidget`/`AudioRow`,
`PanelShell`, `PanelRow`, `PanelOpener`, `renderDesktopBar`, `DesktopNodeView`,
`style.css`). The workbench reads the emitted descriptor, adapts it to the
platform descriptor, and renders the bar + panel through `renderDesktopBar` /
`DesktopNodeView`.

- Remove the demo `APP_LAYOUT` / `PANEL_ROWS` / `PANEL_CONTROL_ID` tables. Slots
  derive from the descriptor's real nodes.
- Widgets are inert except the icon slots: each slot node's controller is
  attached by `nodeId` and resolves `(group, surface, stateKey)` to
  `engine.slotBytes` (art) and the group-scoped popover (click).
- The descriptor's `panel-opener` node toggles the panel; the panel starts
  closed.
- A missing/unreadable descriptor shows a visible, honest notice ("bar layout
  descriptor not found - start the bar") and no fake layout.
- Include the kit stylesheet; delete the workbench's local copies of the
  bar/panel styling the kit now owns. No widget re-implementation.
- The corpus popover (group-scoped, style-filtered grid, fixed state map,
  placeholders) is unchanged.

## Acceptance

- [ ] A compiled-in descriptor fixture (the bar emitter's real output shape)
  renders every declared node exactly once.
- [ ] Every slot node maps to exactly one `(group, surface, stateKey)` and to a
  `slotBytes` call.
- [ ] The panel is closed by default and opens from the `panel-opener` node.
- [ ] No local presentational duplicates remain (no `APP_LAYOUT`,
  `PANEL_ROWS`, `wb-bar`, `wb-panel`, `wb-prow`, `wb-spot`, `wb-panelctl`).
- [ ] Missing/unreadable descriptor path shows the honest notice.
- [ ] The 10 existing fixtures stay green (adapted to the descriptor) plus a
  new descriptor-driven canvas fixture.
- [ ] `make gates` is green (local typecheck + bundle included).
- [ ] Annotated tag `v0.12.0` after the gates; `v0.11.2` is never moved.
