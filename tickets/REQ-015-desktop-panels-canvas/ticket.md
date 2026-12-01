---
id: REQ-015
title: "Open the bar's real desktop panels on the workbench canvas from the emitted descriptor"
kind: requirement
status: done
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

The workbench canvas renders those panels from the descriptor through the
platform kit (`ags-platform` v1.6.0 `renderDesktopPanels` / `renderDesktopPanel`,
`kit/desktop/panels/*`), inert, and wires the triggers:

- clicking the bar control whose node id matches a panel's trigger opens that
  panel, anchored under the trigger;
- panel-internal triggers open their sub-panels (settings tiles -> pages, the
  Wi-Fi popup gear -> speed-test settings, the sound-panel gear -> audio
  settings);
- back, click-away and Esc close, and the open stack drives visibility;
- every icon slot in every panel is manageable: its address maps to the engine
  slot and opens the slot manager popover;
- no invented panels, rows or widget markup - the kit renders, the workbench
  only routes.

The existing bar canvas, slot manager popover (style filter, placeholders,
staging/drawer/save) and the missing-descriptor notice stay unchanged. A
descriptor without `panels` (the v0.6.41/42 artifact) keeps the current
single-panel behaviour.

## Acceptance

- [x] The descriptor adapter reads `panels` + `state`; the platform descriptor
      validates and still round-trips.
- [x] Every declared panel renders exactly once by id through
      `renderDesktopPanels`, with its declared icon slots in render order.
- [x] Every panel slot address maps to exactly one engine slot.
- [x] Trigger clicks open/close the right panel; sub-panel navigation and back
      are driven by the descriptor's `trigger` / `parent` / `role` fields.
- [x] Inert rendering: zero handlers (click/toggle/slider/segment) on the panel
      tree; the canvas attaches only its own slot/trigger controllers.
- [x] Existing 11 fixtures stay green; new panel fixtures cover render, trigger
      open/close, sub-panel navigation, panel-slot manager and inert controls.
