---
id: REQ-010
title: "Build the Icon Workbench: the desktop mirror, slot popover, import, staging drawer"
kind: requirement
status: in-progress
lane: direct
links:
  openspec: dotfiles-v3/openspec/changes/add-icon-workbench
  bmad: none
worktree: .worktrees/REQ-010/
branch: ticket/REQ-010-icon-workbench
---

# Build the Icon Workbench: the desktop mirror, slot popover, import, staging drawer

## Requirement

Slice 4b of REQ-149. Port the validated `icon-workbench-v2.html` mockup into the
real AGS app: the canvas IS the desktop (live wallpaper, 1920x1080 scene, 48px
transparent bar with 28px icons, 340px panel with 44px rows and 20px icons, ink
from the surface contract), the slot popover (300px: ink line, style axis,
group-scoped inspection tiles, fixed state map, per-variant placeholder editor,
guarded delete, import tile), the import flow (reuse-or-create, drop/paste, real
parse, family-typed token proposal, ladder = one template + `OPACITY_*`, new
category row), and the staging drawer (sentences + exact `icons.yaml` diff,
Save -> write checkout -> `icme.saved` -> regenerate/refresh, Discard, promotion
note).

Executable criteria: the mockup's 8 fixtures (`syntax`, `paint`, `scope`,
`swap`, `surface`, `import`, `save`, `byteidentity`),
`dotfiles-v3/openspec/changes/add-icon-workbench/inputs/prototype-v2-runner.mjs`
and `wb-v2-audit.py`.

Scope: this repo only (`lib/workbench/*`, `ui/workbench/*`, the
`EditorWindow` window body, `style.css`, tests, README/CHANGELOG). Out: any
`dotfiles-v3` / itr / dotfiles-assets / apps.yaml edit, any pin or tag write from
the tool, and the legacy per-file editor panels (retained as the shell library).

## Acceptance

- [ ] Canvas: scene 1920x1080, bar 48 / icons 28, panel 340 / rows 44 / icons
  20, live palette ink (`wallpaper -> on_backdrop`, `dark-glass ->
  on_surface`), inert chrome dimmed, labeled zoom fit / 1:1 / 2x inspection.
- [ ] Slots derived from the declared app layout and keyed
  `(group, surface, state-key)`; no per-slot registry.
- [ ] Popover: 300px, title, ink line (swatch + sentence, role secondary),
  group-scoped tiles (inspection only; live state ringed), fixed read-only
  state map, style axis with `+ style` (name-only -> one SVG per state, dashed
  placeholder for unloaded states), per-variant placeholder editor
  (`COLOR_*` role pins, `OPACITY_*` numbers 0..1, live preview, staged),
  guarded delete, import tile.
- [ ] Import: reuse-or-create search, drop/paste, real parse (shapes, literal
  colors, existing tokens), family-typed proposal, ladder detection, name ->
  staged variant, new category (name + surface + serves) -> staged row.
- [ ] Staging: sentences + exact `icons.yaml` diff; Save writes the authoring
  checkout -> `icme.saved` -> regenerate/refresh; Discard reverts; promotion
  note; browsing never mutates the live desktop.
- [ ] ASCII/SVG-only chrome (no font-fallback glyphs).
- [ ] Fixture harness 8/8 green; `make gates` (test, conformance, drift,
  bundle, typecheck) green; annotated tag cut.

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `tickets/REQ-010-icon-workbench/ticket.md` | 1-120 | this ticket |
| `tickets/INDEX.md` | - | requirement row |

## Evidence

Baseline: `main` at `7c42cfd` (clean), `ags version 3.1.0`, `node v26.13.0`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create REQ-010 icon-workbench` | exit 0; `worktree=.worktrees/REQ-010/`, `branch=ticket/REQ-010-icon-workbench` |

## Deviations

(none yet)

## Closeout

(pending)
