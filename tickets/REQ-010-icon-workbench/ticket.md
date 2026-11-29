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

- [x] Canvas: scene 1920x1080, bar 48 / icons 28, panel 340 / rows 44 / icons
  20, live palette ink (`wallpaper -> on_backdrop`, `dark-glass ->
  on_surface`), inert chrome dimmed, labeled zoom fit / 1:1 / 2x inspection.
- [x] Slots derived from the declared app layout and keyed
  `(group, surface, state-key)`; no per-slot registry.
- [x] Popover: 300px, title, ink line (swatch + sentence, role secondary),
  group-scoped tiles (inspection only; live state ringed), fixed read-only
  state map, style axis with `+ style` (name-only -> one SVG per state, dashed
  placeholder for unloaded states), per-variant placeholder editor
  (`COLOR_*` role pins, `OPACITY_*` numbers 0..1, live preview, staged),
  guarded delete, import tile.
- [x] Import: reuse-or-create search, drop/paste, real parse (shapes, literal
  colors, existing tokens), family-typed proposal, ladder detection, name ->
  staged variant, new category (name + surface + serves) -> staged row.
- [x] Staging: sentences + exact `icons.yaml` diff; Save writes the authoring
  checkout -> `icme.saved` -> regenerate/refresh; Discard reverts; promotion
  note; browsing never mutates the live desktop.
- [x] ASCII/SVG-only chrome (no font-fallback glyphs).
- [x] Fixture harness 8/8 green; `make gates` (test, conformance, drift,
  bundle, typecheck) green; annotated tag cut.

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `lib/workbench/layout.ts` | 1-108 | scene/chrome metrics, `APP_LAYOUT` call sites, `deriveSlots`, labeled zoom scale |
| `lib/workbench/art.ts` | 1-382 | canonical schema-v2 art, surface contract, token roles, fixed state map, corpus index |
| `lib/workbench/serialize.ts` | 1-93 | import normalisation/parsing, geometry signature, canonicalizer |
| `lib/workbench/import.ts` | 1-83 | family-typed token proposal + ladder detection |
| `lib/workbench/engine.ts` | 1-1187 | staging registries, popover models, guarded delete, style axis, save pipeline + typed write plan |
| `ui/workbench/glyph.ts` | 1-67 | Rsvg -> texture icons and the SVG-only chrome glyph set |
| `ui/workbench/Canvas.ts` | 1-204 | the desktop mirror (wallpaper band, 48/28 bar, 340/44/20 panel, zoom) |
| `ui/workbench/Popover.ts` | 1-509 | the 300px slot popover: tiles, style axis, state map, tokens, import steps |
| `ui/workbench/Workbench.ts` | 1-256 | footer, changes drawer, toast, save wiring, palette follow |
| `ui/workbench/save-gio.ts` | 1-91 | GJS executor: pins via itr, imported templates + register, refusal for rows |
| `ui/EditorWindow.tsx` | 46, 452-536 | window body is the workbench; legacy panel assembly retired |
| `style.css` | 583-728 | workbench chrome bound to palette.v1 roles |
| `tests/workbench.mjs` | 1-160 | engine unit suite (layout, parse, merge order, staging, save guard) |
| `tests/workbench-fixtures.mjs` | 1-340 | the 8-fixture acceptance suite, adapted to the engine |
| `Makefile` | 24 | `workbench workbench-fixtures` in `TEST_SUITES` |
| `README.md` | 119-173, 265-277 | workbench screen, fixture contract, repo layout |
| `CHANGELOG.md` | 3-41 | v0.8.0 notes |
| `tickets/REQ-010-icon-workbench/ticket.md` | 1-163 | this ticket |

## Evidence

