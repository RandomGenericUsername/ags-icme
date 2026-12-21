---
id: REQ-026
title: "Select a state in the drawing manager and pin a placeholder at drawing, style or group scope"
kind: requirement
status: done
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-026/
branch: ticket/REQ-026-state-scope-pins
---

# Select a state in the drawing manager and pin a placeholder at drawing, style or group scope

## Requirement

The drawing manager opens on one state and its state tiles are inert, so the
owner can only edit the state the manager happened to open with. A placeholder
edit is also always variant-scoped, so there is no way to apply one change to
every state. The corpus and `itr` support both levels:
`itr mapping set` without `--variant` is a group-scope pin (every style and
state); with `--variant` it is one drawing.

1. **State selection is navigation.** Clicking a state tile in the drawing
   manager's tile grid opens that state's drawing with
   `engine.openDrawing(group, state, style, surface)`: the same group, style
   and surface, and the same spot context (Back to spot stays). The header
   names the selected state. The state map stays read-only: no state-to-variant
   remap and no staged op.
2. **Every placeholder edit has a scope.** The token editor offers, per token:
   - **This drawing** - the existing variant pin
     (`itr mapping set --variant`);
   - **All states in this style** - bulk variant pins for every state row in
     the selected style (one op per state; the save plan writes N variant
     ops);
   - **Whole group** - a group-scope pin, the new op
     `{kind:"groupPin", group, token, value}`; `save-gio` runs
     `itr mapping set <icons.yaml> --icon <group> --placeholder <token>
     --token <value>` with no `--variant`.
   Switching scope for a token keeps its typed value. The group-scope preview
   is what Save would render, and a staged group pin reports the origin
   **group pin (staged)**.
3. **Existing rules stay.** The variant-pin path, the read-only surface-owned
   `COLOR_FOREGROUND`/`COLOR_JOIN` rule and the no-per-style-pin rule are
   unchanged. "All states in this style" is a bulk of variant pins, not a new
   pin level.
4. **Tests and fixtures.** State navigation (full -> high -> medium) keeps the
   spot/style/surface and leaves the state map unmoved. The three scopes stage
   the right ops and argv (one variant, N variants, one group-scope). Preview
   and staged counts are asserted. A group-scope pin survives a reload
   fixture.
5. **Release.** Run `make test`, `make conformance`, `make drift`,
   `make typecheck`, `make bundle` and `make ci`; tag `v0.18.6`; update the
   composition pin to `icme: v0.18.6`.

## Acceptance

- [x] Clicking a state tile in the drawing manager opens that drawing with the
  same group/style/surface and keeps the spot context; the header names the
  selected state.
- [x] State navigation stages nothing and never changes the fixed state map.
- [x] The placeholder editor offers This drawing / All states in this style /
  Whole group per token; changing scope keeps the value.
- [x] This drawing stages the existing variant pin; All states in this style
  stages one variant pin per state row in the selected style; Whole group
  stages one group-scope pin.
- [x] The whole-group write is `itr mapping set` without `--variant`, the
  staged preview matches Save, and the origin reads **group pin (staged)**.
- [x] Unit/fixture coverage for navigation, all three scopes, preview/counts,
  the unmoved state map and the reloaded group pin.
- [x] `make test`, `make conformance`, `make drift`, `make typecheck`,
  `make bundle` and `make ci` pass.
- [x] Annotated tag `v0.18.6`; composition pin `icme: v0.18.6`.

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `lib/workbench/engine.ts` | 76-152, 361-367, 513-519, 763-768, 1142-1195, 1381-1637, 1858-1859, 2185-2189 | `PinScope`/`TokenEdit`, the `groupPin` op and write, staged group pins in the preview env, per-token scope + origin, `stageScopedTokens`, the op sync for drawing/style/group, and commit/discard |
| `lib/workbench/manifest-verbs.ts` | 113-145 | pure `mappingSetArgv` (variant or group scope) |
| `lib/itr.ts` | 13-24, 160-175, 247-252 | `mappingSet` uses the pure argv builder; re-export |
| `ui/workbench/save-gio.ts` | 12-15, 128-133, 199-217 | `groupPin` step label + `mappingSet` without `--variant` |
| `ui/workbench/Manager.ts` | 11-22, 301-360, 453-537, 563-610 | state-tile navigation; per-token This drawing / All states in this style / Whole group selector; scoped preview + save |
| `style.css` | 744 | `.wb-scope` selector style |
| `tests/workbench.mjs` | 849-1010 | full -> high -> medium navigation, unmoved state map, three scopes' ops/argv/preview/counts, reloaded group pin |
| `tests/workbench-fixtures.mjs` | 745-832 | new `state-scope` fixture (25/25) |
| `tests/app-contract.test.mjs` | 338-340, 466-480 | navigation, scope, argv and group-pin wiring guards |
| `README.md`, `CHANGELOG.md` | - | manager walkthrough and v0.18.6 entry |

