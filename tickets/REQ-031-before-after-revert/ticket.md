---
id: REQ-031
title: "Show before-to-after transitions and a per-change Revert in the immediate-apply editor"
kind: requirement
status: done
lane: direct
tag: v0.63.2
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-031/
branch: ticket/REQ-031-before-after-revert
---

# Show before-to-after transitions and a per-change Revert in the immediate-apply editor

## Requirement

Owner-approved UX refinement of REQ-030 (v0.63.1): immediate apply removed
the Apply buttons and lost two things the owner wants back — the status line's
"was → now" transition and an explicit cancel point per change.

- **Before → after status line.** After each immediate apply, the status line
  under the Color/Opacity controls shows the transition, using human labels
  only (never `{{TOKEN}}`/placeholder token names):
  - drawing scope single shape: `Shape 2: inverse_primary → accent` (also
    `automatic surface ink → accent`, `fixed #hex → accent`, etc.);
  - drawing scope whole drawing: `Every painted shape: … → accent` (or a
    concise equivalent before → after wording);
  - opacity: `Shape 2: fill-opacity 0.5 → 0.25` / attribute changes;
  - style scope: `badge style (4 drawings) · Background: surface_container_high → inverse_primary · new drawings in this style follow automatically.`
  - Hover/preview text ("Click to apply …") stays before click; after click the
    status line shows the transition.
- **Inline Revert button.** Next to the status line / near **Clear
  selection**, an explicit **Revert** button appears after an applied change
  and reverts just that last apply to the exact pre-apply state: previous
  color/token/state (no leftover staged pins/templates if previous was none),
  whole-drawing color, style-scope color (restore previous style pin value or
  remove a new style pin, restoring normalized labels/templates), opacity
  value/attribute applies, both scopes. After revert the status line reports
  the reverted state (e.g. `Reverted: Shape 2 back to inverse_primary`) and
  the preview/shapes/style list update. Footer **Discard** still works
  independently. A later apply makes **Revert** track that new last apply
  (single-level undo is sufficient).
- **Engine correctness.** Revert is a staging-level snapshot/restore so no
  orphan pins, tokens, templates or staged ops remain; after revert the saved
  write plan equals the pre-apply plan. REQ-029 style-pin/dead-pin invariants
  and REQ-026 single-swap staging stay intact.
- **All v0.63.1 behaviour stays.** Immediate apply on color click, live opacity
  apply on valid edits/Enter/attr switch, scope selector, Clear selection,
  in-window controls only (no native GTK popups/dialogs), no token names in UI,
  focus/caret preservation while typing opacity, staging semantics
  (Discard/Save unchanged).

## Acceptance

- [x] Before → after status text for shape color, whole-drawing color, style
      color, shape opacity, whole-drawing opacity and style opacity, with
      human labels only and hover preview preserved.
- [x] Revert restores the exact pre-apply state for drawing color (single and
      whole), style color (new pin removed or previous pin restored), drawing
      opacity (value/attr) and style opacity; write plan equals pre-apply plan
      and no dead pins/template rewrites remain.
- [x] Revert status line reports the reverted state and preview/shapes/style
      list update; a later apply replaces the tracked revert.
- [x] Engine snapshot/restore, `tests/workbench.mjs`,
      `tests/workbench-fixtures.mjs`, `tests/app-contract.test.mjs` (+
      `tests/workbench-save.mjs` if relevant) cover the above.
- [x] `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` passes.
- [x] Release: commit, fast-forward main, annotated tag `v0.63.2` pushed with
      main to origin; evidence recorded in ticket/CHANGELOG.

## What changed

