---
id: BUG-013
title: "Clicking state/style/drawing cells on the icon page scrolls the right pane back to the top"
kind: bug
status: done
lane: direct
severity: medium
tag: v0.63.6
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-013/
branch: ticket/BUG-013-icon-scroll-state-style
repro: "CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts node --test tests/app-contract.test.mjs (the right-pane scroll-preservation assertions); in the live editor open an icon page, scroll the right pane down to Its drawings, then click any state/style cell (e.g. high/badge), a style/default/category control, or an inline + Style form control."
observed: "rightPaneIdentity() in ui/workbench/Bench.tsx embedded the selected style and effective state (`icon|<groupId>|<style>|<state>`), so selecting a drawing cell or changing the state/style/default/category selection changed the identity; renderPane() then treated the rebuild as navigation, captured previousScroll = 0 and reset the vertical adjustment to the top."
expected: "The right pane preserves its vertical scroll position across all in-icon interactions: changing state, style, drawing cell, default/category overrides, + Style form, shape/color selection, tabs/scopes and style Change/Remove on the same icon. It resets to the top only when genuinely switching context: another icon/group in the sidebar, a place pane/row, or the New icon wizard. The BUG-012 post-allocation/clamped restore, immediate apply (REQ-030), before->after/Revert (REQ-031), style Remove undo (BUG-011), focus/caret and hover/status geometry neutrality (BUG-010), in-window-only controls and no-token-names stay unchanged."
---

# Clicking state/style/drawing cells on the icon page scrolls the right pane back to the top

## Repro

- Contract/regression:
  `CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts node --test tests/app-contract.test.mjs`
- Live: open an icon page, scroll the right pane down to **Its drawings**,
  then click any state/style cell (for example `high` × `badge`), a
  default/category style button, or a `+ Style` form control.

## Observed

`rightPaneIdentity()` returned `icon|<group>|<style>|<state>`; any click that
changed `selectedState`/`selectedStyle` changed the identity, so `renderPane()`
treated the in-place rebuild as navigation, discarded the captured scroll
value and reset the right pane to the top.

## Expected

- In-icon interactions preserve the right-pane vertical scroll position:
  drawing-cell clicks, style/state switches, default/category style overrides,
  `+ Style` open/close/add, shape/palette selection, live opacity typing,
  tab/scope switches and style Change/Remove.
- Navigation resets to the top: another icon/group from the sidebar, a place
  pane/row, or the New icon wizard.
- Existing BUG-010/011/012 and REQ-030/031 behavior is unchanged.

## Fix notes

Root cause: the pane identity was too fine-grained (it included state/style).
The icon-page identity is now `icon|<group>` (independent of state/style/
drawing), place panes stay `place|<consumer>|<panel>|<slot>` and the wizard
stays `new-icon`. `renderPane()` keeps the BUG-012 capture-before-clear and
post-layout/clamped restore, so in-icon rebuilds preserve the offset while a
different sidebar icon/group, place row or New icon resets to the top.

## Acceptance

- [x] `rightPaneIdentity()` returns `icon|<group>` for icon pages (ignores
      state/style/drawing), `place|<consumer>|<panel>|<slot>` for place panes
      and `new-icon` for the wizard.
- [x] Its drawings controls (drawn/missing drawing cells, default/category
      style overrides, missing-cell dropdown, `+ Style` form) rebuild through
      `renderAll()` while the identity is unchanged.
- [x] Sidebar icon selection, place row/pane selection and New icon change the
      identity and reset to the top.
- [x] BUG-012 post-allocation/clamped restore and BUG-010/011, REQ-030/031
      behavior are unchanged.
- [x] Regression assertions in `tests/app-contract.test.mjs` cover the
      group-only icon identity, in-icon controls and navigation reset.
- [x] `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` passes.
- [x] Release: commit, fast-forward main, annotated tag `v0.63.6` pushed with
      main to origin; evidence recorded in ticket/CHANGELOG/README.

## What changed

| Path | Change |
| --- | --- |
| `ui/workbench/Bench.tsx` | `rightPaneIdentity()` anchored icon panes to `icon|${selectedGroup}` (no state/style), keeping `place|consumer|panel|slot` and `new-icon`; BUG-012 capture/post-layout restore untouched |
| `tests/app-contract.test.mjs` | updated scroll test: asserts icon identity ignores state/style/drawing, Its drawings controls/state pills rebuild in place, sidebar icon/place/New-icon navigation changes identity, and the BUG-012 restore chain stays intact |
| `README.md` | Fill-and-scroll bullet documents in-icon navigation preservation and reset on different icon/place/wizard |
| `CHANGELOG.md` | `v0.63.6` BUG-013 fix + tests entry |

## Evidence

Baseline: `main` at `2831503` (clean, after `v0.63.5`), worktree
`.worktrees/BUG-013/`, branch `ticket/BUG-013-icon-scroll-state-style`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh check-clean && bash scripts/worktree-guard.sh create BUG-013 icon-scroll-state-style` | exit 0; `worktree=.worktrees/BUG-013/`; `branch=ticket/BUG-013-icon-scroll-state-style` |
| planning commit | `git show --stat --oneline fb15ccf` | 2 files: `tickets/BUG-013-icon-scroll-state-style/ticket.md` + `tickets/INDEX.md`, 52 insertions |
| implementation commit | `git show --stat --oneline b902ad2` | 4 files changed, 88 insertions(+), 26 deletions(-) |
| gates | `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` | `GATES_EXIT=0`; all unit suites pass; `30 / 30 PASS`; conformance `ℹ tests 24`, `ℹ pass 24`, `ℹ fail 0` (incl. `the right pane preserves scroll across in-place rebuilds and resets on navigation`); `all checks passed`; `OK: build/ags-icme.js (3419356 bytes)`; `OK: 0 errors in the ags-icme tree`; `live-corpus: PASS` |
| release | `git rev-parse v0.63.6` / `git rev-parse v0.63.6^{commit}` | tag object `77e4fb51075b68bc07d138aae605bc7a6a675084`; commit `b902ad2eb99416f432a2dd94253ed82ec2274554` |
| pushed | `git push origin main v0.63.6` | exit 0; main `2831503..b902ad2`; tag `[new tag] v0.63.6` |

## Deferred

- The `dotfiles-v3` composition pin bump (`icme: v0.63.6`) belongs to the
  coordinator's next slice; no pins or live corpus data were edited here.
- Live GUI click-through (`make live-window`) was not run in this
  non-interactive environment; gates cover typecheck, bundle, units,
  fixtures, conformance, drift and live-corpus, and source-contract assertions
  pin the identity/handler paths.
