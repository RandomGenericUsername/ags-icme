---
id: REQ-011
title: "Close the workbench save gap: manifest-row verbs and the live corpus"
kind: requirement
status: in-progress
lane: direct
links:
  openspec: dotfiles-v3/openspec/changes/add-icon-workbench
  bmad: none
worktree: .worktrees/REQ-011/
branch: ticket/REQ-011-live-corpus-save
---

# Close the workbench save gap: manifest-row verbs and the live corpus

## Requirement

REQ-010 shipped the workbench with two documented gaps (ticket "Remaining
work" items 1 and 2): every style / category / style-art / delete row was
rejected by the GJS executor (`UnsupportedRowError`) because the pinned itr CLI
had no manifest writer, and the engine resolved a six-group mockup subset
instead of the authoring checkout.

itr v0.4.0 closes the writer gap with the pinned manifest row verbs
(`manifest add-group`, `add-style`, `add-variant`, `delete-variant`: family and
value guards, duplicate refusals, mapped-variant delete refusal,
comment-preserving writes). This ticket routes the staged rows through them and
feeds the engine from the real corpus.

Scope: this repo only (`lib/workbench/*`, `ui/workbench/*`, `lib/itr.ts`,
tests, fixtures, README/CHANGELOG). Out: any `dotfiles-v3` / itr /
`dotfiles-assets` edit, any pin or tag write from the tool.

## Acceptance

- [x] Style / style-art / import / category / delete rows are written through
  the pinned itr manifest verbs over the existing shell-out seam (D5), and the
  injectable `SaveWriter` still drives the fixtures.
- [x] The write plan is ordered so no intermediate file is invalid (groups ->
  styles -> template files -> variant rows -> pins -> deletes; a bare category
  is the documented intermediate before its first `add-variant`).
- [x] A refused verb leaves staging intact and surfaces its guard text in the
  drawer; `UnsupportedRowError` and the `row` write branch are gone.
- [x] Groups, styles, `surface_styles`, state tables and rows load from the
  authoring checkout's `icons.yaml` (structure read locally, art/pins/palette
  through `itr mapping show`); the declared bar/panel call sites are unchanged.
- [x] A missing group or a call site whose surface the group does not serve is
  loud in the popover; nothing paints a silent blank.
- [x] The 8 fixtures stay meaningful on real corpus data (no weakened
  assertion); ASCII/SVG-only chrome unchanged; `make gates` green.

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `lib/workbench/manifest-read.ts` | 1-401 | row reader: surface, serves, styles, surface_styles, `bar_mappings.states`, per-row state/style/surface; loud on anything unreadable |
| `lib/workbench/corpus.ts` | 1-219 | corpus model: manifest rows + `mapping show` art -> `GroupDef` (cells, pins, params); `styleForSurface`, `rowForState` |
| `lib/workbench/manifest-verbs.ts` | 1-83 | pure argv builders for the four `itr manifest` verbs |
| `lib/workbench/engine.ts` | 1-1419 | real-corpus resolution, missing-group/unserved-surface notes, typed `WriteInstruction` plan (group/style/template/variant/pin/delete), commit for added/deleted rows |
| `lib/workbench/art.ts` | 1-117 | mockup art, `GROUPS` and `CORPUS_INDEX` removed; palette, surface contract, token roles and the dashed placeholder stay |
| `lib/workbench/layout.ts` | 78-107 | battery call sites resolve the real `discharging-75` state |
| `lib/itr.ts` | 200-264 | typed `manifest add-*` / `delete-variant` executors, pure argv builders re-exported |
| `ui/workbench/save-gio.ts` | 1-113 | verbs execute the plan in order; refusal propagates with the CLI's guard text |
| `ui/workbench/Workbench.ts` | 20-299 | corpus load from `inputs().iconsYaml` + the loaded `show`; corpus errors are a visible notice |
| `ui/workbench/Popover.ts` | 111-135 | renders the unserved-surface note and the style axis together |
| `ui/EditorWindow.tsx` | 452-460 | passes the loaded `show` to the workbench |
| `tests/workbench.mjs` | 1-401 | corpus-reader, resolution, plan-order and argv cases |
| `tests/workbench-fixtures.mjs` | 1-385 | the 8 fixtures on the real corpus |
| `tests/corpus-fixture.mjs` | 1-60 | snapshot loader (`readManifestRows` + fixture art table) |
| `tests/fixtures/corpus/` | - | `dotfiles-assets` v1.1.0 `icons.yaml` + the canvas groups' templates |
| `Makefile` | - | unchanged (`workbench`, `workbench-fixtures` already in `TEST_SUITES`) |

## Evidence

