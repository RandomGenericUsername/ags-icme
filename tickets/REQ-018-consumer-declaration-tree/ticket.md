---
id: REQ-018
title: "Build the icon tree from consumer declarations and drop the bar-trigger alias seam"
kind: requirement
status: done
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-018/
branch: ticket/REQ-018-consumer-declaration-tree
---

# Build the icon tree from consumer declarations and drop the bar-trigger alias seam

## Requirement

The workbench tree must describe the whole icon surface, not only the bar's live
descriptor. The platform v1.8.1 consumer contract is the ownership source:

- Read every `<spine>/icon-consumers/*.yaml` on mount and when the corpus/layout
  refreshes; parse single declarations with `readIconConsumerDeclaration` and
  list documents with `readIconConsumerList`.
- Root the tree at consumers (deterministically sorted), then declaration
  categories in order, then the declared groups resolved against the corpus
  (surface, styles, variants). The bar's live descriptor refines its subtree:
  panel nesting uses the descriptor `trigger` ids directly (they now equal the
  emitted slot ids), and the live state/selected icon is shown.
- Keep descriptor groups the declaration does not model (media/tray/app-icons/
  power-mode/brightness) as honestly labeled declared-but-not-modeled rows.
- Add an `Unassigned` root for every corpus group no declaration (and no bar
  descriptor slot) references, with the count visible.
- Show a read-only "Wire a consumer" hint for an Unassigned group (and in the
  manager when the active group has no consumer): the declaration YAML snippet
  and the `iconByStateKey`/`iconByVariant` call-site pattern.
- Delete `BAR_TRIGGER_SLOT_ALIASES` and the alias fallback; an unresolved
  trigger stays an honest `unsupported` node.
- Browse stays read-only; staging is the only mutation. No app repo is written.

## Acceptance

- [x] `AGS_PLATFORM_VERSION` and the CI checkout ref pin `v1.8.1`.
- [x] `lib/workbench/consumers.ts` reads single/list declarations, names a
  malformed file and skips it, refuses a duplicate id with a notice, and
  tolerates an absent directory.
- [x] `buildInventory` returns a consumers root: sorted consumers, categories in
  declaration order, corpus-resolved group rows, the live bar subtree with
  identity trigger nesting, declared-but-not-modeled rows, and `Unassigned`.
- [x] A declaration naming a missing group renders an error node without hiding
  the consumer.
- [x] The wiring hint names the exact declaration entry and call-site pattern;
  the manager shows it for a group with no consumer and for Unassigned rows.
- [x] `BAR_TRIGGER_SLOT_ALIASES` is gone; fixtures prove the six bar triggers
  nest natively and an unmatched trigger is `unsupported`.
- [x] Fixtures cover bar generated shape, notifications, clipboard solid
  override, wlogout, absent dir, malformed file and missing group; the tree test
  has every consumer and unassigned corpus group exactly once.
- [x] `make test` (16 fixture cases + the `consumers` suite),
  `make conformance`, `make drift`, `make typecheck`, `make bundle` and
  `make ci` are green.
- [x] Tag `v0.16.0`; composition pin value is `icme: v0.16.0`.
