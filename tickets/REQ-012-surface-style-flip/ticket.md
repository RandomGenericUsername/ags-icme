---
id: REQ-012
title: "Stage surface style flips through itr v0.5.0 set-surface-style"
kind: requirement
status: done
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

- [x] Selecting a declared style for the slot's surface stages one
  `surface_styles[surface] = style` change with a sentence and an exact
  `icons.yaml` diff; selecting the surface's already-effective style is a no-op.
- [x] A visible "use default" action stages `surface_styles[surface] --unset`
  (absent entry = server default = `styles[0]`).
- [x] The plan carries `surfaceStyle` / `surfaceStyleUnset` instructions,
  ordered after `add-style` and before the template/variant rows, and the GJS
  executor runs `manifest set-surface-style`; a refusal leaves the file
  untouched and staging intact.
- [x] A newly created style can be picked on a surface immediately, so
  create + pick + save yields a valid manifest (add-style then set-surface-style).
- [x] The engine/plan tests and the 8 fixtures cover the flip (exact verb +
  argv on bluetooth), with byte identity unchanged.
- [x] `make gates` green on the ticket branch.

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `lib/workbench/engine.ts` | 55-74 | `OpKind` gains `surfaceStyle` / `surfaceStyleUnset`; `StagedOp.surface` |
| `lib/workbench/engine.ts` | 92-100 | typed plan instructions `surfaceStyle` / `surfaceStyleUnset`, documented order |
| `lib/workbench/engine.ts` | 197-205, 640-646 | `StyleAxis.defaultStyle` / `canUseDefault` |
| `lib/workbench/engine.ts` | 355-362, 428-456 | staged surface selections + per-surface `styleOf` / `hasSurfaceStyle` |
| `lib/workbench/engine.ts` | 853-876 | one pending selection per surface (pick then unset replaces) |
| `lib/workbench/engine.ts` | 879-934 | `applyStyle(group, style, surface)` stages the surface row; `useDefaultStyle` stages `--unset` |
| `lib/workbench/engine.ts` | 1316-1326 | plan order: groups -> styles -> surface styles -> templates -> variants -> pins -> deletes |
| `lib/workbench/engine.ts` | 1385-1401, 1211-1218 | commit folds the selection into `group.surfaceStyles` (or deletes on unset); discard clears |
| `lib/workbench/manifest-verbs.ts` | 42-56, 96-112 | `ManifestSurfaceStyleArgs` + `manifestSetSurfaceStyleArgv` (`--style` / `--unset`) |
| `lib/itr.ts` | 9-20, 227-243, 271-274 | re-export + `manifestSetSurfaceStyle` executor over the same `runVerb` seam |
| `ui/workbench/save-gio.ts` | 4-25, 67-84 | executor cases for both instructions, no other change |
| `ui/workbench/Popover.ts` | 112-145 | axis click passes the slot's surface; `use default` action with the fallback tooltip |
| `tests/workbench.mjs` | 219-270 | style/surface flip suite: no-op, exact sentence/yaml, unset replacement, unserved refusal |
| `tests/workbench.mjs` | 290-344 | plan order with a newly created style + surface pick |
| `tests/workbench.mjs` | 346-424, 421-470 | exact argv; refused verb keeps staging, saved flip joins the corpus |
| `tests/workbench-fixtures.mjs` | 149-188 | `swap` pins the one `surfaceStyle` write |
| `tests/workbench-fixtures.mjs` | 189-258 | `surface` pins the bluetooth flip: exact verb + argv, no-op, `--unset`, bytes return |
| `README.md` | 142-176 | style axis is a write; save verbs include set-surface-style |
| `CHANGELOG.md` | 3-20 | v0.10.0 entry |

## Evidence

Baseline: `main` at `f3cd882` (clean), itr `v0.5.0` (`uv run itr --version` ->
`0.5.0 contract 0.2.0`), `dotfiles-assets` `v1.1.1`, `node v26.13.0`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create REQ-012 surface-style-flip` | exit 0; `worktree=.worktrees/REQ-012/`, `branch=ticket/REQ-012-surface-style-flip` |
| all gates | `CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` | exit 0; `8 / 8 PASS`; `conformance` OK; `bundle OK: build/ags-icme.js (1493160 bytes)`; `typecheck OK: 0 errors in the ags-icme tree` |
| unit + fixture suites | `node tests/workbench.mjs` | exit 0; `workbench engine cases agree` |
| fixtures | `node tests/workbench-fixtures.mjs` | exit 0; `8 / 8 PASS` (surface: "a badge flip on the bar is exactly one set-surface-style write, use default is one --unset and the bytes return") |
| the verb writes the row | `uv run itr manifest set-surface-style /tmp/opencode/flip/icons.yaml --group bluetooth --surface wallpaper --style badge` | exit 0; `Set surface_styles['wallpaper'] = 'badge' for group 'bluetooth' in ...`; `diff -u` is exactly `-    wallpaper: rune` / `+    wallpaper: badge` (one line, comments kept) |
| `--unset` removes the entry | `uv run itr manifest set-surface-style ... --surface wallpaper --unset` | exit 0; `diff -u` from the flipped file removes only `wallpaper: badge`; `dark-glass: badge` and the map stay |
| a refusal leaves the file untouched | `uv run itr manifest set-surface-style ... --group bluetooth --surface solid --style badge` | exit 1; `Invalid manifest field 'surface' value 'solid': is not a served surface ... (wallpaper, dark-glass)`; sha256 before = after (`3f84b5...06`) |
| create + pick is an ordered plan | `tests/workbench.mjs` "a newly created style can be picked on a surface" | `["style","surfaceStyle"]` and the full plan `group, style, surfaceStyle, template, variant, template, variant, template, variant, pin, delete` |
| a refusal keeps staging | `tests/workbench.mjs` "a refused surface verb keeps staging" | `stagedCount() === 1`, `styleOf("bluetooth","wallpaper") === "badge"` |

`make gates` needs `CONTRACTS_ROOT` inside a worktree because the Makefile
default (`$(CURDIR)/../contracts`) resolves under `.worktrees/`; this is the
documented local override, not a code change.
