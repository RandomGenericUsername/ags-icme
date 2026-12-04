---
id: REQ-025
title: "Group a consumer's runtime modes under one spot"
kind: requirement
status: done
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-025/
branch: ticket/REQ-025-spot-modes
---

# Group a consumer's runtime modes under one spot

## Requirement

`ags-platform v1.9.2` adds an optional `spot` to a consumer slot: slots sharing
a `spot` are modes of one visual place. The bar's `wifi`, `wifi-status` and
`ethernet` slots are the three modes of one Network spot (`spot: network`), but
the Consumers view still lists them as three separate spots. The owner wants
one **Network** spot, with a mode selector that lets the spot inspector edit the
selected mode.

1. **Group by spot.** In the Consumers view, group each panel's slots by
   `spot` (fallback: the slot id is its own spot). A spot with several slots
   renders one spot row plus a mode selector; single-slot spots render as they
   do today.
2. **Selected mode is stable.** Selecting a mode keeps that mode selected across
   re-renders. The existing spot inspector (group/style/use-on-surface/add
   style/load art/edit icon/apply) edits the selected mode.
3. **Consumers heading.** The left pane heading becomes the Consumers heading
   ("SPOTS - ICONS IN THIS CONSUMER"), not the Library heading
   ("ICONS - FAMILIES, STYLES, STATES"). The Library view and heading stay
   unchanged; a slot without `spot` is still its own spot.
4. **Tests and fixtures.** A bar-shaped fixture with three network slots sharing
   `spot: network` renders one spot with three modes; the mode selector switches
   the inspector; an unspotted slot is its own spot; the Consumers heading is
   asserted; search filters spots and modes. Keep the fixture suite and the
   conformance guard green.
5. **Release.** Bump the program pin to `ags-platform v1.9.2`, run `make test`,
   `make conformance`, `make drift`, `make typecheck`, `make bundle` and
   `make ci`, then tag `v0.18.5` and update the composition pin to
   `icme: v0.18.5`.

## Acceptance

- [x] The Consumers view groups slots sharing `spot` into one spot row and
  shows a mode selector when a spot has more than one mode.
- [x] A slot without `spot` remains one spot keyed by its slot id.
- [x] Selecting a mode selects that slot for the existing spot inspector, and
  the selection survives a re-render.
- [x] The Consumers tab shows its own heading; the Library heading and view are
  unchanged.
- [x] The bar fixture groups the three network slots into one spot with three
  modes; tests cover the heading and search filtering.
- [x] The program tuple is `ags-platform v1.9.2` / `contracts v0.14.0`.
- [x] `make test`, `make conformance`, `make drift`, `make typecheck`,
  `make bundle` and `make ci` pass.
- [x] Annotated tag `v0.18.5`; composition pin `icme: v0.18.5`.

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `lib/workbench/manifests.ts` | 373-392, 445, 480, 556-630 | `UsageSlot.spot` is read from the platform manifest; `UsageSpot`, `spotGroupKey`, `spotModeLabel`, `groupUsageSlots` and `filterUsageSpots` are the pure spot/mode model |
| `lib/workbench/copy.ts` | 112-119 | `LIBRARY_HEADING` (unchanged text), `CONSUMERS_HEADING` and `MANIFEST_HEADING` |
| `ui/workbench/Workbench.ts` | 38-50, 475-476, 783-849, 1012-1021, 1318 | the spot row + mode selector, spot-preserving selection, grouped/search-filtered Consumers tree and the per-tab heading |
| `tests/fixtures/manifests/bar.yaml` | 44-46 | the three network slots share `spot: network` |
| `tests/fixtures/manifests/projection/bar.yaml` | 51-63 | the projection carries the same spots |
| `tests/consumers.mjs` | 234-269 | the platform reader/round-trip, one Network spot with three modes, mode labels, unspotted fallback and spot/mode search |
| `tests/workbench-fixtures.mjs` | 808-830 | the Consumers fixture proves the grouped spot, the mode-driven inspector model and the search |
| `tests/app-contract.test.mjs` | 242-250, 374-390 | the v1.9.2 pin and the grouping/heading/selector wiring guard |
| `Makefile`, `.github/workflows/ci.yml` | - | `ags-platform v1.9.2` pin |
| `README.md`, `CHANGELOG.md`, `AGENTS.md` | - | the Consumers walkthrough, v0.18.5 entry and program tuple |

## Evidence

Baseline: `main` at `11bc980` (clean, `v0.18.4`), worktree
`.worktrees/REQ-025/`, branch `ticket/REQ-025-spot-modes`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create REQ-025 spot-modes` | exit 0; `worktree=.worktrees/REQ-025/`, `branch=ticket/REQ-025-spot-modes` |
| planning commit | `git show --stat ad0b63f` | ticket + INDEX only |
| implementation commit | `git show --stat 48eace0` | 13 files, +295/-50 |
| unit spot model | `node tests/consumers.mjs` | `ok three network slots are one spot`; `ok the network spot holds every runtime mode`; `ok grouped spot is named Network`; `ok an unspotted slot is its own spot`; `ok searching the place keeps all modes`; `ok searching a mode filters the spot to it`; `consumers: PASS` |
| Consumers fixture | `node tests/workbench-fixtures.mjs` | `fixture consumers: PASS (6 consumers; bar strip 17 slots -> 15 spots; network 3 modes; search filters spots/modes)`; `24 / 24 PASS` |
| gates | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make gates` | exit 0; `24 / 24 PASS`; conformance `21/21`; drift `all checks passed`; `bundle OK: build/ags-icme.js (2504284 bytes)`; `typecheck OK: 0 errors in the ags-icme tree` |
| stock CI | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make ci` | exit 0; `24 / 24 PASS`; conformance `21/21`; drift `all checks passed` |
| release | `git rev-parse v0.18.5` / `git rev-parse v0.18.5^{commit}` | tag object `7abe27ace4f0b79d6b4ae2a57ef3c9e2767b8926`; commit `48eace0aa6f94bbd6ba7196027c4244f3104b717` |
| pushed | `git push origin main` + `git push origin v0.18.5` + `git ls-remote origin refs/heads/main refs/tags/v0.18.5` | main `11bc980..3fb5174`; tag `[new tag] v0.18.5`; remote main `3fb51748b4e50c6fe35dd7ae1e0dc86cdc9e21b9`, remote tag `7abe27ace4f0b79d6b4ae2a57ef3c9e2767b8926` |

`make gates` needs `CONTRACTS_ROOT` and `AGS_PLATFORM_DEV` inside a worktree
(the Makefile defaults resolve under `.worktrees/`); this is the documented
local override, not a code change.

## Deferred

- The composition pin `icme: v0.18.5` belongs to `dotfiles-v3`
  (`dotfiles/provisioning/apps.yaml`); this ticket's scope is the `ags-icme`
  repo only ("No other repos"), so the parent composition session applies the
  pin. The release tag itself is immutable here.
- A spot has no label field upstream: the grouped row takes its name from the
  shared `spot` value (`network` -> Network). If a future platform version adds
  a spot label, the row should prefer it.
- The mode selector groups within a panel. All spot-bearing slots are
  top-level (panel elements cannot carry `spot` in v1.9.2), so this matches the
  consumer-wide grouping the owner asked for; a future inline `spot` would need
  a cross-panel row.
