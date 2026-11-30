---
id: BUG-003
title: "Filter the variant grid by the selected style and move the panel opener off the Wi-Fi slot"
kind: bug
status: done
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

- [x] The variant grid contains only rows of the selected style; switching the
  style changes the offered set. A styled group's default style offers no
  `bold`/`rounded` tiles.
- [x] Staged/user styles show their state rows (loaded art or the honest
  placeholder) and imported rows stay inspectable.
- [x] The slot click path has no panel special case: every bar/panel slot opens
  its category manager.
- [x] The connectivity panel is toggled by a distinct non-slot gear control,
  is visually distinct from the slots, and starts closed.
- [x] Fixtures/unit/conformance gates are updated and `make gates` is green.
- [x] Immutable annotated tag after the fix; `v0.11.1` is never moved.

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `lib/workbench/engine.ts` | 253-265 | `VariantTile` gains `state` + `hasRow` |
| `lib/workbench/engine.ts` | 568-608 | `templateForState` resolves art by state/style (the row lookup moved out of `artFor`) |
| `lib/workbench/engine.ts` | 659-709 | `renderState`, `stateKeys`, `tilesForStyle` (the filtered grid) |
| `lib/workbench/engine.ts` | 806-835 | the tiles model is built from `tilesForStyle(selected style)`; a hollow styled state is the honest placeholder |
| `lib/workbench/layout.ts` | 106-113 | `PANEL_OPENER_SLOT` replaced by the non-slot `PANEL_CONTROL_ID = "bar-panel-control"` |
| `ui/workbench/Canvas.ts` | 84-95 | every bar slot click calls `props.onSlot`; no panel special case |
| `ui/workbench/Canvas.ts` | 102-118, 190 | distinct gear control appended to the bar, open-state class, zoom-sized glyph |
| `ui/workbench/Popover.ts` | 169-171, 211-235 | section names the selected style; hollow style states get no pin/delete tools |
| `ui/workbench/glyph.ts` | 97-101 | `GLYPHS.gear` SVG chrome |
| `style.css` | 610-623 | `.wb-panelctl` filled/outlined pill, `.wb-panelctl-on` open state |
| `tests/workbench.mjs` | 12, 210-275, 520-534 | filtered-grid unit cases + non-slot panel control |
| `tests/workbench-fixtures.mjs` | 29, 118-127, 144-158, 176-191, 352-366 | paint/scope/swap/import fixtures updated for the filtered grid and control |
| `tests/app-contract.test.mjs` | 340-353 | source invariant: no slot-id panel branch; separate control |
| `README.md`, `CHANGELOG.md` | - | workbench behaviour and the v0.11.2 entry |

## Evidence

Baseline: `main` at `1051066` (v0.11.1), worktree `.worktrees/BUG-003/`,
branch `ticket/BUG-003-workbench-style-filter-panel-control`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create BUG-003 workbench-style-filter-panel-control` | exit 0; `worktree=.worktrees/BUG-003/`; `branch=ticket/BUG-003-workbench-style-filter-panel-control` |
| default grid is the default style only | `node -e` harness over `Workbench` + `CORPUS` (below) | `bold-or-rounded-in-default-grid=false`; `network-default-tiles=wifi-full-default,wifi-high-default,wifi-medium-default,wifi-low-default,wifi-not-connected-default,wifi-no-internet-default,ethernet-connected-default,ethernet-no-internet-default,ethernet-not-connected-default` |
| the five wifi state rows | same harness | `signal-level=5`; exactly `wifi-{full,high,medium,low,not-connected}-default` |
| the style axis selects the set | same harness | bold pick -> `wifi-full-bold,wifi-high-bold,wifi-medium-bold,wifi-low-bold,wifi-not-connected-bold,wifi-no-internet-bold,ethernet-connected-bold` (no default/rounded rows) |
| surface-bound filtering | same harness | bar bluetooth -> `bluetooth-on,bluetooth-off`; panel bluetooth -> `bluetooth-on-badge,bluetooth-off-badge` |
| the panel control is not a slot | same harness | `panel-control-is-slot=false slots=9`; `panel-closed-by-default=true` |
| the wifi slot opens the manager | source + conformance | `Canvas.ts:89` is `button.connect("clicked", () => props.onSlot(slot.id, button))`; `make conformance` test `every workbench slot opens its manager and the panel has a separate control` passes; `workbench.open("bar-network")` -> `active-slot=bar-network mode=tiles title=network - bar slot` |
| the panel toggles from the control | same harness | `toggle-from-control=true visible=true`; a second click is the documented `togglePanel()` close |
| gates | `CONTRACTS_ROOT=… AGS_PLATFORM_DEV=… make gates` | exit 0; test suites agree (`workbench engine cases agree`); fixtures `10 / 10 PASS`; conformance `pass 19 fail 0`; drift `all checks passed`; bundle `OK: build/ags-icme.js (1590080 bytes)`; typecheck `OK: 0 errors in the ags-icme tree` |

Harness (run from the repo root; output quoted above):

```sh
node --input-type=module -e '
import { Workbench } from "./lib/workbench/engine.ts";
import { CORPUS } from "./tests/corpus-fixture.mjs";
import { PANEL_CONTROL_ID } from "./lib/workbench/layout.ts";
const w = new Workbench({ corpus: CORPUS });
const m = w.open("bar-network");
console.log(w.panelVisible() === false, m.title, m.tiles.map((t) => t.variant).join(","));
w.applyStyle("network", "bold", "wallpaper");
console.log(w.popover().tiles.map((t) => t.variant).join(","));
w.open("bar-bluetooth"); console.log(w.popover().tiles.map((t) => t.variant).join(","));
w.open("panel-bluetooth"); console.log(w.popover().tiles.map((t) => t.variant).join(","));
console.log(Boolean(w.slot(PANEL_CONTROL_ID)), w.slots.length, w.togglePanel());
'
```

## Notes / deviations

- The live corpus has **nine** fixed network states, not five: besides the five
  wifi signal levels it declares `wifi-no-internet`, `ethernet-connected`,
  `ethernet-no-internet` and `ethernet-not-connected`. The default grid is
  therefore nine same-style rows; the five
  `wifi-{full,high,medium,low,not-connected}-default` rows the owner named are
  exactly present, and no `bold`/`rounded` row leaks. Restricting the grid to
  wifi only would hide real states.
- A declared style that has no row for a state omits that state's tile (it is
  not a variant of that style, and the fixed state table still resolves its
  default row). A style created in this session lists all state rows with the
  dashed placeholder until art is loaded.
- Imported rows are style-less, so they stay visible in every grid to remain
  inspectable/deletable; they are not a mix of another declared style.
- The gear control is rendered with `GLYPHS.gear` SVG (no font/Unicode icon),
  sized with the zoom, and styled as a filled/outlined pill so it reads as a
  control rather than a tenth slot. The call-site table stays nine slots.
- Composition pin (`dotfiles-v3/dotfiles/provisioning/apps.yaml`, icme entry):
  `v0.11.1` before this release -> **`v0.11.2`** is the value to bump; this repo
  does not edit the composition list.
