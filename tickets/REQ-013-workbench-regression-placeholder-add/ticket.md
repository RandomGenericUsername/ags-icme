---
id: REQ-013
title: "Fix the empty workbench corpus, panel/chevron chrome, open latency and add placeholder insertion"
kind: requirement
status: done
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-013/
branch: ticket/REQ-013-workbench-regression-placeholder-add
---

# Fix the empty workbench corpus, panel/chevron chrome, open latency and add placeholder insertion

## Requirement

Five owner-reported regressions against the deployed v0.10.0 workbench:

1. The canvas paints no icons and the slot popover says
   `the corpus has no group "network"`, although the live authoring checkout
   `~/.local/share/dotfiles/icon-mappings/icons.yaml` carries `network:`.
   Reproduce with that live file (`ICME_ICONS_YAML`/`ICME_CORPUS_MANIFEST`) and
   fix the reader/corpus load path; snapshot the v1.2.0 corpus as a fixture
   (byte copy) so the shape cannot regress.
2. The connectivity panel is always rendered. It must start CLOSED and open
   from its bar icon (the settings panel spans from the bar). The slot layout
   and call-site table stay.
3. The panel row chevrons differ in size. One glyph and one px size for every
   row.
4. Opening is slow and the keybinding needs several presses. Profile the open
   path (corpus load, `itr mapping show`, template reads), cache/warm
   asynchronously, avoid repeated subprocess calls and make the launcher path
   idempotent (one press opens/focuses).
5. The workbench can pin existing tokens but cannot ADD a placeholder to
   existing art. Add an "add placeholder" action in the placeholder editor that
   inserts a `{{COLOR_*}}`/`{{OPACITY_*}}` token at a chosen shape (or the whole
   art) and then lets it be pinned to a role, staged through the existing
   template/manifest write path (D5: Python owns YAML; the template file is the
   art). A missing itr verb is a blocking finding, not an edit to another repo.

Keep: tiles inspect-only, fixed state map, name-only styles,
browse-never-mutates, save-only-write, byte-identity, ASCII/SVG chrome. The
8-fixture suite stays green; extend it for the corpus-reader regression and the
placeholder-add.

## Acceptance

- [x] The v1.2.0 corpus parses to all 23 groups (`network` included) and the
  canvas resolves the 9 slots from it; a missing/partial art table never drops
  a group. A byte-copy v1.2.0 fixture plus a fixture/unit assertion pins it.
- [x] The connectivity panel starts closed (`panelVisible() === false`) and the
  network bar icon toggles it; the 9-slot layout table is unchanged.
- [x] Every panel row chevron is the same SVG at the same px (`CHROME.rowChevron`),
  fixed-size (never shrunk by a long row label), and re-sized with zoom.
- [x] The open path paints from a warm cache without waiting on
  `itr mapping show`; repeated refreshes reuse the in-flight/cached show; the
  app answers `ags request toggle`/`show` by presenting/focusing the one window
  (idempotent, never toggles it off).
- [x] An "add placeholder" action inserts a `COLOR_*` token at one shape or the
  whole art, stages the template rewrite + the role pin (template -> pin order)
  and renders the new token immediately; `OPACITY_*` insertion returns the
  documented blocking reason (itr has no opacity-attribute verb).
- [x] `make test`, `make conformance`, `make drift`, `make bundle`,
  `make typecheck` and `make gates` are green on the ticket branch.
- [x] Immutable annotated tag after the tickets, `main` untouched until the
  documented merge.

## Root cause (bug 1)

The reader was NOT dropping the v1.2.0 groups. `readManifestRows` parsed the
live checkout to 23 groups with `network` present, and `buildCorpus` kept them.
The empty corpus was a **mount-order abort plus a null-show gate**:

1. `WorkbenchView` registered the palette effect before the show-corpus effect.
   At mount the palette effect called `canvas.repaint()` while the corpus was
   still empty, and `iconPicture("")` threw `Rsvg.Error: XML parse error: Input
   file is too short`. The throw aborted the remaining mount effects, so the
   show-corpus effect never subscribed (reproduced on the deployed bundle:
   `~/.local/state/ags/icon-color-mapping-editor.log` shows the Rsvg throw with
   no corpus load after it).
