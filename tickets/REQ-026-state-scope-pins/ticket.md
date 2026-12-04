---
id: REQ-026
title: "Select a state in the drawing manager and pin a placeholder at drawing, style or group scope"
kind: requirement
status: in-progress
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-026/
branch: ticket/REQ-026-state-scope-pins
---

# Select a state in the drawing manager and pin a placeholder at drawing, style or group scope

## Requirement

The drawing manager opens on one state and its state tiles are inert, so the
owner can only edit the state the manager happened to open with. A placeholder
edit is also always variant-scoped, so there is no way to apply one change to
every state. The corpus and `itr` support both levels:
`itr mapping set` without `--variant` is a group-scope pin (every style and
state); with `--variant` it is one drawing.

1. **State selection is navigation.** Clicking a state tile in the drawing
   manager's tile grid opens that state's drawing with
   `engine.openDrawing(group, state, style, surface)`: the same group, style
   and surface, and the same spot context (Back to spot stays). The header
   names the selected state. The state map stays read-only: no state-to-variant
   remap and no staged op.
2. **Every placeholder edit has a scope.** The token editor offers, per token:
   - **This drawing** - the existing variant pin
     (`itr mapping set --variant`);
   - **All states in this style** - bulk variant pins for every state row in
     the selected style (one op per state; the save plan writes N variant
     ops);
   - **Whole group** - a group-scope pin, the new op
     `{kind:"groupPin", group, token, value}`; `save-gio` runs
     `itr mapping set <icons.yaml> --icon <group> --placeholder <token>
     --token <value>` with no `--variant`.
   Switching scope for a token keeps its typed value. The group-scope preview
   is what Save would render, and a staged group pin reports the origin
   **group pin (staged)**.
3. **Existing rules stay.** The variant-pin path, the read-only surface-owned
   `COLOR_FOREGROUND`/`COLOR_JOIN` rule and the no-per-style-pin rule are
   unchanged. "All states in this style" is a bulk of variant pins, not a new
   pin level.
4. **Tests and fixtures.** State navigation (full -> high -> medium) keeps the
   spot/style/surface and leaves the state map unmoved. The three scopes stage
   the right ops and argv (one variant, N variants, one group-scope). Preview
   and staged counts are asserted. A group-scope pin survives a reload
   fixture.
5. **Release.** Run `make test`, `make conformance`, `make drift`,
   `make typecheck`, `make bundle` and `make ci`; tag `v0.18.6`; update the
   composition pin to `icme: v0.18.6`.

## Acceptance

- [ ] Clicking a state tile in the drawing manager opens that drawing with the
  same group/style/surface and keeps the spot context; the header names the
  selected state.
- [ ] State navigation stages nothing and never changes the fixed state map.
- [ ] The placeholder editor offers This drawing / All states in this style /
  Whole group per token; changing scope keeps the value.
- [ ] This drawing stages the existing variant pin; All states in this style
  stages one variant pin per state row in the selected style; Whole group
  stages one group-scope pin.
- [ ] The whole-group write is `itr mapping set` without `--variant`, the
  staged preview matches Save, and the origin reads **group pin (staged)**.
- [ ] Unit/fixture coverage for navigation, all three scopes, preview/counts,
  the unmoved state map and the reloaded group pin.
- [ ] `make test`, `make conformance`, `make drift`, `make typecheck`,
  `make bundle` and `make ci` pass.
- [ ] Annotated tag `v0.18.6`; composition pin `icme: v0.18.6`.

## What changed

(to be filled after the implementation commit)

## Evidence

Baseline: `main` at `45b3b39` (clean, `v0.18.5`), worktree
`.worktrees/REQ-026/`, branch `ticket/REQ-026-state-scope-pins`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create REQ-026 state-scope-pins` | exit 0; `worktree=.worktrees/REQ-026/`, `branch=ticket/REQ-026-state-scope-pins` |
| baseline | `git log --oneline -1` | `45b3b39` |

## Deferred

- The composition pin `icme: v0.18.6` belongs to `dotfiles-v3`; this ticket's
  scope is the `ags-icme` repo only, so the parent composition session applies
  the pin.
