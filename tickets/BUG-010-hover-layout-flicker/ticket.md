---
id: BUG-010
title: "Moving the mouse over color choices flickers and reflows the editor right pane"
kind: bug
status: done
lane: direct
severity: high
tag: v0.63.3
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

- `addHoverPreview` updated `hoverColor` and called `refreshLabels()`, which
  called `afterLine.set_label(...)` with the long hover-preview string on every
  pointer enter/leave (`ui/workbench/Bench.tsx` at `v0.63.2`).
- `afterLine` was a wrapping `Gtk.Label` with no fixed lines/height, so
  changing its text changed its height-for-width inside `rightScroll` (a
  vertical `ScrolledWindow` with an automatic vscrollbar). The whole pane
  relayouted and the scrollbar toggle changed the available width, re-wrapping
  everything.
- Frame diffs of `/home/inumaki/Videos/Recordings/bug.webm` showed a large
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

Root cause confirmed in `ui/workbench/Bench.tsx` at `v0.63.2`
(`fbc65cf`): `addHoverPreview` installed pointer-motion controllers that set
`hoverColor` and called `refreshLabels()`, rewriting the wrapping `afterLine`
status label on enter/leave inside `rightScroll`. The fix removes
hover-driven status text updates (`hoverColor`, `addHoverPreview`,
`colorPreviewText`) entirely; `.wb-pe-role:hover` stays border-color only.
`afterLine` is built directly as a fixed-height wrapping label (`lines: 3`,
`ellipsize: END`, word-char wrap, height-request 54, hexpand, CSS min-height),
and the inline error line gets the same fixed slot (`lines: 2`, ellipsize,
height-request 34, always visible so no visibility-driven reflow). Preview
picture hover still only calls `picture.set_paintable(...)` on the fixed-size
picture. Contract assertions in `tests/app-contract.test.mjs` pin all of it.

## Acceptance

- [x] Hovering color choices and Automatic surface ink changes no label text
      and causes no layout geometry change; hover CSS is border-color only.
- [x] Preview picture hover only swaps the paintable (fixed size).
- [x] `afterLine` status label and error region occupy fixed-height geometry;
      apply/revert/error/guidance text cannot resize the section or scroll pane.
- [x] Immediate apply, live opacity, before→after/revert status copy, Revert,
      scope selector, Clear selection, focus/caret and no-token-name behavior
      stay intact; no live corpus/templates/mappings edited.
- [x] Regression assertions in `tests/app-contract.test.mjs` cover the
      geometry-neutral hover and fixed-height status region.
- [x] `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` passes.
- [x] Release: commit, fast-forward main, annotated tag `v0.63.3` pushed with
      main to origin; evidence recorded in ticket/CHANGELOG/README.

## What changed

| Path | Change |
| --- | --- |
| `ui/workbench/Bench.tsx` | removed `hoverColor`/`addHoverPreview`/`colorPreviewText` and hover status text swaps; `afterLine` is a fixed-geometry wrapping label (3 lines + END ellipsis + word-char wrap + 54px height request + hexpand + `wb-pe-status`); error line is a fixed 2-line/34px always-visible slot; preview picture hover only swaps its paintable |
| `style.css` | `.wb-pe-status` min-height 54px and `.wb-pe-error` min-height 34px; `.wb-pe-role:hover` remains border-color only |
| `tests/app-contract.test.mjs` | pins no hover text rewrite handlers, preview hover paintable-only, fixed-line/ellipsized/height-request status and error slots, CSS min-heights and geometry-neutral role hover block |
| `README.md`, `CHANGELOG.md` | v0.63.3 behaviour + release notes |

## Evidence

Baseline: `main` at `fbc65cf` (clean, after `v0.63.2`), worktree
`.worktrees/BUG-010/`, branch `ticket/BUG-010-hover-layout-flicker`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh check-clean && bash scripts/worktree-guard.sh create BUG-010 hover-layout-flicker` | exit 0; `worktree=.worktrees/BUG-010/`; `branch=ticket/BUG-010-hover-layout-flicker` |
| planning commit | `git show --stat abba2f8` | 2 files: `tickets/BUG-010-hover-layout-flicker/ticket.md` + `tickets/INDEX.md`, +104 |
| implementation commit | `git show --stat 37021f2` | 5 files changed, 101 insertions(+), 36 deletions(-) |
| conformance | `CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts node --test tests/app-contract.test.mjs` | exit 0; `tests 23`, `pass 23`, `fail 0` |
| workbench suite | `node tests/workbench.mjs` | exit 0; final line `workbench new-icon/style/persistence cases agree` |
| fixtures | `node tests/workbench-fixtures.mjs` | exit 0; `fixture revert-apply : PASS`; `29 / 29 PASS` |
| local gates | `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` | exit 0; all unit suites pass; fixtures `29 / 29 PASS`; conformance `tests 23 / pass 23 / fail 0`; drift `all checks passed`; bundle `OK: build/ags-icme.js (3335224 bytes)`; typecheck `OK: 0 errors in the ags-icme tree`; `live-corpus: PASS` |
| release | `git rev-parse v0.63.3` / `git rev-parse v0.63.3^{commit}` | tag object `1b7609e3c46e6214f47b46dd0106f67e7e2573b9`; commit `37021f2dc41a1b02f29899de1e72bf14d2009cbc` |
| pushed | `git push origin main` + `git push origin v0.63.3` + `git ls-remote origin refs/heads/main refs/tags/v0.63.3` | main `fbc65cf..c491436`; tag `[new tag] v0.63.3`; remote main `c49143614ecf2908299773f4b1be0a012f40c495`, remote tag `1b7609e3c46e6214f47b46dd0106f67e7e2573b9` |

## Deferred

- The `dotfiles-v3` composition pin bump (`icme: v0.63.3`) belongs to the
  coordinator's next slice; no pins or live corpus data were edited here.
- Live GUI click-through (`make live-window`) was not run in this
  non-interactive environment; gates cover typecheck, bundle, units,
  fixtures, conformance, drift and live-corpus.
