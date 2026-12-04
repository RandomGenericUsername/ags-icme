---
id: REQ-024
title: "Change a spot's icon from the spot inspector"
kind: requirement
status: done
lane: direct
links:
  openspec: dotfiles-v3/docs/118-icon-consumer-manifest.md
  bmad: none
worktree: .worktrees/REQ-024/
branch: ticket/REQ-024-spot-inspector-icon-edit
---

# Change a spot's icon from the spot inspector

## Requirement

The owner must be able to change a spot's icon without leaving
`Consumers -> Bar -> Settings -> the Wi-Fi spot` for the Library tab. The
Library group inspector keeps working for browsing, but the spot inspector is
the one-stop place to set a spot's icon.

1. **One-stop spot inspector.** For the selected spot, in order: the current
   group/icon (existing), group assignment (existing) with a state-vocabulary
   guard, the style axis for the spot's group, `+ style`, `Load art into
   <style>`, and `Edit this icon`; Prepare / Apply stay.
2. **State-vocabulary guard.** Read the spot's current state key from the live
   descriptor when available. Refuse a candidate group whose
   `bar_mappings.states` does not contain that key, or whose variants do not
   draw it; warn (never block) when the key cannot be determined. The refusal
   copy is "This spot's state keys are app-owned; this group does not draw
   them."
3. **Style axis in the spot.** Show the group's styles, the surface's current
   style, and **Use `<style>` on `<surface>`** (the v0.18.3 `surfaceStyle`
   action) when the selected style differs. No Library trip.
4. **Add art from the spot.** `+ style` uses the existing new-style flow;
   `Load art into <style>` uses the existing style-art import/load flow, so the
   owner can add a drawing and drop an SVG for this spot.
5. **Edit the icon in place.** `Edit this icon` opens the existing drawing
   manager for this spot's group/state/style/surface (placeholders, tokens,
   save) with **Back to spot** returning to the same consumer/spot without
   switching tabs or losing the selection.
6. **The app-drawn note stays.** "adding a spot is an app change" remains, but
   changing the existing spot's icon is fully available here.
7. **Tests and release.** Cover the style axis for `wifi-radio` (one style ->
   `+ style`), the use-on-surface action, add-style/load-art, the edit-drawing
   round trip with Back to spot, and the `wifi` group's mismatched state guard.
   Plain copy; guard test stays green. Tag `v0.18.4`; composition pin
   `icme: v0.18.4`.

## Acceptance

- [x] The spot inspector shows the group's style axis, the current surface
  style and **Use `<style>` on `<surface>`** when different.
- [x] `+ style` and `Load art into <style>` open the existing manager flows for
  the spot's group; no Library tab switch.
- [x] `Edit this icon` opens the drawing manager for the spot's
  group/state/style/surface; **Back to spot** returns to the same selected spot.
- [x] Group assignment refuses a candidate whose declared state table does not
  draw the spot's state key (the `wifi-radio` `wifi` key vs `wifi`'s
  full/high/medium/low), and warns when the key is unknown.
- [x] The Library group inspector is unchanged and the app-drawn spot note
  stays.
- [x] Unit + fixture coverage for the above; `make gates` and `make ci` green.
- [x] Annotated tag `v0.18.4`; composition pin `icme: v0.18.4`.

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `lib/workbench/copy.ts` | 39-61 | `SPOT_EDIT_LABEL`, `SPOT_BACK_LABEL`, `SPOT_ADD_STYLE_LABEL`, `spotLoadArtLabel`, the exact state-vocabulary copy |
| `lib/workbench/manifests.ts` | 567-650 | `SpotStateVocabulary` (live/manifest/unknown), `stateVocabularyGuard` (bar_mappings.states first, else variant states), pure candidate model |
| `lib/workbench/spot.ts` | 1-133 | new `spotInspectorModel` + `resolveEditState`: current group, state, style axis/action, candidates/guards, edit target |
| `lib/workbench/engine.ts` | 883 | `openDrawing` clears a stale token target when the spot drawing changes |
| `ui/workbench/Inspector.ts` | 306-490 | the one-stop slot pane: source line, guarded assignment, style axis, Use on surface, + style, Load art, Edit this icon |
| `ui/workbench/Manager.ts` | 31-114, 157-163, 682 | `setBack(...)` renders **Back to spot** in the existing drawing manager |
| `ui/workbench/Workbench.ts` | 380-1101, 1287 | spot style state, the guard on Prepare, the three manager flows, Back to spot, manager-in-consumers rendering |
| `tests/workbench.mjs` | 839-977 | live key, `wifi-radio` one-style axis, use-on-surface staging, unknown-key warning, edit round trip, add-style/load-art |
| `tests/workbench-fixtures.mjs` | 414-470 | `spot-inspector` fixture (24/24) |
| `tests/app-contract.test.mjs` | 330-460 | plain-copy + spot wiring guards |
| `README.md`, `CHANGELOG.md` | - | the Consumers walkthrough and the v0.18.4 entry |

## Evidence

Baseline: `main` at `6b0822d` (clean, `v0.18.3`), worktree
`.worktrees/REQ-024/`, branch `ticket/REQ-024-spot-inspector-icon-edit`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create REQ-024 spot-inspector-icon-edit` | exit 0; `worktree=.worktrees/REQ-024/`, `branch=ticket/REQ-024-spot-inspector-icon-edit` |
| planning commit | `git show --stat d6f8910` | ticket + INDEX only |
| implementation commit | `git show --stat 5255ab8` | 12 files, +695/-20 |
| gates | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make gates` | exit 0; `24 / 24 PASS`; conformance 21/21; drift `all checks passed`; `bundle OK: build/ags-icme.js (2484840 bytes)`; `typecheck OK: 0 errors in the ags-icme tree` |
| stock CI | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make ci` | exit 0; `24 / 24 PASS`; conformance 21/21; drift `all checks passed` |
| spot style axis | `node tests/workbench.mjs` | exit 0; "wifi-radio offers its one style", "the spot can always add a style", "the spot can edit this icon", "the spot can load art into the selected style" |
| live state key | same | "the spot reads its state key from the live descriptor" (`wifi`, source `live`) |
| state guard | same | "wifi refuses the spot's wifi state" (`ok=false`, exact refusal copy); "an unreadable state key warns instead of blocking" (`ok=true`, `warn=true`) |
| use on surface | same | "the use-style label names the style and surface" (`Use badge on wallpaper`); "applying from the spot stages one surface style"; preview becomes `badge` |
| edit round trip | same | "Edit this icon opens the drawing manager on the spot's row" (`tokens`, `wifi-radio`, `wifi`, `badge`); "Back to spot keeps the spot's group, state and style" |
| add style / load art | same | "+ style opens the existing new-style flow"; "Load art opens the existing style-art drop"; "the loaded art draws the spot's state" |
| fixture | `node tests/workbench-fixtures.mjs` | `fixture spot-inspector: PASS`; `24 / 24 PASS` |
| release | `git rev-parse v0.18.4` / `git rev-parse v0.18.4^{commit}` | tag object `bd3a6f5f4b80106b9311194d3097e34f353ef550`; commit `5255ab807769b52e2a4c675cab002026525e68ed` |
| pushed | `git ls-remote origin main refs/tags/v0.18.4` | main `4fa3df1069b34163715a685d8d7b7bade8aac442`; tag `bd3a6f5f4b80106b9311194d3097e34f353ef550` |

`make gates` needs `CONTRACTS_ROOT` and `AGS_PLATFORM_DEV` inside a worktree
(the Makefile defaults resolve under `.worktrees/`); this is the documented
local override, not a code change.

## Deferred

- A per-slot `style` override stays out: the style axis changes the surface's
  `surface_styles` row, as in v0.18.3.
- The owner still has to Save (and publish) after staging a style or art; the
  spot inspector writes no runtime projection and no tag.
- The state guard reads the live descriptor when the bar has emitted one. With
  no descriptor (bar not started) and a `*StateKey` code seam, it warns rather
  than guessing a key.
