---
id: REQ-016
title: "Replace the desktop-mirror canvas with a descriptor-driven icon inventory"
kind: requirement
status: in-progress
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-016/
branch: ticket/REQ-016-icon-inventory-hierarchy
---

# Replace the desktop-mirror canvas with a descriptor-driven icon inventory

## Requirement

Owner decision: the WYSIWYG desktop canvas is the wrong approach - it spends
too much effort re-drawing the desktop. The workbench becomes an icon
inventory/hierarchy: a tree of consumers -> their icons -> nested panels ->
their icons. Clicking an icon opens its manager in the right pane.

The tree is built from the bar descriptor
(`$XDG_STATE_HOME/ags/bar-layout.json`, ags-bar v0.6.44) and the warm corpus:

- **Bar** is the first consumer. Its icon slots are the first level.
- A panel nests under the icon/control its `trigger.nodeId` names (Bluetooth
  bar icon -> Bluetooth popup -> that panel's icons; settings gear -> Settings
  -> its tiles/pages -> their icons).
- Each icon row shows the resolved art, its group, where it lives (bar / panel)
  and its group count. Panels expand/collapse and show their nested icon count.
- Clicking an icon selects it and shows the SAME group-scoped, style-filtered,
  placeholder-capable manager in the right pane.
- Panels whose trigger is unsupported (the tray's `media-strip`) are listed
  honestly, never guessed.
- Corpus groups not deployed by the descriptor are NOT listed.
- A missing/unreadable descriptor shows the honest notice.

The desktop rendering path is removed: no `renderDesktopBar`,
`renderDesktopPanels`, `DesktopNodeView`, node markers, panel open stack, tick
callback, scene/wallpaper, or zoom. The corpus reader, engine, managers,
staging/drawer/save, request surface, appearance refresh and the 1280x800
default window size stay.

The tree builds from the descriptor + corpus with the warm show cache only (no
subprocess per node).

## Acceptance

- [ ] `lib/workbench/inventory.ts` builds the hierarchy purely from the
      emitted descriptor: Bar first, panels nested under their trigger,
      unsupported triggers reported, counts per node/group.
- [ ] The Bluetooth bar icon contains the Bluetooth popup, which contains its
      icon slots; the settings gear contains Settings and its pages/tiles.
- [ ] Clicking an icon node selects it and renders the existing manager in the
      right pane; selection survives corpus/palette/staging refreshes.
- [ ] Canvas/desktop rendering code and zoom are deleted, not left dead.
- [ ] Fixtures cover hierarchy/order/nesting (incl. Bluetooth), click ->
      manager, panel expansion/counts, unsupported triggers, and the
      descriptor-only group rule. Manager/staging fixtures stay green.
- [ ] `make gates` green; tag `v0.14.0` (never move `v0.13.0`); live proof under
      `/tmp/opencode/` with a clean log.

## Evidence

Baseline `main` at `3f4cece` (v0.13.0), worktree `.worktrees/REQ-016/`, branch
`ticket/REQ-016-icon-inventory-hierarchy`.

| Claim | Command | Observed |
| --- | --- | --- |
| baseline gates | `make test` | `15 / 15 PASS` + unit suites exit 0 |
