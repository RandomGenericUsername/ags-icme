---
id: REQ-023
title: "Set a group's surface style from the group inspector"
kind: requirement
status: done
lane: direct
links:
  openspec: dotfiles-v3/docs/118-icon-consumer-manifest.md
  bmad: none
worktree: .worktrees/REQ-023/
branch: ticket/REQ-023-surface-style-action
---

# Set a group's surface style from the group inspector

## Requirement

The workbench can already stage `surface_styles` through the engine
(`engine.applyStyle(group, style, surface)` -> one `surfaceStyle` instruction ->
`itr manifest set-surface-style` on Save), and the drawing manager still
exposes it, but the v0.18 group inspector's style axis is preview-only. An owner
who edits the Wi-Fi `badge` color cannot make the bar (surface `wallpaper`)
draw that badge from the group inspector.

1. **One plain action.** On the group inspector's style axis, when the selected
   style differs from the style the surface currently draws
   (`engine.styleOf(group, surface)`), show **"Use <style> on <surface>"**. A
   click calls `engine.applyStyle(group, style, surface)`; a refusal (the style
   cannot render on that surface) shows the toast, a success marks the axis as
   staged and leaves Save to write `surface_styles`. No new write path.
2. **Reachable from a spot.** The same action is available after a slot's
   **Open in library**, where the inspector's surface is the slot's surface, so
   the bar's `wallpaper` can be targeted from the Wi-Fi spot.
3. **Show the current and default style.** The inspector says which style the
   surface currently draws and what the group's default is, in plain copy.
4. **Per surface only.** No per-slot `style` override; the style axis stays a
   surface selection.
5. **Tests.** The action stages `surfaceStyle`, the Save plan contains the op,
   the surface style resolves after staging (preview), the action is absent when
   the surface already draws the style, and an unserved style is refused. The
   help copy stays plain language (guard test).
6. **Release.** PATCH release `v0.18.3`; composition pin `icme: v0.18.3`.

## Acceptance

- [x] The group inspector shows "Use <style> on <surface>" only when the
  selected style differs from `engine.styleOf(group, surface)`.
- [x] Clicking it stages exactly one `surfaceStyle` (no new writer); a refusal
  leaves staging untouched and shows the toast.
- [x] The surface style resolves to the staged choice immediately (preview),
  and the tab/action shows the staged state.
- [x] Open in library from a slot opens the group at the slot's surface, so the
  action targets that surface.
- [x] Current and default style are stated in plain copy.
- [x] Tests cover staging, the Save plan, preview resolution, the absent action
  and the refusal; `make gates` is green.
- [x] Annotated tag `v0.18.3`; composition pin `icme: v0.18.3`.

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `lib/workbench/copy.ts` | 16, 25-32 | help line, `surfaceStyleActionLabel`, `surfaceStyleSummary` |
| `lib/workbench/engine.ts` | 296-311, 1236-1258 | `SurfaceStyleAction` model + `engine.surfaceStyleAction(group, style, surface)` |
| `ui/workbench/Inspector.ts` | 138, 151-165 | staged tab marker, current/default sentence, **Use <style> on <surface>** -> `applyStyle`, refusal toast |
| `ui/workbench/Workbench.ts` | 641, 704, 1162 | open the group inspector on the surface's current style; **Open in library** keeps the slot surface |
| `tests/workbench.mjs` | 446-493 | action copy, model, staging, plan, preview, absent action, staged marker, unserved refusal |
| `tests/workbench-fixtures.mjs` | 385-414 | `surface-action` fixture (23/23) |
| `tests/app-contract.test.mjs` | 366-378, 418-423 | plain-copy + slot-surface guard |
| `README.md`, `CHANGELOG.md` | - | library/help copy and the v0.18.3 entry |

## Evidence

Baseline: `main` at `bb052fb` (clean, `v0.18.2`), worktree
`.worktrees/REQ-023/`, branch `ticket/REQ-023-surface-style-action`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create REQ-023 surface-style-action` | exit 0; `worktree=.worktrees/REQ-023/`, `branch=ticket/REQ-023-surface-style-action` |
| planning commit | `git show --stat ff0e683` | ticket + INDEX only |
| implementation commit | `git show --stat 8302cef` | 9 files, +201/-13 (engine action, inspector, tests, docs) |
| all gates | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make gates` | exit 0; `23 / 23 PASS`; conformance 21/21; drift `all checks passed`; `bundle OK: build/ags-icme.js (2432512 bytes)`; `typecheck OK: 0 errors in the ags-icme tree` |
| stock CI | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make ci` | exit 0; `23 / 23 PASS`; conformance 21/21; drift `all checks passed` |
| action stages the surface row | `node tests/workbench.mjs` | exit 0; "clicking the action stages one surfaceStyle", "the save plan carries the surfaceStyle write" |
| preview resolves the staged style | same | "the staged style resolves for the preview" (`styleOf("bluetooth","wallpaper") === "badge"`) |
| action absent when selected | same | "the action is absent when the surface already draws the style" (`available === false`) |
| refusal | same | "a style cannot render on an unserved surface" (`applyStyle(...,"solid") === false`), staging count stays 1 |
| fixture | `node tests/workbench-fixtures.mjs` | `fixture surface-action: PASS`; `23 / 23 PASS` |
| release | `git rev-parse v0.18.3` | tag object `3a26fa3fd2c1ebc5a98665298cc6a89a791552be`; commit `8302cefc9ebed1163634a430f9bca118385cbf06` |

`make gates` needs `CONTRACTS_ROOT` and `AGS_PLATFORM_DEV` inside a worktree
(the Makefile defaults resolve under `.worktrees/`); this is the documented
local override, not a code change.

## Deferred

- A per-slot `style` override stays out: the platform owns that feature, and
  this patch keeps the style axis per surface.
- On a cold worktree, the first `make gates` invocation runs `deps`/`types`
  after `platform-dev` already linked the platform, so the link is wiped and
  typecheck fails; a second invocation is green. The Makefile is unchanged.
- The owner still has to Save (and publish) after staging the Wi-Fi badge; the
  action writes no runtime projection and no tag.
