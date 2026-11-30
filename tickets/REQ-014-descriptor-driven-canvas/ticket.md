---
id: REQ-014
title: "Render the real bar on the workbench canvas from the bar's descriptor via the platform desktop kit"
kind: requirement
status: done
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

- [x] A compiled-in descriptor fixture (the bar emitter's real output shape)
  renders every declared node exactly once.
- [x] Every slot node maps to exactly one `(group, surface, stateKey)` and to a
  `slotBytes` call.
- [x] The panel is closed by default and opens from the `panel-opener` node.
- [x] No local presentational duplicates remain (no `APP_LAYOUT`,
  `PANEL_ROWS`, `wb-bar`, `wb-panel`, `wb-prow`, `wb-spot`, `wb-panelctl`).
- [x] Missing/unreadable descriptor path shows the honest notice.
- [x] The 10 existing fixtures stay green (adapted to the descriptor) plus a
  new descriptor-driven canvas fixture.
- [x] `make gates` is green (local typecheck + bundle included).
- [x] Annotated tag `v0.12.0` after the gates; `v0.11.2` is never moved.

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `lib/workbench/descriptor.ts` | new | emitted `bar-layout.json` types + validator + parse, platform-descriptor adapter (sections, unsupported `media`/`tray`/`recording`), slot derivation, node-id marker transform, metric zoom scale |
| `ui/workbench/Canvas.ts` | rewritten | mounts `renderDesktopBar` + `DesktopNodeView`, attaches the slot controller by `wb-node-<id>` markers, opener toggles the panel, missing-descriptor notice, metric-zoomed remount |
| `ui/workbench/icon-source.ts` | new | `engine.slotBytes` -> content-addressed SVG `IconSource` (the kit draws file sources) |
| `ui/workbench/Workbench.ts` | 20-160 | reads `$XDG_STATE_HOME/ags/bar-layout.json`, adapts, builds the engine slots from it; logs the honest notice |
| `lib/workbench/layout.ts` | 1-80 | demo `APP_LAYOUT`/`PANEL_ROWS`/`PANEL_CONTROL_ID` removed; types + `deriveSlots(layout)` |
| `lib/workbench/engine.ts` | 445-447 | no default layout (empty slots without a descriptor) |
| `app.tsx` | 4-10, 79 | includes `ags-platform/kit/desktop/style.css` |
| `style.css` | 590-610 | local bar/panel copies removed; slot affordance, staged outline, missing notice remain |
| `tests/workbench-fixtures.mjs` | many | 10 fixtures adapted + new `canvas` fixture |
| `tests/workbench.mjs`, `tests/corpus-fixture.mjs` | many | unit fixture uses the emitted descriptor slots |
| `tests/app-contract.test.mjs` | 240-260, 341-370 | tuple pin + descriptor/kit/no-duplicate source invariants |
| `tests/fixtures/bar-layout.json` | new | byte output of ags-bar v0.6.41 `buildDescriptor` (provenance alongside) |
| `tests/fixtures/corpus/templates/**` | new | the v1.2.0 templates the descriptor's added slots draw |
| `Makefile`, `.github/workflows/ci.yml`, `AGENTS.md`, `README.md`, `CHANGELOG.md` | - | tuple v1.5.0 / v0.14.0 and the v0.12.0 release notes |

## Evidence

Baseline: `main` at `fe8c342` (v0.11.2), worktree `.worktrees/REQ-014/`,
branch `ticket/REQ-014-descriptor-driven-canvas`.

| Claim | Command | Observed |
| --- | --- | --- |
| Fixtures | `node tests/workbench-fixtures.mjs` | `11 / 11 PASS` (syntax, paint, scope, swap, surface, import, save, byteidentity, corpus, placeholder, canvas) |
| Unit suite | `node tests/workbench.mjs` | exit 0 |
| Conformance | `CONTRACTS_ROOT=../contracts make conformance` | `pass 19 / fail 0` |
| Drift | `make drift` | `all checks passed` |
| Bundle | `make bundle` | `OK: build/ags-icme.js (1860724 bytes)` |
| Typecheck | `make typecheck` | `OK: 0 errors in the ags-icme tree` (28 tolerated `/usr/share/ags/js`) |
| Full gates | `CONTRACTS_ROOT=../contracts make gates` | exit 0 |
| Kit CSS in bundle | decode the bundle | `.settings-surface`, `.widget-icon`, `.panel-row`, `.is-inert` each present once |
| Descriptor nodes | `canvas` fixture | 13 slots, 15 declared nodes exactly once, panel closed + opener, unsupported reported |

## Descriptor render evidence

The fixture `tests/fixtures/bar-layout.json` is the real `ags-bar` v0.6.41
`buildDescriptor` output. Adapted node list (15 declared nodes):

- `start`: `workspaces` (scene default 4/1; the artifact carries an inert marker
  only).
- `center`: `clock` (time `20:14`; the artifact has no date, so the date label
  stays empty).
- `end`: `bar-audio` (volume/wallpaper/volume-medium), `bar-battery`
  (battery/wallpaper/discharging-100), `bar-bluetooth`
  (bluetooth/wallpaper/bluetooth-on), `bar-network`
  (network/wallpaper/wifi-not-connected), `bar-btop` (btop/wallpaper/btop),
  `bar-thunderbird` (thunderbird/wallpaper/thunderbird), `bar-settings`
  (settings/wallpaper/default, kind `panel-opener`), `bar-power`
  (power-menu/wallpaper/default).
- `settings-panel` rows: `panel-wifi` (settings-panel/dark-glass/wifi-signal-full),
  `panel-bluetooth` (settings-panel/dark-glass/bluetooth), `panel-hyprmod`
  (settings-panel/dark-glass/hyprmod), `panel-display`
  (brightness/dark-glass/default), `panel-audio` (volume/dark-glass/volume-medium).

Slot mapping: `slotsFromBarLayout` yields exactly those 13 icon addresses;
`tests/workbench.mjs` asserts each resolves in the corpus, `canvas` asserts each
descriptor address maps to one engine slot with the same
`(group, surface, stateKey)`. The GTK controller attaches only to widgets whose
`wb-node-<id>` marker equals an engine slot id; the panel opener is the one
`kind: "panel-opener"` id.

## Missing descriptor

`readWorkbenchDesktop()` checks `GLib.file_test` on
`$XDG_STATE_HOME/ags/bar-layout.json`; absent -> `MISSING_DESCRIPTOR_NOTICE`
(`bar layout descriptor not found - start the bar`), unreadable/invalid ->
`bar layout descriptor unreadable|invalid (...) - start the bar`. The canvas
renders only `.wb-missing` for that state: no bar, no panel, no fallback table.

## Pin values (reported, not edited)

- This repo's local/CI tuple: `ags-platform` v1.5.0 / `contracts` v0.14.0
  (`Makefile`, `.github/workflows/ci.yml`).
- The composition's `apps.yaml` icme pin is reported in the closeout; no
  `dotfiles-v3` file was edited here.

## Deviations

1. **Missing workspace count/active.** The emitted `workspaces` entry is an
   inert marker. The mirror renders the scene default `4 / 1`
   (`WORKBENCH_WORKSPACES`), pinned in the adapter and the fixture; it invents
   no other workspace data.
2. **Clock date.** The artifact carries only `HH:MM`; the kit's date label is
   empty rather than fabricated.
3. **`media`/`tray`/`recording`.** The shared kit has no component for these
   bar-owned widgets. They are returned as `unsupported` (visible to the
   caller/fixture) and never re-implemented; the ordinary bar has none of them
   present.
4. **`IconSource` bridge.** The kit draws a file/name source; the engine owns
   SVG bytes. `icon-source.ts` writes each distinct byte string to a
   content-addressed cache file (`$XDG_CACHE_HOME/ags-icme/canvas`), so a style
   flip repaints and the pure engine is unchanged.
5. **Panel Sound row.** The artifact declares it as a plain `row` (label
   `Sound`, sub `62%`) on the `volume` dark-glass group; it renders through
   `PanelRow` exactly as emitted, not as an invented slider value.
6. **Zoom.** Fit/1:1/2x scales the descriptor metrics and per-item icon sizes
   and re-renders the same kit; CSS font sizes do not scale (the previous
   canvas behaved the same way).
