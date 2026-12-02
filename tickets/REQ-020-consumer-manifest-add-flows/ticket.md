---
id: REQ-020
title: "Add a spot and a manifest-only panel from the consumer manifest"
kind: requirement
status: done
lane: direct
links:
  openspec: dotfiles-v3/docs/118-icon-consumer-manifest.md
  bmad: none
worktree: .worktrees/REQ-020/
branch: ticket/REQ-020-consumer-manifest-add-flows
---

# Add a spot and a manifest-only panel from the consumer manifest

## Requirement

The last code slice of the consumer-manifest program. `ags-bar v0.9.0` renders
a generic manifest panel host, `itr v0.6.0` authors opacity placeholders, and
`ags-platform v1.9.0` supplies the manifest/registry readers.

1. **Add a spot** from a consumer/panel, only where it is real: a
   manifest-only standard panel (derived `<panelId>Open`, no `component`
   elements). Flow: element kind -> static slot (surface-compatible group,
   literal `variant`, optional `style`/`size`) -> position -> prepared edit.
   A bespoke panel (any `component` element) and an app whose panels are
   app-rendered show: "This panel is drawn by the app; adding a spot is an app
   change." No flow that silently does nothing.
2. **Add panel**: create a manifest-only standard panel. id/label, a trigger
   from a free existing bar slot or a new static bar slot created in the same
   edit, standard elements with static slots, derived `<panelId>Open`. The bar
   v0.9.0 host renders/opens it.
3. **Opacity add-placeholder**: remove the OPACITY refusal; the form offers
   `COLOR_*` and `OPACITY_*`; an OPACITY token writes
   `itr template set-placeholder --attr fill-opacity|stroke-opacity|opacity
   --name OPACITY_*` through the existing staging/save pipeline. The COLOR
   path is unchanged.
4. **Prepared manifest edit**: write the app checkout's `icon-consumer.yaml`
   (uncommitted); where the app ships `icon-consumer.json` /
   `consumer-registry.json`, regenerate the JSON from the YAML with the same
   platform reader and merge the host open flag. Never commit/tag; without a
   checkout show copyable YAML/JSON.
5. Update the help/plain copy and the README boundary; the guard test stays
   green.
6. Tests: new slot edit, new panel + new trigger slot, JSON regeneration,
   opacity add via itr argv (fake writer), bespoke-panel refusal, plus the
   existing 16 fixtures.

## Done-when

- `make test`, `make conformance`, `make drift`, `make typecheck`,
  `make bundle` and `make gates` green.
- `tests/workbench-fixtures.mjs` 21/21 (the 16 existing + 5 new).
- Annotated tag `v0.18.0`; composition pin `icme: v0.18.0`.

## Evidence

- Planning commit: `159d0c4` (`tickets(REQ-020): plan the consumer-manifest add
  flows`).
- Implementation commit: `cbd3eba` (`feat(REQ-020): add spots and
  manifest-only panels from the bench`).
- `CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts
  AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform make gates`
  exit 0: `21 / 21 PASS`; `all checks passed`; `0 errors in the ags-icme tree`;
  bundle 2362964 bytes.
- New fixtures: `new-panel` (new manifest-only panel + new static bar slot,
  derived `panel-quickOpen`, merged registry, regenerated JSON); `add-spot`
  (row inserted at position 1, no slot/panel added); `regenerate-json`
  (deterministic YAML -> JSON, literal `Off` preserved); `opacity-placeholder`
  (`OPACITY_DIM` -> `stroke-opacity` via the itr v0.6.0 argv, preview + plan +
  fake-writer agree); `bespoke-refusal` (bespoke and app-drawn panels show the
  honest line).
- Prepared-edit shape: `icon-consumer.yaml` (uncommitted) + `icon-consumer.json`
  regenerated with `readConsumerManifest` + `consumer-registry.json` merged
  with the host open flag when present; no commit/tag.
- Opacity argv: `template set-placeholder <path> --shape 1 --name OPACITY_DIM
  --attr stroke-opacity` (pinned by the fixture).
- Upstream tuple: `ags-bar v0.9.0` (manifest panel host), `itr v0.6.0`
  (opacity authoring), `ags-platform v1.9.0` (manifest/registry readers).
- Release: annotated tag `v0.18.0` (tag object `b75b88a`, commit `cbd3eba`);
  composition pin `icme: v0.18.0`.

## Deferred

- The generic host capability is inferred (bar v0.9.0 + any consumer that
  already declares a manifest-only panel); a future platform manifest field
  could make it explicit.
- `consumer-registry.json` cannot be regenerated from YAML alone (it carries
  code maps); the bench merges only the host-owned open flag and writes it
  when the app ships the file.
- Panel headers/footers remain app chrome; the prepared panel carries body
  elements only.
