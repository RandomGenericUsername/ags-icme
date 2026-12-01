---
id: REQ-016
title: "Replace the desktop-mirror canvas with a descriptor-driven icon inventory"
kind: requirement
status: done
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

- [x] `lib/workbench/inventory.ts` builds the hierarchy purely from the
      emitted descriptor: Bar first, panels nested under their trigger,
      unsupported triggers reported, counts per node/group.
- [x] The Bluetooth bar icon contains the Bluetooth popup, which contains its
      icon slots; the settings gear contains Settings and its pages/tiles.
- [x] Clicking an icon node selects it and renders the existing manager in the
      right pane; selection survives corpus/palette/staging refreshes.
- [x] Canvas/desktop rendering code and zoom are deleted, not left dead.
- [x] Fixtures cover hierarchy/order/nesting (incl. Bluetooth), click ->
      manager, panel expansion/counts, unsupported triggers, and the
      descriptor-only group rule. Manager/staging fixtures stay green.
- [x] `make gates` green; tag `v0.14.0` (never move `v0.13.0`); live proof under
      `/tmp/opencode/` with a clean log.

## Evidence

Baseline `main` at `3f4cece` (v0.13.0), worktree `.worktrees/REQ-016/`, branch
`ticket/REQ-016-icon-inventory-hierarchy`.

| Claim | Command | Observed |
| --- | --- | --- |
| baseline gates | `make test` | `15 / 15 PASS` + unit suites exit 0 |
| fixtures | `node tests/workbench-fixtures.mjs` | `14 / 14 PASS` (10 manager/staging + inventory, inventory-manager, inventory-panels, inventory-honest) |
| unit suite | `node tests/workbench.mjs` | exit 0 (`workbench engine cases agree`) |
| conformance | `CONTRACTS_ROOT=... make conformance` | `pass 20 / fail 0` |
| drift | `CONTRACTS_ROOT=... make drift` | `all checks passed` |
| bundle | `make bundle` | `OK: build/ags-icme.js (1695668 bytes)` |
| typecheck | `make typecheck` | `OK: 0 errors in the ags-icme tree` (28 tolerated `/usr/share/ags/js`) |
| full gates | `CONTRACTS_ROOT=... make gates` | exit 0 (`/tmp/opencode/icme-gates-final.log`) |
| live window | `KEEP=1 scripts/live-window-check.sh --restart --dir ...` | window registered, `request show -> ok in 39ms`, `PASS` |
| live tree+manager | `grim -g '320,164 1280x800'` | `/tmp/opencode/icme-inventory-bluetooth-tree.png`, `/tmp/opencode/icme-inventory-manager.png` |
| live log | `grep -En 'CRITICAL|Unhandled promise rejection|Gjs-WARNING|no window registered'` | no matches (`/tmp/opencode/icme-inventory-live.log`) |

## What changed

| Path | Change |
| --- | --- |
| `lib/workbench/inventory.ts` | new pure consumer -> icon -> panel -> icon tree, counts, group counts, trigger nesting, honest unsupported reasons |
| `ui/workbench/Inventory.ts` | new GTK inventory pane (expanders, art previews, group/where/count badges, selection) |
| `ui/workbench/Manager.ts` | the existing manager content as a right pane (was `Popover.ts`) |
| `ui/workbench/Workbench.ts` | two-pane screen, descriptor read, selection -> manager, corpus/palette/staging refresh |
| `lib/workbench/descriptor.ts` | artifact reader + slot derivation only; canvas adaptation removed |
| `lib/workbench/layout.ts` | slot address/types + icon sizes; scene/zoom geometry removed |
| `lib/workbench/engine.ts` | manager footer text; canvas panel/zoom state removed |
| `ui/workbench/Canvas.ts`, `Popover.ts`, `icon-source.ts`, `lib/workbench/panels.ts` | deleted |
| `app.tsx`, `ui/EditorWindow.tsx`, `style.css` | no kit stylesheet, no workbench Esc routing, inventory/manager styles |
| `tests/workbench-fixtures.mjs`, `tests/workbench.mjs`, `tests/app-contract.test.mjs`, `tests/corpus-fixture.mjs` | inventory fixtures/units/conformance; canvas/panels fixtures removed |
| `README.md`, `CHANGELOG.md`, `Makefile`, `tests/fixtures/bar-layout.provenance.md` | v0.14.0 docs |
