---
id: REQ-013
title: "Fix the empty workbench corpus, panel/chevron chrome, open latency and add placeholder insertion"
kind: requirement
status: proposed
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

- [ ] The v1.2.0 corpus parses to all 23 groups (`network` included) and the
  canvas resolves the 9 slots from it; a missing/partial art table never drops
  a group. A byte-copy v1.2.0 fixture plus a fixture/unit assertion pins it.
- [ ] The connectivity panel starts closed (`panelVisible() === false`) and the
  network bar icon toggles it; the 9-slot layout table is unchanged.
- [ ] Every panel row chevron is the same SVG at the same px (`CHROME.rowChevron`),
  fixed-size (never shrunk by a long row label), and re-sized with zoom.
- [ ] The open path paints from a warm cache without waiting on
  `itr mapping show`; repeated refreshes reuse the in-flight/cached show; the
  app answers `ags request toggle`/`show` by presenting/focusing the one window
  (idempotent, never toggles it off).
- [ ] An "add placeholder" action inserts a `COLOR_*` token at one shape or the
  whole art, stages the template rewrite + the role pin (template -> pin order)
  and renders the new token immediately; `OPACITY_*` insertion returns the
  documented blocking reason (itr has no opacity-attribute verb).
- [ ] `make test`, `make conformance`, `make drift`, `make bundle`,
  `make typecheck` and `make gates` are green on the ticket branch.
- [ ] Immutable annotated tag after the tickets, `main` untouched until the
  documented merge.

## Plan

1. Reproduce the empty corpus against the live v1.2.0 file and the deployed
   v0.10.0 bundle; capture the failing mount order.
2. Fix the corpus load (structure first, art optional, no paint-time throw),
   snapshot the v1.2.0 corpus and extend the fixtures.
3. Panel-on-demand state in the engine + canvas; one chevron glyph/size.
4. Show cache (memory + XDG disk) and request-handler present/focus.
5. Placeholder-add in the engine, save plan, GJS executor and popover.
6. Gates, changelog/README, tag.