- [x] `make gates` green (typecheck + bundle included).
- [x] Annotated tag `v0.13.0`; `v0.12.1` is never moved.
- [x] Live proof: launch the app, open the settings panel and the Wi-Fi popup
      through their bar triggers, screenshots under `/tmp/opencode/`, log free
      of CRITICAL/rejections.

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `lib/workbench/descriptor.ts` | 1-120, 98-120, 236-520, 600-700 | reads `panels` + `state`; `BAR_TRIGGER_SLOT_ALIASES` (bar layout id -> emitted slot); trigger-named bar node ids + `marker` call sites; `panelSlotSites` (every panel element slot, in render order); header-slot marker; `markNodeIds` covers `scroll`/`switch`; panel-aware zoom |
| `lib/workbench/panels.ts` | new | pure inventory index (`trigger` -> panel) + open/close stack, page/popover visibility, open-state overrides, `canOpenPanel` |
| `lib/workbench/layout.ts` | 56-74 | `CallSite.marker` (rendered kit node id; engine id stays the emitted slot) |
| `ui/workbench/Canvas.ts` | rewritten interaction half | mounts `renderDesktopPanels` inert; per-panel `${family}-surface` host box; viewport that stops natural-size window growth; trigger controllers by node id; slot manager on primary (non-trigger) or secondary (trigger); back, click-away, `escape()`; legacy v1 panel path kept |
| `ui/workbench/Workbench.ts` | 35-50, 145-160 | registers the canvas Esc handler with the window |
| `ui/EditorWindow.tsx` | 489-505, 520-535 | Esc closes the open panel stack before the window hides |
| `style.css` | 590-620 | `.wb-viewport`, `.wb-host-surface` (the host box the kit's panel body sits in) |
| `Makefile`, `.github/workflows/ci.yml`, `AGENTS.md`, `README.md`, `CHANGELOG.md` | - | tuple `ags-platform` v1.6.0 (contracts stays v0.14.0) and the v0.13.0 notes |
| `tests/workbench-fixtures.mjs` | 40-140, 800-1000 | four new fixtures: `panels`, `panels-trigger`, `panels-slot`, `panels-inert` |
| `tests/workbench.mjs` | 20-30, 160-210 | inventory slot/trigger unit checks |
| `tests/app-contract.test.mjs` | 240-250, 341-400 | tuple v1.6.0 + the panel-inventory source invariants |
| `tests/corpus-fixture.mjs` | 80-115 | exports the v0.6.43 fixture descriptor/slots |
| `tests/fixtures/bar-layout-panels.json`, `tests/fixtures/bar-layout.provenance.md` | new / updated | real v0.6.43 `buildDescriptor` output + provenance |

## Evidence

Baseline: `main` at `4f5e463` (v0.12.1), worktree `.worktrees/REQ-015/`,
branch `ticket/REQ-015-desktop-panels-canvas`.

| Claim | Command | Observed |
| --- | --- | --- |
| Fixtures | `node tests/workbench-fixtures.mjs` | `15 / 15 PASS` (11 existing + panels, panels-trigger, panels-slot, panels-inert) |
| Unit suite | `node tests/workbench.mjs` | exit 0 (`workbench engine cases agree`) |
| Conformance | `CONTRACTS_ROOT=... make conformance` | `pass 22 / fail 0` |
| Drift | `CONTRACTS_ROOT=... make drift` | `all checks passed` |
| Bundle | `make bundle` | `OK: build/ags-icme.js (2257296 bytes)` |
| Typecheck | `make typecheck` | `OK: 0 errors in the ags-icme tree` (28 tolerated `/usr/share/ags/js`) |
| Full gates | `CONTRACTS_ROOT=... make gates` | exit 0 |

## Descriptor/panel evidence

`tests/fixtures/bar-layout-panels.json` is the real `ags-bar` v0.6.43
`3026a206` `buildDescriptor(sampleLayoutState())` output (provenance beside it).
It carries the ten panels in declared order:

`panel-settings`, `panel-settings-wifi`, `panel-settings-bluetooth`,
`panel-wifi-popup`, `panel-bluetooth-popup`, `panel-battery-popup`,
`panel-audio`, `panel-tray`, `panel-audio-settings`, `panel-wifi-speedtest`.

The `panels` fixture parses + round-trips the adapted descriptor, renders all
ten through `renderDesktopPanels` (each id once, `nodeId === id`), and compares
each panel's rendered image sources in order with its declared slots. It maps
the **24** panel icon slots to engine slots by id/marker, and pins the bar
trigger ids (`settings`, `network`, `bluetooth`, `battery`, `audio-output`).
The `panels-inert` fixture walks the rendered trees and counts 0
`onClicked`/`onToggled`/`onChange` handlers (both `inert: true` and no handlers),
and asserts the tree carries kit classes only.

Trigger -> panel -> slots (from `indexPanels` + the fixture):

| Trigger node id | Panel | Notes |
| --- | --- | --- |
| `settings` (bar node) | `panel-settings` | opener; opens the ten-tile stack |
| `panel-wifi` (settings tile) | `panel-settings-wifi` | page; replaces the owner; back returns |
| `panel-bluetooth` (settings tile) | `panel-settings-bluetooth` | page |
| `network` (bar node) | `panel-wifi-popup` | popover; header slot + known-row/footer slots |
| `bluetooth` (bar node) | `panel-bluetooth-popup` | popover |
| `battery` (bar node) | `panel-battery-popup` | refused when `batteryPresent` is false |
| `audio-output` (bar node) | `panel-audio` | popover |
| `panel-audio-gear` (in-panel button) | `panel-audio-settings` | popover over its owner |
| `panel-wifi-popup-gear` (in-panel button) | `panel-wifi-speedtest` | popover over its owner |
| `media-strip` | `panel-tray` | **unresolved**: the media strip is app content the kit does not render; reported, not guessed |

## Live evidence

Launched the worktree app on the live Wayland session with
`XDG_STATE_HOME=/tmp/opencode/icme-live-state`, whose
`ags/bar-layout.json` is the v0.6.43 fixture and whose `dotfiles/` symlinks the
real state (so the composed palette + wallpaper are live):

```sh
XDG_STATE_HOME=/tmp/opencode/icme-live-state ags run -d . --log-file /tmp/opencode/icme-live-panels.log
```

| Action | Observed |
| --- | --- |
| settings gear trigger (`1518,170`) | `panel-settings` opens under the trigger; Wi-Fi/Bluetooth/Hyprmod/Display/Sound render; the gear gets the open state |
| Wi-Fi tile (`1480,250`) | `panel-settings-wifi` page opens (back header, KNOWN NETWORKS garuda-5G, IP/iface); the main view is replaced |
| Wi-Fi bar trigger (`1378,170`) | `panel-wifi-popup` opens under the network icon (header Wi-Fi / Connected to garuda-5G, Connected, Open footer) |
| click-away (wallpaper) | the stack closes; the window stays |
| Esc | the stack closes; the window stays (Esc no longer hides the workbench while a panel is open) |

Screenshots: `/tmp/opencode/icme-panels-settings.png`,
`/tmp/opencode/icme-panels-wifi-page.png`,
`/tmp/opencode/icme-panels-wifi-popup.png`, `/tmp/opencode/icme-clickaway.png`,
`/tmp/opencode/icme-escape.png`.

Log (`/tmp/opencode/icme-live-panels.log`) contains no `CRITICAL`, no
unhandled rejection, and no `no window registered`. Its one warning is the
honest `panel-tray trigger "media-strip" names no bar/panel control` (the tray
is triggered by the app-content media strip the kit does not model).

## Deviations and reported values

- **Bar trigger ids are a seam.** The emitted `bar[]` names rows by their
  stable descriptor slot (`bar-network`) while `panels[].trigger.nodeId` names
  the bar's layout-table id (`network`). No emitted field bridges the two, so
  `BAR_TRIGGER_SLOT_ALIASES` declares the six bar-level pairs from
  `ags-bar@v0.6.43 bar/layout-table.ts`; an unresolved trigger is reported. The
  tray's `media-strip` trigger resolves to no rendered control (the media strip
  is `unsupported` app content), so the tray panel is rendered but cannot be
  opened from the mirror.
