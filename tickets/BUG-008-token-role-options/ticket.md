---
id: BUG-008
title: "Token role dropdown hides corpus roles outside the hardcoded PIN_ROLES subset"
kind: bug
status: in-progress
lane: direct
severity: medium
tag: v0.18.11
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-008/
branch: ticket/BUG-008-token-role-options
repro: "Open the drawing manager on the shipped Wi-Fi badge row (COLOR_BACKGROUND pinned to surface_container_high), change the role once, then reopen the dropdown: surface_container_high is absent and cannot be selected again."
observed: "The role dropdown is built from the hardcoded PIN_ROLES list in lib/workbench/art.ts (\"\", primary, error, on_surface, primary_container, on_primary_container, outline) plus the current pin; once the pin changes, surface_container_high (and tertiary, on_backdrop, on_primary, surface_container, ...) disappears."
expected: "The role options are derived from the live skin palette (the Theme provider role map), sorted, with the computed \"\" entry first; the current pin is always present (marked unavailable when the skin lacks it); a declared corpus-vocabulary role is kept and marked unavailable rather than dropped."
---

# Token role dropdown hides corpus roles outside the hardcoded PIN_ROLES subset

## Repro

Open the drawing manager on a row whose `COLOR_BACKGROUND` (or any
`COLOR_*`) pin is `surface_container_high` — the shipped Wi-Fi badge is the
reported case. Change the role, then reopen the dropdown.

## Observed

- The dropdown source is `PIN_ROLES` in `lib/workbench/art.ts`: `""`,
  `primary`, `error`, `on_surface`, `primary_container`,
  `on_primary_container`, `outline`, plus the current pin.
- `surface_container_high` disappears as soon as the pin changes, so the
  original role can never be reselected. The same happens for `tertiary`,
  `on_backdrop`, `on_primary`, `surface_container`, and every other corpus
  role outside the list.

## Expected

- The skin palette the workbench already receives (`props.palette()` /
  `engine.palette`) is the role source: every palette role, sorted.
- The `""` computed entry is first.
- The current pin is always listed, even when the palette lacks it, and is
  visibly unavailable (selecting it would resolve to `icme-unresolved`).
- When `vocabulary.json` `roles` is available beside the manifest, a role it
  declares but the skin lacks is kept and marked declared-but-not-in-skin.
- No hardcoded role subset remains; no literal color is offered as a role.
- `FALLBACK_PALETTE` gains the roles only used with a real skin as a headless
  fallback, not as the source.

## Fix notes

Move the role list to a pure `tokenRoleOptions(palette, currentPin,
vocabularyRoles)` helper in `lib/workbench/art.ts`, expose it through
`Workbench.roleOptions()` / `setRoleVocabulary()`, and render structured
`TokenField.roleOptions` (role, label, color, available, declared) in the
manager. Read `vocabulary.json` beside the manifest through
`vocabularyPathFor()` and `parseVocabularyRoles()`. Regression tests cover the
four reported roles, an off-palette current pin, computed-first ordering,
declared vocabulary marking and the absence of the curated list.

## Acceptance

- [ ] Options include `surface_container_high`, `tertiary`, `on_backdrop` and
      `on_primary` when the palette carries them.
- [ ] The current pin outside the palette is still listed and marked
      unavailable.
- [ ] Computed is first; the option list is sorted and complete for the skin.
- [ ] Declared-but-not-in-skin vocabulary roles are kept and marked.
- [ ] No hardcoded `PIN_ROLES` subset remains; no literal color entry.
- [ ] `make test`, `make conformance`, `make drift`, `make typecheck`,
      `make bundle` and `make ci` pass.
- [ ] Annotated tag `v0.18.11`; composition pin `icme: v0.18.11`.

## What changed

| Path | Change |
| --- | --- |
| `lib/workbench/art.ts` | `TokenRoleOption` + `tokenRoleOptions()`; removed `PIN_ROLES`; fallback roles extended |
| `lib/workbench/engine.ts` | palette-derived `roleOptions()`, `setRoleVocabulary()`, `TokenField.roleOptions` |
| `lib/workbench/vocabulary.ts` | pure `parseVocabularyRoles()` |
| `lib/inputs.ts` | `vocabularyPathFor()` beside the manifest |
| `ui/workbench/Manager.ts` | role dropdown renders names/colors; unavailable roles marked; add-placeholder uses the same source |
| `ui/workbench/Workbench.ts` | load `vocabulary.json` on corpus load |
| `style.css` | unavailable-role emphasis |
| `tests/token-roles.mjs` | palette-derived options, off-palette pin, vocabulary, no curated subset |
| `tests/app-contract.test.mjs` | guards for the palette source and vocabulary wiring |
| `Makefile` | run the new suite |

## Evidence

Baseline: `main` at `33ea412` (clean, `v0.18.10`), worktree
`.worktrees/BUG-008/`, branch `ticket/BUG-008-token-role-options`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create BUG-008 token-role-options` | exit 0; `worktree=.worktrees/BUG-008/`, `branch=ticket/BUG-008-token-role-options` |

## Deferred

- The composition pin `icme: v0.18.11` belongs to `dotfiles-v3`
  (`dotfiles/provisioning/apps.yaml`); this ticket's scope is the `ags-icme`
  repo only, so the parent composition session applies the pin.
