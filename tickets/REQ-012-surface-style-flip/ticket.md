---
id: REQ-012
title: "Stage surface style flips through itr v0.5.0 set-surface-style"
kind: requirement
status: in-progress
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-012/
branch: ticket/REQ-012-surface-style-flip
---

# Stage surface style flips through itr v0.5.0 set-surface-style

## Requirement

REQ-011 gave the workbench `surface_styles` resolution but no writer: selecting
a declared style on the style axis was preview-only ("the manifest has no
selected-style field") and staged a group-global preview, not a manifest row.

That field now exists. itr v0.5.0 adds
`manifest set-surface-style ICONS --group G --surface S --style X [--unset]`
(comment-preserving ruamel write; any declared style on any served surface per
`dotfiles-assets` v1.1.1; `--unset` removes the entry so the surface falls back
to `styles[0]`; `bar_mappings.states` untouched). Selecting a declared style
for the slot's surface must therefore stage `surface_styles[surface] = style`,
and a "use default" action must stage `--unset`.

Scope: this repo only (`lib/workbench/*`, `ui/workbench/*`, `lib/itr.ts`,
tests/fixtures, README/CHANGELOG/ticket). Out: any itr / `dotfiles-assets` /
`dotfiles-v3` edit, any pin or tag write from the tool.

## Acceptance

- [ ] Selecting a declared style for the slot's surface stages one
  `surface_styles[surface] = style` change with a sentence and an exact
  `icons.yaml` diff; selecting the surface's already-effective style is a no-op.
- [ ] A visible "use default" action stages `surface_styles[surface] --unset`
  (absent entry = server default = `styles[0]`).
- [ ] The plan carries `surfaceStyle` / `surfaceStyleUnset` instructions,
  ordered after `add-style` and before the template/variant rows, and the GJS
  executor runs `manifest set-surface-style`; a refusal leaves the file
  untouched and staging intact.
- [ ] A newly created style can be picked on a surface immediately, so
  create + pick + save yields a valid manifest (add-style then set-surface-style).
- [ ] The engine/plan tests and the 8 fixtures cover the flip (exact verb +
  argv on bluetooth), with byte identity unchanged.
- [ ] `make gates` green on the ticket branch.