- **Legacy panel row ids.** With the inventory present, the v1 connectivity
  rows take the bar's own `connectivity-*` ids (`buildKitDescriptor` parity) so
  the merged descriptor stays id-unique; the inventory renders instead of the
  legacy panel. A v1 artifact without `panels` keeps the old ids and the
  opener->legacy-panel path.
- **Host surface.** The kit's panel body sits inside the host's
  `.${family}-surface` box; those surfaces live in `ags-bar`'s own stylesheet,
  which an app cannot import. `style.css` paints the host box
  (`.wb-host-surface`) from the palette roles (no widget markup, no panel
  rows). The scene is inside a no-natural-size viewport so a fit-scale panel
  (whose CSS text does not scale) cannot grow the layer-shell window.
- **Panel content at fit.** The kit has no max-height input in
  `DesktopPanelDefinition`; the Wi-Fi popup's `scroll` section is clipped short
  at fit and its `hero` element renders with the kit's battery-hero chrome
  (the bar model reuses the generic hero). Both are kit/descriptor data, not a
  workbench re-implementation; 1:1 gives more room. The live back click was
  not exercised (the pure `panels-trigger` fixture covers page -> back).
- **Pins.** This repo's tuple moves to `ags-platform` v1.6.0; `contracts`
  stays v0.14.0. Composition is untouched:
  `dotfiles/provisioning/apps.yaml` still names `icme` at **`v0.12.1`**, and
  `dotfiles/provisioning/program-tuple.yaml` still names
  `ags-platform: v1.5.0`. The composition owner needs both bumps
  (`icme -> v0.13.0`, `ags-platform -> v1.6.0`).
