---
id: REQ-027
title: "Make the workbench fill the window and scroll the right pane and drawer"
kind: requirement
status: in-progress
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-027/
branch: ticket/REQ-027-workbench-scroll-fill
---

# Make the workbench fill the window and scroll the right pane and drawer

## Requirement

The owner reported (with a screenshot) that the workbench right pane clips at
the top and leaves a huge empty middle: the spot/group inspector and drawing
manager are a plain `Gtk.Box` with no scroll area, while the staged drawer sits
at the bottom. The window should use its full height and each pane should scroll
independently.

1. **The workbench fills the window.** The workbench root is the vexpand child
   of its window; no parent caps its height or puts it in a non-expanding box.
   `body` vexpands and both `left` and `right` fill it.
2. **The right pane scrolls.** Wrap the right pane (inspector and drawing
   manager) in a vertical `Gtk.ScrolledWindow` (hscroll `NEVER`, vscroll
   `AUTOMATIC`, hexpand/vexpand), so long inspector content scrolls inside the
   pane instead of clipping at the top. The left tree keeps its own
   ScrolledWindow; the two scroll independently.
3. **The staged drawer is a bottom panel that cannot starve the body.** It is
   hidden by default, revealed by **review changes**, uses a `Gtk.Revealer`
   (or an equivalently sized box) capped to a sensible share of the window
   (roughly 28-32%), and carries its own scrolled diff. When hidden, the body
   gets the full height; no fixed pane height leaves a dead gap.
4. **Chrome stays fixed.** The top bar, tabs, toolbar/help and footer do not
   scroll; only the tree and inspector scroll inside the body.
5. **CSS.** `.wb-inv-body`, `.wb-manager-pane` and `.wb-drawer` make the panes
   fill and the drawer sit flush at the bottom; remove any min-height that
   creates the gap.
6. **Structural tests.** The pure suite cannot render GTK, so conformance
   asserts the right pane is inside a ScrolledWindow, the body and panes
   vexpand, the drawer is a revealer/sized panel, and no fixed pane height
   remains.
7. **Release.** Run `make test`, `make conformance`, `make drift`,
   `make typecheck`, `make bundle` and `make ci`; tag `v0.18.7`; update the
   composition pin to `icme: v0.18.7`.

## Acceptance

- [ ] The workbench root and body fill the window; left and right panes both
  vexpand inside the body.
- [ ] The right pane is a vertical ScrolledWindow (hscroll NEVER, vscroll
  AUTOMATIC) that scrolls inspector/manager content instead of clipping it.
- [ ] The staged drawer is hidden by default and revealed by **review
  changes**; it is capped to roughly 28-32% of the window with its own scrolled
  diff and does not take height when hidden.
- [ ] The top bar, tabs, toolbar/help and footer stay fixed; tree and inspector
  scroll independently.
- [ ] `.wb-inv-body`, `.wb-manager-pane`, `.wb-drawer` fill the panes and the
  drawer sits flush at the bottom; no min-height creates a gap.
- [ ] Conformance asserts the pane/drawer structure and the absence of fixed
  pane heights.
- [ ] `make test`, `make conformance`, `make drift`, `make typecheck`,
  `make bundle` and `make ci` pass.
- [ ] Annotated tag `v0.18.7`; composition pin `icme: v0.18.7`.