## Evidence

Baseline: `main` at `45b3b39` (clean, `v0.18.5`), worktree
`.worktrees/REQ-026/`, branch `ticket/REQ-026-state-scope-pins`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create REQ-026 state-scope-pins` | exit 0; `worktree=.worktrees/REQ-026/`, `branch=ticket/REQ-026-state-scope-pins` |
| baseline | `git log --oneline -1` | `45b3b39` |
| planning commit | `git show --stat 4433bbc` | ticket + INDEX only, 2 files |
| implementation commit | `git show --stat 73f771d` | 11 files, +606/-68 |
| state navigation | `node tests/workbench.mjs` | `ok full opens the drawing at the spot's group/style/surface`; `ok high opens the same group/style/surface on another state`; `ok navigation leaves the state map unmoved`; `ok navigation stages nothing`; `ok medium keeps the same spot/style/surface`; `workbench engine cases agree` |
| drawing scope | `node tests/workbench.mjs` | `ok a drawing-scope edit stages one variant pin`; `ok drawing scope is one variant write`; `ok the drawing argv carries --variant` |
| style scope | `node tests/workbench.mjs` | `ok style scope stages one variant pin per state row`; `ok style scope has N variant writes`; `ok the value survives the scope switch`; `ok style scope tiles are all staged` |
| group scope | `node tests/workbench.mjs` | `ok whole group is one group write`; `ok the group argv has no --variant`; `ok group origin + scope` (`group pin (staged)`); `ok the group-scope preview is the save bytes` |
| reload | `node tests/workbench.mjs` | `ok the saved group pin joins the corpus`; `ok a reload keeps the group pin`; `ok a reload keeps the group pin in the rendered bytes` |
| fixture | `node tests/workbench-fixtures.mjs` | `fixture state-scope: PASS (full -> high -> medium keeps network/default/wallpaper; 9 style pins; group pin survives reload; state map fixed)`; `25 / 25 PASS` |
| gates | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make gates` | exit 0; tests pass; `25 / 25 PASS`; conformance `tests 21 / pass 21 / fail 0`; drift `all checks passed`; `bundle OK: build/ags-icme.js (2545496 bytes)`; `typecheck OK: 0 errors in the ags-icme tree` |
| stock CI | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make ci` | exit 0; tests pass; conformance `21` pass; drift `all checks passed` |
| release | `git rev-parse v0.18.6` / `git rev-parse v0.18.6^{commit}` | tag object `68d18eff8a5f8a7ef9f37a71d8c9c7b17ab1b480`; commit `73f771d58bd66ed8a52dedf3f0ecf5b3476cc08d` |
| pushed | `git push origin main` + `git push origin v0.18.6` + `git ls-remote origin refs/heads/main refs/tags/v0.18.6` | main `45b3b39..5eec589`; tag `[new tag] v0.18.6`; remote main `5eec589863733a795f9aef3a6d03a44cf491c110`, remote tag `68d18eff8a5f8a7ef9f37a71d8c9c7b17ab1b480` |

`make gates` needs `CONTRACTS_ROOT` and `AGS_PLATFORM_DEV` inside a worktree
(the Makefile defaults resolve under `.worktrees/`); this is the documented
local override, not a code change.

## Pivot — 2026-12-21 (owner-directed)

The owner overturned the "no per-style pin level" decision recorded below and
in `CHANGELOG.md` (v0.18.6). A real persisted `style_mappings[<style>]` layer
now sits between group and variant mappings (schema_major 3, dotfiles-assets
v2.1.0; itr v0.7.5 `mapping set/unset --style`; dotfiles-runtime v2.0.3). The
REQ-026 single-swap staging invariant (one token has one pending scope) stays:
"All states in this style" becomes one persisted style pin, not a bulk of
variant pins. See `tickets/REQ-029-style-level-colors/ticket.md`.

## Deferred

- The composition pin `icme: v0.18.6` belongs to `dotfiles-v3`
  (`dotfiles/provisioning/apps.yaml`); this ticket's scope is the `ags-icme`
  repo only, so the parent composition session applies the pin. The release
  tag itself is immutable here.
- A per-style pin level is intentionally not added: the corpus has only
  group/variant mappings, so "All states in this style" stays a bulk of
  variant pins.
