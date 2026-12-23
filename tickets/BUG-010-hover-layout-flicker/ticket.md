---
id: BUG-010
title: "Moving the mouse over color choices flickers and reflows the editor right pane"
kind: bug
status: in-progress
lane: direct
severity: high
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-010/
branch: ticket/BUG-010-hover-layout-flicker
repro: "CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts node --test tests/app-contract.test.mjs (the geometry-neutral hover and fixed-height status assertions); in the live app, move the pointer over the Colors role buttons or Automatic surface ink and watch the right pane."
observed: "Hovering a role/automatic color runs addHoverPreview -> hoverColor -> refreshLabels() -> afterLine.set_label(...), swapping long wrapping strings inside rightScroll on every enter/leave; frame diffs of /home/inumaki/Videos/Recordings/bug.webm show the right pane Colors section relayouting (x≈430..1830, y≈250..870) whenever the pointer moves, and a vscrollbar toggle re-wraps the whole scrolled pane."
expected: "Pointer hover never rewrites layout-affecting status text (hover CSS is border-color only and the preview picture only swaps its paintable); the afterLine status label occupies a fixed-height, fixed-line, ellipsized region so apply/revert/error text changes never resize the surrounding section or shift the scrolled pane; immediate apply, live opacity, Revert, scope selector, Clear selection, focus/caret and in-window-only controls behave unchanged."
---

# Moving the mouse over color choices flickers and reflows the editor right pane

## Repro

In the live editor, hover across the Colors palette role buttons or **Automatic
surface ink** while the right pane is scrolled near the bottom; the pane
flickers and changes sizes. Regression check:

```sh
CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts node --test tests/app-contract.test.mjs
```

## Observed

- `addHoverPreview` updates `hoverColor` and calls `refreshLabels()`, which
  calls `afterLine.set_label(...)` with the long hover-preview string on every
  pointer enter/leave (`ui/workbench/Bench.tsx`).
- `afterLine` is a wrapping `Gtk.Label` with no fixed lines/height, so changing
  its text changes its height-for-width inside `rightScroll` (a vertical
  `ScrolledWindow` with an automatic vscrollbar). The whole pane relayouts and
  the scrollbar toggle changes the available width, re-wrapping everything.
- Frame diffs of `/home/inumaki/Videos/Recordings/bug.webm` show a large
  right-pane layout change (not a localized text update) on pointer motion.
- v0.63.2 made it worse: status strings grew longer (before→after + style
  subjects) and the Revert row was added.

## Expected

- Hover must be geometry-neutral: no status-label text changes on hover; the
  only hover styling is CSS `border-color` (`.wb-pe-role:hover`), and hovering
  the preview picture only swaps the paintable.
- The `afterLine` status region must be a fixed-height, fixed-line-count,
  ellipsized wrapping label (stable geometry) so apply, revert, error and
  guidance text never resize the assign section or shift the scrolled pane.
- No other UX behaviour changes: immediate apply on color click, live opacity
  apply, before→after status text, Revert, scope selector, Clear selection,
  focus/caret preservation, in-window-only controls, no token names visible.

## Fix notes

Remove hover-driven status text updates (`hoverColor`, `addHoverPreview`,
`colorPreviewText`) entirely; keep `.wb-pe-role:hover` border-color styling.
Construct `afterLine` with `wrap`, `lines`, `ellipsize: END`, word-char wrap,
`hexpand`, and a fixed height request plus CSS min-height, and stabilize the
error line so text/visibility changes cannot grow the assign section. Add
contract assertions that hover handlers do not rewrite layout-affecting status
text and that the status container is fixed-height/stabilized.

## Acceptance

- [ ] Hovering color choices and Automatic surface ink changes no label text
      and causes no layout geometry change; hover CSS is border-color only.
- [ ] Preview picture hover only swaps the paintable (fixed size).
- [ ] `afterLine` status label and error region occupy fixed-height geometry;
      apply/revert/error/guidance text cannot resize the section or scroll pane.
- [ ] Immediate apply, live opacity, before→after/revert status copy, Revert,
      scope selector, Clear selection, focus/caret and no-token-name behavior
      stay intact; no live corpus/templates/mappings edited.
- [ ] Regression assertions in `tests/app-contract.test.mjs` cover the
      geometry-neutral hover and fixed-height status region.
- [ ] `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` passes.
- [ ] Release: commit, fast-forward main, annotated tag `v0.63.3` pushed with
      main to origin; evidence recorded in ticket/CHANGELOG/README.

## What changed

| Path | Change |
| --- | --- |
| `ui/workbench/Bench.tsx` | TODO |
| `style.css` | TODO |
| `tests/app-contract.test.mjs` | TODO |
| `README.md`, `CHANGELOG.md` | TODO |

## Evidence

Baseline: `main` at `fbc65cf` (clean, after `v0.63.2`), worktree
`.worktrees/BUG-010/`, branch `ticket/BUG-010-hover-layout-flicker`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh check-clean && bash scripts/worktree-guard.sh create BUG-010 hover-layout-flicker` | TODO |
| planning commit | `git show --stat <sha>` | TODO |

## Deferred

- TODO