2. `loadCorpus()` returned early while `props.show()` was null, so the
   constructor call loaded nothing. When the `itr mapping show` subprocess
   answered ~0.84 s later there was no live subscription to load it.

The fix is threefold: load the manifest structure immediately and merge art
when it arrives (never gate structure on the CLI), render a blank texture for
an empty/unparseable SVG so a paint can never abort the mount queue, and
register the corpus effect before the palette effect. The v1.2.0 corpus is now
a byte-copy fixture (`tests/fixtures/corpus/icons-v1.2.0.yaml`) with a `corpus`
fixture and unit assertions.

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `lib/workbench/layout.ts` | 28, 106-111 | `CHROME.rowChevron = 10`; `PANEL_OPENER_SLOT = "bar-network"` |
| `lib/workbench/engine.ts` | 59-63, 111-120 | `placeholder` op + typed write instruction |
| `lib/workbench/engine.ts` | 141-168 | `PlaceholderTarget` / `AddPlaceholderArgs` / result |
| `lib/workbench/engine.ts` | 422-428, 470-484 | staged placeholder store; panel state + `panelVisible`/`setPanelOpen`/`togglePanel` |
| `lib/workbench/engine.ts` | 581-582, 830-838 | `artFor` prefers the inserted art; token popover exposes the add action |
| `lib/workbench/engine.ts` | 1083-1202 | `placeholderTargets` + `addPlaceholder` (COLOR insert/pin, OPACITY blocked) |
| `lib/workbench/engine.ts` | 1563-1573, 1660-1671, 1413 | plan order (placeholder before pin), commit, discard |
| `ui/workbench/save-gio.ts` | 33, 117-129 | `template set-placeholder` per shape before the pin |
| `ui/workbench/Popover.ts` | 10, 505-566 | add-placeholder form (shape/whole art, token, role) |
| `ui/workbench/Canvas.ts` | 15, 69-73, 86-92, 111, 123-126, 184-188 | panel closed by default, network opener, one fixed chevron + zoom resize |
| `ui/workbench/glyph.ts` | 9-44, 68-80 | blank texture for empty SVG; `fixedGlyphPicture` (no shrink) |
| `ui/workbench/Workbench.ts` | 174-203, 284-292 | structure-first corpus load; corpus effect before palette effect |
| `ui/EditorWindow.tsx` | 23-24, 132-141, 155-216 | in-memory + XDG show cache; warm load; in-flight dedupe |
| `lib/workbench/show-cache.ts` | 1-59 | mtime-keyed key + TTL memory cache |
| `ui/workbench/show-cache-gio.ts` | 1-66 | disk cache read/write/clear |
| `lib/requests.ts` | 1-38 | pure `toggle`/`show`/`hide` mapping (toggle presents) |
| `app.tsx` | 2, 8-12, 45-104 | composed request handler; present/focus; idle-flushed reply |
| `lib/svg.ts` | 80-96 | `withPaintPlaceholder` (the in-memory `set-placeholder` twin) |
| `tests/fixtures/corpus/icons-v1.2.0.yaml` | 1-956 | byte copy of the live v1.2.0 corpus |
| `tests/corpus-fixture.mjs` | 20-23, 57-73 | v1.2.0 fixture read + corpus |
| `tests/workbench.mjs` | 13-14, 78-125, 430-520 | live-file check against v1.2.0; corpus/panel/placeholder cases |
| `tests/workbench-fixtures.mjs` | 30, 118-125, 446-530 | `paint` panel/chevron pins; `corpus` and `placeholder` fixtures |
| `tests/show-cache.mjs`, `tests/requests.mjs` | all | cache-key/TTL and request-mapping suites |
| `Makefile` | 25 | two new suites in `TEST_SUITES` |
| `README.md`, `CHANGELOG.md` | — | behaviour, ten fixtures, v0.11.0 entry |

