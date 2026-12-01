---
id: REQ-017
title: "Make the existing workbench save path safe and correct"
kind: requirement
status: done
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-017/
branch: ticket/REQ-017-save-safety-correctness
---

# Make the existing workbench save path safe and correct

## Requirement

The existing workbench (inventory + group-scoped manager) must never lose art
or corrupt the corpus on a refused or interrupted save, and must degrade
instead of dying on a malformed descriptor or SVG.

Scope: safety + correctness of the workbench that exists at v0.14.0. The
consumer-declaration tree and the add-icon "assign to consumer" flow are a later
slice; this ticket must not block them.

The required behaviour is testable:

1. The whole write plan is preflighted before the first write: name grammar,
   duplicate variants/cells, template containment, shared-template ownership.
2. Template writes happen only after the manifest verbs that can refuse
   (`add-variant`, `delete-variant`), or through an atomic temp+rename; a
   `<file>.bak` keeps the previous bytes.
3. `icons.yaml` and every corpus template mtime is captured at load; a save
   refuses when any changed on disk and offers Reload.
4. A template shared by more than one row is copy-on-written to
   `<group>/<variant>/<style>/icon.svg` where a repoint is expressible; a
   doubly-shared path is a named refusal.
5. User-derived path segments (`group`/`variant`/`state`/`style`) obey
   `^[a-z0-9][a-z0-9-]*$`; `/`, `..`, empty and absolute paths are refused, and
   template paths stay under the template root.
6. A missing writer is an explicit failure (never success, never staged clear).
7. A mid-plan refusal keeps staging and reports the steps already applied.
8. A repo-checkout save writes the repo first, then mirrors the changed
   `icons.yaml`/templates to the installed spine (best effort, reported); a
   spine-only target warns that bootstrap rsyncs `delete: true`.
9. Malformed `bar-layout.json` panels/sections/elements become an
   `unsupported` inventory node with a notice, never a throw.
10. `bar-layout.json` is monitored (debounced) with a manual refresh action.
11. The manifest reader is key-order independent for `bar_mappings`, rejects
    duplicate state keys, duplicate `(state, style)` cells and value-line inline
    comments, ignores known non-group top-level keys and names unknown ones.
12. SVG edits are quote-aware, ignore `defs`/`clipPath`/`mask`/`symbol` shapes,
    refuse inherited ancestor `<g>` paint, tokenize only paint attributes (never
    `url(#...)`), and refuse an edit that no longer parses.
13. The dead legacy UI modules/state/CSS are deleted; manager vocabulary is
    renamed from Popover* to Manager*. `lib/model.ts`/`lib/templates.ts`/
    `lib/diff.ts` stay because the pure suites still import them.

## Acceptance

- [x] `lib/workbench/save-plan.ts` owns the grammar, containment, COW and mtime
  helpers; `Workbench.preflight` validates the whole plan.
- [x] `Workbench.save` refuses a missing writer, a stale target and a preflight
  issue; a writer refusal reports `applied` and keeps staging.
- [x] `ui/workbench/save-gio.ts` writes atomically with `.bak`, validates the
  edited SVG, mirrors repo -> spine and reports mirror failures as warnings.
- [x] `ui/workbench/Workbench.ts` captures mtimes at load, offers Reload and
  Refresh layout, and watches `bar-layout.json` with a debounce.
- [x] `lib/workbench/descriptor.ts` + `inventory.ts` sanitize malformed panels.
- [x] `lib/workbench/manifest-read.ts` fixes the key-order trap and duplicates.
- [x] `lib/svg.ts` + `lib/workbench/serialize.ts` are quote-aware and
  paint-server safe.
- [x] `tests/workbench-save.mjs` covers every pure core; `make test` (14/14
  fixtures + suites), `make conformance`, `make drift`, `make typecheck` and
  `make bundle` are green.
- [x] Tag `v0.15.0` and record the composition pin value in the release notes.
