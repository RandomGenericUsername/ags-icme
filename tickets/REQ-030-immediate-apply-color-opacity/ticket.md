---
id: REQ-030
title: "Apply colors and opacity immediately in the workbench editor"
kind: requirement
status: done
lane: direct
tag: v0.63.1
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-030/
branch: ticket/REQ-030-immediate-apply-color-opacity
---

# Apply colors and opacity immediately in the workbench editor

## Requirement

Owner-approved refinement of the REQ-029 Colors section
(`ui/workbench/Bench.tsx` `placeholdersSection`): the Color and Opacity tabs
must act on click/edit, not through a separate Apply button.

- Color tab: remove the Apply button. Clicking a palette role or **Automatic
  surface ink** immediately applies that choice to the selected target using the
  current **Apply to** scope and the existing engine logic
  (`colorTokenChoice` + `addPlaceholder`, drawing or style scope). The preview
  picture, the shapes list and the **Defined for the `<style>` style** section
  update immediately. Clicking the already-current role is a no-op with no
  toast.
- Opacity tab: remove the Apply button. A valid 0..1 entry change (and Enter)
  applies immediately through the existing scope-aware attr-aware logic
  (`opacityTokenChoice` + `addPlaceholder` / `stageScopedTokens`), reusing an
  existing token or generating an opaque token as today. Invalid/intermediate
  text (`""`, `"0."`, `"1.5"`) shows inline guidance without applying and
  without toast spam. The live value entry keeps focus and caret while typing.
  Changing the opacity attribute selector applies the current valid value to the
  newly selected attribute immediately.
- The **Apply to** scope selector (This drawing / All drawings in the
  `<style>` style (N), default drawing) and **Clear selection** stay; the scope
  in effect at click/edit time is used. No native GTK popups/dialogs and no
  `{{TOKEN}}` names in UI or toasts.
- The status line no longer says "After applying"; it describes what just
  happened/current state (e.g. "the selected shape of all 4 drawings in the
  badge style now paints X", "Shape 2 now paints X"). Hover preview text on a
  color choice stays informative. Apply errors (e.g. style normalization
  failure) remain inline and via toast.
- Staging semantics are unchanged (Discard undoes; Save & regenerate writes);
  one confirmation toast per actual applied change, none on no-op/selection.

## Acceptance

- [x] Both Apply buttons are gone; color clicks and live opacity edits call the
      existing engine apply path immediately.
- [x] Clicking a role/automatic color applies at the current scope; already
      current is a quiet no-op; errors stay inline and toasted.
- [x] Valid opacity edits and Enter apply live at the current scope/attr;
      invalid/intermediate text does not apply, shows inline guidance and does
      not toast-spam; the entry preserves text/focus/caret.
- [x] Changing the opacity attribute applies the current valid value live.
- [x] Scope selector and Clear selection remain; default scope is drawing; no
      native popups/dialogs or token names.
- [x] Status line reflects immediate/current state with hover preview; tests
      updated in `tests/workbench.mjs`, `tests/workbench-fixtures.mjs` and
      `tests/app-contract.test.mjs`.
- [x] `make gates` passes; release version bumped, annotated tag pushed.

## What changed

| Path | Change |
| --- | --- |
| `ui/workbench/Bench.tsx` | removed both Apply buttons; color clicks and live opacity edits/attr switches call the existing scope-aware engine apply immediately; no-op/error handling (no toast spam); focus/caret-preserving live rebuilds; current-state status line and color hover preview |
| `lib/workbench/opacity.ts` | pure opacity draft parser (`0.`/empty/1.5 refused; complete 0..1 decimals accepted) |
| `style.css` | removed the retired apply-button primary style |
| `tests/workbench.mjs` | opacity draft cases; immediate style color click/no-op/re-color and drawing-scope live opacity |
| `tests/workbench-fixtures.mjs` | `immediate-apply` fixture (28 fixtures total) |
| `tests/app-contract.test.mjs` | pins no Apply button, direct click/live handlers, caret restore, hover preview, scope default and no native popups |
| `README.md`, `CHANGELOG.md` | v0.63.1 behavior + release notes |

## Evidence

Baseline: `main` at `3dc5a63` (clean, after `v0.63.0`), worktree
`.worktrees/REQ-030/`, branch `ticket/REQ-030-immediate-apply-color-opacity`.

| Claim | Command | Observed |
| --- | --- | --- |
| planning commit | `git show --stat f3db20f` | 3 files: REQ-030 ticket, INDEX, CHANGELOG |
| worktree + branch | `bash scripts/worktree-guard.sh check-clean && bash scripts/worktree-guard.sh create REQ-030 immediate-apply-color-opacity` | exit 0; `worktree=.worktrees/REQ-030/`, `branch=ticket/REQ-030-immediate-apply-color-opacity` |
| implementation commit | `git show --stat 5c7c1e2` | 8 files changed, +706/-421; new `lib/workbench/opacity.ts` |
| workbench suite | `node tests/workbench.mjs` | exit 0; opacity draft accept/refuse cases; `a color click applies immediately at style scope`; `clicking the already-current style color is a no-op`; `a valid opacity edit applies immediately at drawing scope`; `workbench engine cases agree`; `workbench new-icon/style/persistence cases agree` |
| fixtures | `node tests/workbench-fixtures.mjs` | exit 0; `fixture immediate-apply: PASS`; `28 / 28 PASS` |
| conformance | `CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts node --test tests/app-contract.test.mjs` | exit 0; `tests 23`, `pass 23`, `fail 0` |
| local gates | `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` | exit 0; all test suites pass; fixtures `28 / 28 PASS`; conformance `tests 23 / pass 23 / fail 0`; drift `all checks passed`; bundle `OK: build/ags-icme.js (3285752 bytes)`; typecheck `OK: 0 errors in the ags-icme tree`; `live-corpus: PASS` |
| release | `git rev-parse v0.63.1` / `git rev-parse v0.63.1^{commit}` | tag object `45c5f6884a0adf17a84aff5cf533309f0707ed2c`; commit `5c7c1e210fb4d721bbbf795fb5d0bed70da19790` |
| pushed | `git push origin main` + `git push origin v0.63.1` + `git ls-remote origin refs/heads/main refs/tags/v0.63.1` | main `3dc5a63..5c7c1e2`; tag `[new tag] v0.63.1`; remote main `5c7c1e210fb4d721bbbf795fb5d0bed70da19790`, remote tag `45c5f6884a0adf17a84aff5cf533309f0707ed2c` |

## Deferred

- The `dotfiles-v3` composition pin bump (`icme: v0.63.1`) belongs to the
  coordinator's next slice; no pins or live corpus data were edited here.
- Live GUI click-through (`make live-window`) was not run in this
  non-interactive environment; gates cover typecheck, bundle, units,
  fixtures, conformance, drift and live-corpus.