## Evidence

Baseline: `main` at `e192000` (clean, v0.10.0), itr `0.5.0 contract 0.2.0`,
`dotfiles-assets` live checkout, `ags` `3.1.2`, node `v26.13.0`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create REQ-013 workbench-regression-placeholder-add` | exit 0; `worktree=.worktrees/REQ-013/`, `branch=ticket/REQ-013-workbench-regression-placeholder-add` |
| the live file is the v1.2.0 fixture | `shasum -a 256 tests/fixtures/corpus/icons-v1.2.0.yaml ~/.local/share/dotfiles/icon-mappings/icons.yaml` | both `96147d99…d7f6de`; `grep -n '^network:'` -> `62:network:` |
| the reader keeps network | `ICME_CORPUS_MANIFEST=$HOME/.local/share/dotfiles/icon-mappings/icons.yaml node tests/workbench.mjs` | `ok the live v1.2.0 checkout parses identically`; `ok the live v1.2.0 checkout keeps the network group`; `workbench engine cases agree` |
| the old failure mode | deployed log `~/.local/state/ags/icon-color-mapping-editor.log` | `Rsvg.Error: XML parse error: Input file is too short` from `textureForSvg`/`iconPicture`/`paint`; no later corpus load |
| the app now paints | `ags run -d .worktrees/REQ-013` + `grim /tmp/icme-final.png` | bar icons visible (battery/wifi/volume/bluetooth/mic/power), no Rsvg errors in `/tmp/icme-final.log` |
| panel starts closed | same screenshot | the connectivity panel is absent; the forced-open dev copy shows the three rows at `/tmp/icme-panel.png` |
| one chevron glyph/size | `/tmp/icme-panel.png` + `tests/workbench-fixtures.mjs` paint | all three `>` glyphs identical; `CHROME.rowChevron === 10`; `fixedGlyphPicture(..., 10)` with `can_shrink: false` |
| one-press toggle | `ags request toggle -i icon-color-mapping-editor` x3 | exit 0, `ok`, 19/14/13 ms; `ags request show` -> `ok`; `tests/requests.mjs` green |
| cold open profile | dev build with timers | structure at 30 ms (`23 groups, network true`); art at 856 ms; `itr mapping show` 841 ms; read 9.11 ms + JSON 1.81 + art 1.52 + build 2.79 ms |
| warm open profile | same, with the cache file | `cacheHit true at 36 ms`, `artGroups 23`; the forced refresh lands at 884 ms in the background |
| placeholder write path | `itr template set-placeholder … --shape 1 --name COLOR_HIGHLIGHT` then `itr mapping set … --variant max --token primary` then `mapping show --icon volume` | `Set shape 1 paint = {{COLOR_HIGHLIGHT}}`; `show` reports `volume/max COLOR_HIGHLIGHT: primary origin variant`; template carries the token once |
| OPACITY is blocked | `itr template set-placeholder --help` | only `--shape` and `--name`; no `fill-opacity`/`stroke-opacity` attribute option, so `addPlaceholder` refuses with the named gap |
| all gates | `CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform make gates` | exit 0; `10 / 10 PASS`; conformance 16/16; drift `all checks passed`; `bundle OK: build/ags-icme.js (1570476 bytes)`; `typecheck OK: 0 errors in the ags-icme tree` |

## Deviations / blocking findings

- `OPACITY_*` insertion is blocked by the itr verb set, as required by the
  ticket: `template set-placeholder` only rewrites `fill`/`stroke`. Pinning an
  existing `OPACITY_*` token still works. The fix belongs in itr /
  `dotfiles-assets`, not this repo.
- The launcher script itself is owned by `dotfiles-provision`/`dotfiles-assets`;
  this repo only provides the app-side `request toggle`/`show` present path.
  The composition `apps.yaml` icme pin is reported, not edited.
- `make gates` needs `CONTRACTS_ROOT` and `AGS_PLATFORM_DEV` inside a worktree
  because the Makefile defaults resolve under `.worktrees/`; these are the
  documented local overrides.