Baseline: `main` at `aff5aa6` (clean), `itr 0.4.0 contract 0.2.0`,
`node v26.13.0`, `dotfiles-assets` at `v1.1.0` (23 groups / 132 rows).

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create REQ-011 live-corpus-save` | exit 0; `worktree=.worktrees/REQ-011/`, `branch=ticket/REQ-011-live-corpus-save` |
| reader parses the real manifest | `node -e '<readManifestRows(snapshot)>'` | 23 groups / 132 rows; `network.styles=[default,bold,rounded]`, 9 states, `bluetooth.surface_styles={wallpaper:rune,dark-glass:badge}` |
| live checkout agrees | `ICME_CORPUS_MANIFEST=…/icons.yaml node tests/workbench.mjs` | `ok the live checkout parses identically` |
| every call site resolves | `node -e '<buildCorpus + Workbench.slotBytes>'` | `bar-bluetooth -> bluetooth-on`, `panel-bluetooth -> bluetooth-on-badge`, all 9 slots resolved bytes |
| 8 fixtures | `node tests/workbench-fixtures.mjs` | exit 0; 8/8 `PASS` |
| engine suite | `node tests/workbench.mjs` | exit 0; `workbench engine cases agree` |
| all gates | `make gates CONTRACTS_ROOT=… AGS_PLATFORM_DEV=…` | exit 0; 338 `ok`, conformance `pass 16 fail 0`, drift `all checks passed`, bundle `1466556 bytes`, typecheck `OK: 0 errors` |
| save verbs against the real CLI | `uv run itr manifest add-group/add-style/add-variant/delete-variant` on a copy of `icons.yaml` | exit 0 per verb; `itr validate … --template-dir …` `Validation passed.` |
| mapped-delete guard | `uv run itr manifest delete-variant … --group volume --variant medium` | exit 1; `Variant 'medium' … is the target of state(s) volume-medium`; file sha256 unchanged |
| style guard | `uv run itr manifest add-variant … --group network …` (no `--style`) | exit 1; `'style' value '': is required because group 'network' declares styles [...]` |
| dev-run smoke | `timeout 20 ags run -d .` | exit 0; only the pre-existing malformed appearance-refresh line |

## Deviations

1. **The structure read is a targeted row reader, not a YAML parser.**
   `itr mapping show` reports groups, art, merged `color_mappings` and the
   palette but not `surface` / `serves` / `styles` / `surface_styles` /
   `bar_mappings.states`, and itr is a different repo in this slice. The reader
   walks only the schema's two-space block structure, ignores every unknown
   key, and throws `ManifestReadError` on a construct it cannot read (tabs,
   flow-style rows, duplicate group/variant, missing `template`/`output`,
   unknown state target). Writes stay 100% Python (`itr manifest`).
2. **The corpus snapshot in `tests/fixtures/corpus/` is the authoring
   checkout's own file** (`dotfiles-assets` v1.1.0 `icons.yaml`, byte copy) plus
   the template files for the six canvas groups. The gate therefore stays
   hermetic without weakening the data; `ICME_CORPUS_MANIFEST` proves the live
   file still parses identically.
3. **`dotfiles-assets` moved to v1.1.0 during this build** (bluetooth
   rune/badge `styles` + `surface_styles`, 130 -> 132 rows). The workbench
   follows the schema's documented resolution (`surface_styles[surface]`, else
   `styles[0]`), which restores the mockup's per-surface fixture on real data:
   bar bluetooth = rune, panel bluetooth = badge.
4. **A style click is a preview, not a row.** The manifest has no
   "selected style" field (the consumer picks it in code), so `applyStyle` on a
   declared style stages a preview op with no write; a *newly created* style is
   one `add-style` verb. Both are visible in the drawer.
5. **Sheet order is the guard.** The executor runs the engine's plan in one
   pass and stops at the first refusal; earlier verbs in a multi-row save have
   already landed (each is a complete, valid edit), the refused one did not
   touch the file, and staging survives. A per-verb pre-flight guard is
   engine-level for the mapped-delete case and CLI-level otherwise.
6. **Re-loading art into a declared style rewrites that row's template only**
   (no duplicate `add-variant`); a new `(state, style)` cell adds the row.
7. **A target switch discards staging.** Save always writes the CURRENT
   `inputs()`, so carrying staged rows from one checkout to another would write
   the wrong file (a pre-existing gap). The workbench now names it: switching
   the installed/repo target discards staging with a toast.

## Closeout

Commits on `ticket/REQ-011-live-corpus-save`: implementation and docs commits;
annotated tag `v0.9.0`; fast-forward merged to `main` after `make gates`
exit 0. Consumer pin the parent session needs:
`dotfiles-v3/dotfiles/provisioning/apps.yaml` icme
`tag: v0.8.0` -> `v0.9.0` (repo `https://github.com/RandomGenericUsername/ags-icme.git`);
itr is already pinned `v0.4.0` in `dotfiles/provisioning/cli-tools.yaml`.
