---
id: BUG-013
title: "Clicking state/style/drawing cells on the icon page scrolls the right pane back to the top"
kind: bug
status: in-progress
lane: direct
severity: medium
tag: v0.63.6
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-013/
branch: ticket/BUG-013-icon-scroll-state-style
repro: "CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts node --test tests/app-contract.test.mjs (the right-pane scroll-preservation assertions); in the live editor open an icon page, scroll the right pane down to Its drawings, then click any state/style cell (e.g. high/badge), a style/default/category control, or an inline + Style form control."
observed: "rightPaneIdentity() in ui/workbench/Bench.tsx embeds the selected style and effective state (`icon|<groupId>|<style>|<state>`), so selecting a drawing cell or changing the state/style/default/category selection changes the identity; renderPane() then treats the rebuild as navigation, captures previousScroll = 0 and resets the vertical adjustment to the top."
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

`rightPaneIdentity()` returns `icon|<group>|<style>|<state>`; any click that
changes `selectedState`/`selectedStyle` changes the identity, so `renderPane()`
treats the in-place rebuild as navigation, discards the captured scroll value
and resets the right pane to the top.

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
Make the icon-page identity `icon|<group>` (independent of state/style/drawing),
keep `place|<consumer>|<panel>|<slot>` for place panes and `new-icon` for the
wizard, and keep the BUG-012 capture-before-clear/post-layout-clamped restore.
