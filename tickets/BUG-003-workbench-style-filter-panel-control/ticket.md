---
id: BUG-003
title: "Filter the variant grid by the selected style and move the panel opener off the Wi-Fi slot"
kind: bug
status: in-progress
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-003/
branch: ticket/BUG-003-workbench-style-filter-panel-control
severity: high
repro: "Open the workbench, click the wifi/network bar slot: the popover lists every style row (wifi-*-default/bold/rounded) and the click opens the connectivity panel instead of the network manager."
observed: "The variant grid is style-agnostic (network offers all rows) and `bar-network` is `PANEL_OPENER_SLOT`, so the wifi slot toggles the panel and never opens its category manager."
expected: "The grid shows only the selected style's state rows, and every slot click opens its category manager. The panel is toggled by a distinct non-slot gear control and stays closed by default."
---

# Filter the variant grid by the selected style and move the panel opener off the Wi-Fi slot

## Requirement

Two owner-reported workbench fixes:

1. **The style axis must filter the grid.** The popover currently lists every
   variant of a styled group regardless of the selected style (network offers
   `wifi-{full,high,medium,low,not-connected}-{default,bold,rounded}`), so the
   style axis does not change the grid. The grid must show only the variants
   of the SELECTED style (the state rows for that style), and the style axis
   selects the set. Keep the fixed state map and the tile semantics
   (inspect-only). Surface-bound groups (bluetooth rune/badge) keep the
   per-surface art but follow the same filtering principle.
2. **The wifi/network slot must open its manager, not the panel.**
   `bar-network` is the panel opener (`PANEL_OPENER_SLOT`), which stole the
   slot's click. Every slot click must open its category manager. The
   panel-open affordance moves to a distinct non-slot settings/gear control;
   the panel stays closed by default and toggles from that control.

Keep: tiles inspect-only, fixed state map, name-only styles,
browse-never-mutates, save-only-write, byte-identity, ASCII/SVG chrome, the
ten fixtures green.

## Acceptance

- [ ] The variant grid contains only rows of the selected style; switching the
  style changes the offered set. A styled group's default style offers no
  `bold`/`rounded` tiles.
- [ ] Staged/user styles show their state rows (loaded art or the honest
  placeholder) and imported rows stay inspectable.
- [ ] The slot click path has no panel special case: every bar/panel slot opens
  its category manager.
- [ ] The connectivity panel is toggled by a distinct non-slot gear control,
  is visually distinct from the slots, and starts closed.
- [ ] Fixtures/unit/conformance gates are updated and `make gates` is green.
- [ ] Immutable annotated tag after the fix; `v0.11.1` is never moved.
