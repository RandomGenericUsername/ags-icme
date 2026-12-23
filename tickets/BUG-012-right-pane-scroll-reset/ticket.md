---
id: BUG-012
title: "Clicking a shape or color in the icon page Colors editor scrolls the right pane back to the top"
kind: bug
status: in-progress
lane: direct
severity: medium
tag: v0.63.5
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-012/
branch: ticket/BUG-012-right-pane-scroll-reset
repro: "CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts node --test tests/app-contract.test.mjs (the right-pane scroll-preservation assertions); in the live editor open an icon, scroll the right pane down to Colors, then click a shape in the preview/shapes list or click a palette color in the Colors section."
observed: "Every in-place interaction calls renderAll() -> renderPane(), which clearHost(right) removes the scrolled child and appends a fresh widget tree; Gtk.ScrolledWindow's vertical adjustment resets to 0 when the scrolled child is removed, so the right pane jumps to the top on every shape selection or palette color click (also live opacity typing, style Change/Remove, tab/scope switches)."
expected: "In-place rebuilds of the same right-pane identity preserve the vertical adjustment value across clearHost/re-render, restoring it after the new content is laid out (clamped to the new maximum) so shape clicks, palette color clicks, live opacity edits, tab/scope switches and style Change/Remove never jump to the top; navigating to a different icon/place/drawing/state/style or New icon resets the pane to the top; immediate apply, Revert, style Remove undo, focus/caret, geometry-neutral hover/fixed status slots and no-token-name behavior are unchanged."
---

# Clicking a shape or color scrolls the right pane back to the top

## Repro

- Contract/regression:
  `CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts node --test tests/app-contract.test.mjs`
- Live: open an icon in the workbench, scroll the right pane down to the
  **Colors** section, then click a shape in the preview or shapes list, or
  click a palette color / **Automatic surface ink**.

## Observed

Every in-place click calls `renderAll()` -> `renderPane()`, which calls
`clearHost(right)` and appends a new widget tree. Removing the scrolled child
resets `rightScroll`'s vertical adjustment to 0, so the pane jumps to the top
after every shape click or palette color click. The same rebuild path affects
live opacity typing, tab/scope clicks, style Change/Remove and other in-place
updates.

## Expected

- In-place rebuilds of the SAME right-pane identity keep the vertical scroll
  position (captured before clearing, restored after the new child is laid
  out and clamped to the new upper bound).
- Navigating to a DIFFERENT identity (another icon, place, drawing/state,
  style, or New icon) resets the pane to the top.
- Immediate apply (REQ-030), before→after + Revert (REQ-031), style Remove
  undo (BUG-011), focus/caret preservation while typing opacity, hover layout
  neutrality / fixed status slots (BUG-010), in-window-only controls and no
  visible token names all stay intact.
- Regression tests pin the preserving render path and identity reset rule in
  `tests/app-contract.test.mjs`.

## Fix notes

Root cause confirmed at `v0.63.4` (`03e96f7`): `renderPane()`
(`ui/workbench/Bench.tsx`) clears `right` (the child of `rightScroll`) and
re-appends the freshly built pane on every `renderAll()`, including the shape
preview gesture click, shape list row click and `chooseColor()` palette apply.
Removing the scrolled child resets the `Gtk.ScrolledWindow` vertical
adjustment to 0. The planned fix captures the adjustment value before
`clearHost(right)`, computes a pane identity (New icon / icon group + style +
effective state / place slot), preserves only when the identity is unchanged,
and restores the value after the new content is appended once GTK layout has
published the new adjustment range (`changed` signal plus a post-layout idle
fallback), clamping to the new maximum. A different identity explicitly
resets to the top.

## Acceptance

- [ ] `renderPane()` captures the right scroll adjustment before clearing and
      restores it after append/layout only when the pane identity is unchanged.
- [ ] Shape preview click, shapes-list click, `chooseColor()` palette clicks,
      live opacity, tab/scope switch and style Change/Remove preserve scroll.
- [ ] Different icon/place/drawing/state/style/New icon resets to the top.
- [ ] Existing immediate-apply, Revert, BUG-011 Remove undo, focus/caret,
      BUG-010 hover/status geometry and no-token-name behavior are unchanged.
- [ ] Regression assertions in `tests/app-contract.test.mjs` cover the
      preserving path, adjustment clamping/after-layout restore and identity
      reset.
- [ ] `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` passes.
- [ ] Release: commit, fast-forward main, annotated tag `v0.63.5` pushed with
      main to origin; evidence recorded in ticket/CHANGELOG/README.