| Path | Change |
| --- | --- |
| `lib/workbench/engine.ts` | `WorkbenchStagingSnapshot` + `captureStaging()` / `restoreStaging()` snapshot the staging maps and staged ops verbatim (placeholders/templates, variant/style/group pins+unsets, pin scopes, staged ops) so Revert leaves no orphan pins/rewrites and preserves earlier staging |
| `lib/workbench/copy.ts` | pure before→after status helpers (`colorChangeStatus`, `opacityChangeStatus`, `styleColorChangeStatus`, `styleOpacityChangeStatus`) and `revertedStatus` |
| `ui/workbench/Bench.tsx` | status line shows the applied before→after transition (with hover preview first); tracks `lastApplied` snapshot + `lastReverted` status; inline **Revert** button next to **Clear selection** restores the snapshot, UI choices and reports `Reverted: …`; apply failures restore the snapshot; Discard/Reload/target-change/save clear the revert; style/drawing color + opacity paths record transitions |
| `tests/workbench.mjs` | copy assertions + engine revert cases: drawing color (fresh + preserves earlier staging), style color new rule (removes pin + template rewrites), existing rule (restores previous value), drawing opacity, whole-drawing opacity, style opacity |
| `tests/workbench-fixtures.mjs` | new `revert-apply` fixture (29 fixtures total) pins copy + exact pre-apply plan equality after style color / drawing color / drawing opacity revert |
| `tests/app-contract.test.mjs` | pins staging snapshot/restore methods, capture/restore wiring, lastApplied/lastReverted tracking, Revert button visibility/handler and transition/revert copy usage |
| `README.md`, `CHANGELOG.md` | v0.63.2 behaviour + release notes |

## Evidence

Baseline: `main` at `9f2becf` (clean, after `v0.63.1`), worktree
`.worktrees/REQ-031/`, branch `ticket/REQ-031-before-after-revert`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh check-clean && bash scripts/worktree-guard.sh create REQ-031 before-after-revert` | exit 0; `worktree=.worktrees/REQ-031/`, `branch=ticket/REQ-031-before-after-revert` |
| planning commit | `git show --stat af56f26` | 3 files: REQ-031 ticket, INDEX, CHANGELOG |
| implementation commit | `git show --stat 17526a1` | 8 files changed, +805/-32 |
| workbench suite | `node tests/workbench.mjs` | exit 0; `drawing-scope color status shows the transition`; `whole-drawing color status shows the transition`; `style-scope color status names the style, count and human part`; `drawing-scope opacity status shows the attr/value transition`; `style-scope opacity status is human before→after copy`; `revert status names the target and restored value`; `revert restores the exact pre-apply drawing-color state`; `revert keeps earlier staging and restores the plan`; `revert removes a new style rule and its template rewrites`; `revert restores the previous style rule value`; `revert restores the exact pre-apply drawing-opacity state`; `revert removes the whole-drawing opacity without leftovers`; `revert removes the style opacity rule`; `workbench engine cases agree` |
| fixtures | `node tests/workbench-fixtures.mjs` | exit 0; `fixture revert-apply : PASS`; `29 / 29 PASS` |
| conformance | `CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts node --test tests/app-contract.test.mjs` | exit 0; `tests 23`, `pass 23`, `fail 0` |
| local gates | `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` | exit 0; all test suites pass; fixtures `29 / 29 PASS`; conformance `tests 23 / pass 23 / fail 0`; drift `all checks passed`; bundle `OK: build/ags-icme.js (3335696 bytes)`; typecheck `OK: 0 errors in the ags-icme tree`; `live-corpus: PASS` |
| release | `git rev-parse v0.63.2` / `git rev-parse v0.63.2^{commit}` | tag object `c8cc99544eedac062968bbdcfdb1c80321137622`; commit `17526a17db96b836294a5d1b45678d8fdb835577` |
| pushed | `git push origin main` + `git push origin v0.63.2` + `git ls-remote origin refs/heads/main refs/tags/v0.63.2` | main `9f2becf..17526a1`; tag `[new tag] v0.63.2`; remote main `17526a17db96b836294a5d1b45678d8fdb835577`, remote tag `c8cc99544eedac062968bbdcfdb1c80321137622` |

## Deferred

- The `dotfiles-v3` composition pin bump (`icme: v0.63.2`) belongs to the
  coordinator's next slice; no pins or live corpus data were edited here.
- Live GUI click-through (`make live-window`) was not run in this
  non-interactive environment; gates cover typecheck, bundle, units,
  fixtures, conformance, drift and live-corpus.
