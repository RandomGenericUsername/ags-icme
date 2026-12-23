---
id: REQ-031
title: "Show before-to-after transitions and a per-change Revert in the immediate-apply editor"
kind: requirement
status: in-progress
lane: direct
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

- [ ] Before → after status text for shape color, whole-drawing color, style
      color, shape opacity, whole-drawing opacity and style opacity, with
      human labels only and hover preview preserved.
- [ ] Revert restores the exact pre-apply state for drawing color (single and
      whole), style color (new pin removed or previous pin restored), drawing
      opacity (value/attr) and style opacity; write plan equals pre-apply plan
      and no dead pins/template rewrites remain.
- [ ] Revert status line reports the reverted state and preview/shapes/style
      list update; a later apply replaces the tracked revert.
- [ ] Engine snapshot/restore, `tests/workbench.mjs`,
      `tests/workbench-fixtures.mjs`, `tests/app-contract.test.mjs` (+
      `tests/workbench-save.mjs` if relevant) cover the above.
- [ ] `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` passes.
- [ ] Release: commit, fast-forward main, annotated tag `v0.63.2` pushed with
      main to origin; evidence recorded in ticket/CHANGELOG.

## What changed

(to be recorded in the implementation commit)

## Evidence

Baseline: `main` at `9f2becf` (clean, after `v0.63.1`), worktree
`.worktrees/REQ-031/`, branch `ticket/REQ-031-before-after-revert`.
