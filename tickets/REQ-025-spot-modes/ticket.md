---
id: REQ-025
title: "Group a consumer's runtime modes under one spot"
kind: requirement
status: proposed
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

- [ ] The Consumers view groups slots sharing `spot` into one spot row and
  shows a mode selector when a spot has more than one mode.
- [ ] A slot without `spot` remains one spot keyed by its slot id.
- [ ] Selecting a mode selects that slot for the existing spot inspector, and
  the selection survives a re-render.
- [ ] The Consumers tab shows its own heading; the Library heading and view are
  unchanged.
- [ ] The bar fixture groups the three network slots into one spot with three
  modes; tests cover the heading and search filtering.
- [ ] The program tuple is `ags-platform v1.9.2` / `contracts v0.14.0`.
- [ ] `make test`, `make conformance`, `make drift`, `make typecheck`,
  `make bundle` and `make ci` pass.
- [ ] Annotated tag `v0.18.5`; composition pin `icme: v0.18.5`.