Baseline: `main` at `7c42cfd` (clean), `ags version 3.1.0`, `node v26.13.0`,
`make test` exit 0 before any edit.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create REQ-010 icon-workbench` | exit 0; `worktree=.worktrees/REQ-010/`, `branch=ticket/REQ-010-icon-workbench` |
| fixture suite 8/8 | `node tests/workbench-fixtures.mjs` | exit 0; `syntax/paint/scope/swap/surface/import/save/byteidentity` all `PASS`, `8 / 8 PASS` |
| engine unit suite | `node tests/workbench.mjs` | exit 0; `workbench engine cases agree` (61 `ok` lines) |
| all suites | `make gates CONTRACTS_ROOT=... AGS_PLATFORM_DEV=...` | exit 0; all `==> test:` suites green |
| conformance | same run | `node --test tests/app-contract.test.mjs`: `pass 16`, `fail 0` |
| drift | same run | `all checks passed` |
| bundle | same run | `OK: build/ags-icme.js (1376900 bytes)` |
| typecheck | same run | `tolerated third-party errors (/usr/share/ags/js): 28`, `OK: 0 errors in the ags-icme tree` |
| dev-run smoke | `timeout 8 ags run -d .` | exit 0, no GTK/JS criticals; output identical to the v0.7.0 baseline (`{"failed":"malformed appearance-refresh request",...}`, pre-existing) |
| legacy assembly removed | `grep -c unifiedRoot ui/EditorWindow.tsx` | absent; window child is `{workbenchRoot}` |
| ASCII chrome | fixture `syntax` | 29 user-facing strings match `^[\x20-\x7e\n]*$` |

## Deviations

1. **The fixture harness is engine-level, not browser/DOM.** The hand-off
   allows "an equivalent headless harness"; the real app is AGS/GTK. So
   `tests/workbench-fixtures.mjs` drives the same `lib/workbench/*` functions
   the GTK view renders and asserts the same eight fixtures:
   `syntax` = module load under node type-stripping + ASCII-chrome audit
   (compilation is `make typecheck` / `make bundle`);
   `paint` = the true-size contract plus every slot's save-truth bytes and ink
   (GTK pixels are not measurable from node; the view rasterises the same
   bytes); `byteidentity` = canonical-serializer identity instead of
   `innerHTML` normalisation. The file header records this.
2. **Save is partial by design until itr slices 2/3.** The GJS executor writes
   variant placeholder pins (`itr mapping set`) and imported art (template
   file + `itr mapping register`). `icons.yaml` rows for a style switch, a
   created style, style-art, a new category or a delete have no pinned itr
   verb yet, so the executor throws `UnsupportedRowError` **before writing
   anything**; the save reports the failure and staging survives.
   The fixture suite pins the pipeline through the injected writer seam.
3. **The legacy three-pane editor is no longer the window body.** Its modules
   (`Preview`, `SelectionPanel`, `TemplatesTab`, `GroupTree`, `ScopeSwitch`,
   `InputsPanel`, `TokenPicker`, `DiffPane`) stay compiled and unit-tested as
   the shell library; removal is the follow-up template-surgery slice.
4. **Tile tools are always visible.** GTK cannot hover-reveal a child in a
   non-button container without a motion controller; the placeholder and delete
   buttons sit in a 16px tools row on every tile instead of appearing on hover.
5. **The popover is a native `Gtk.Popover`.** It is anchored to the slot
   widget by GTK; the mockup's arithmetic (300px, clamped coordinates) is not
   reproduced because GTK owns placement at every zoom. Width is pinned to
   300px and the model's width is fixture-asserted.
6. **The wallpaper band falls back to the palette gradient** when
   `$XDG_STATE_HOME/dotfiles/current/wallpaper.png` is absent (same fallback
   colour as the mockup's gradient).
7. **`manifestRegister`'s output path is provisional**
   (`<templateDir>/<group>-<variant>.svg`) pending the assets slice's artifact
   naming rule; `template`/`output` are the only two knobs the pinned verb has.
8. **Group data is the canonical mockup subset** (6 groups, 15 variants), not
   the live 106-template corpus: the workbench consumes the schema_major 2
   model that `dotfiles-assets` (slice 3) and the manifest producer (slice 6)
   have not published yet.

## Remaining work

- itr manifest write verbs (style / category / style-art / delete rows): add
  them in slices 2/3, then delete `UnsupportedRowError` and the `row` write
  plan branch.
- Feed the engine from the live corpus (`mappingShow` + the schema_major 2
  manifest) so the canvas lists every real group, style and state key.
- Delete the legacy panel modules once the workbench subsumes template surgery.
- `dotfiles-v3/dotfiles/provisioning/apps.yaml` icme pin bump (parent session;
  this repo does not edit pins).

## Closeout

Commits on `ticket/REQ-010-icon-workbench`: `d7fcdb2` (ticket + index),
`436d604` (engine + the two suites), `3d82ce5` (the workbench screen + save
wiring), `fa350b4` (README, v0.8.0 changelog, ticket evidence), `22e9029`
(ticket line-range correction). Annotated tag `v0.8.0` on `22e9029`; fast-forward
merged to `main` after `make gates` exit 0. Consumer pin the parent session needs:
`dotfiles-v3/dotfiles/provisioning/apps.yaml` icme `tag: v0.7.0` -> `v0.8.0`
(repo `https://github.com/RandomGenericUsername/ags-icme.git`).
