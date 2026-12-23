---
id: BUG-011
title: "Removing a style color rule leaves the drawing colorless instead of restoring its previous color"
kind: bug
status: done
lane: direct
severity: high
tag: v0.63.4
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-011/
branch: ticket/BUG-011-style-remove-undo
repro: "node tests/workbench.mjs (the style-remove-undo cases) and tests/workbench-fixtures.mjs fixture style-remove-undo; in the live editor apply a color at style scope (All drawings in the <style> style) then click Remove on that row in Defined for the <style> style."
observed: "Style apply normalizes every drawing's shape placeholder to the shared token and deletes the old variant pins; Remove only stages stylePinUnset for style_mappings[style][token], so with the rule gone the shared token has no mapping anywhere and the shape renders computed/colorless (preview hatched) instead of the color it had before the style apply."
expected: "Remove undoes the style apply for that style color rule: the affected shapes in every drawing of the style return to the exact color/token/literal/per-row variant pins they had before the rule was applied, the style rule is gone, unrelated staged edits made after the apply survive, repeated apply-change then Remove restores the original pre-rule state, opacity style rules undo the same way, and a saved rule with no undo record and no lower fallback is refused with a clear inline error instead of corrupting the drawing."
---

# Removing a style color rule leaves the drawing colorless

## Repro

- Engine: `node tests/workbench.mjs` (the `style remove` cases) and
  `node tests/workbench-fixtures.mjs` (fixture `style-remove-undo`).
- Live: open the Colors editor, choose **All drawings in the `<style>` style**,
  click a color, then click **Remove** on the new row under **Defined for the
  `<style>` style**.

## Observed

`addPlaceholderAtStyle` normalized every drawing of the style to one shared
token and deleted the previous per-drawing variant pins (`oldTokens` plus the
redundant `ctx.token` pins). `removeStylePin` only staged `stylePinUnset` for
`style_mappings[style][token]`. With the style rule removed, the shared token
had no mapping on the style, group or defaults, so the placeholder was
unresolved and the preview painted the hatched computed/colorless marker.

## Expected

- Remove is the inverse of the style apply for that rule: restore the affected
  shapes' prior paint/opacity attributes (placeholder token or literal), the
  deleted variant pins, and the prior style pin state; no dangling token or
  leftover placeholder rewrite in the save plan.
- Unrelated staged edits made after the apply (another shape or another style
  rule) survive Remove; repeated style apply changes on the same token keep the
  original pre-rule undo record so Remove returns to the pre-rule colors.
- Opacity style applies undo the same way (attribute restored, shadow tokens
  and pins restored, style rule removed).
- A rule with no in-session undo record (loaded from disk/session restarted/
  saved earlier) never corrupts the drawing: plain unset when the token has a
  lower fallback mapping, otherwise refuse with a clear inline message.
- UI shows the restored preview/shapes list and reports the removal in the
  status line; refusals stay in fixed-size inline/toast slots (BUG-010
  geometry) with no native popups.

## Fix notes

Root cause confirmed at `v0.63.3` (`46c05b0`): `addPlaceholderAtStyle`
(`lib/workbench/engine.ts`) rewrote every style drawing to the shared token
and deleted old/redundant variant pins, while `removeStylePin` only staged
`stylePinUnset`, so the normalized token had no mapping once the rule went.

### Undo record design (`BUG-011`)

- `Workbench.styleApplyUndos` stores a targeted record keyed
  `group|style|token`, created after all style-apply validation succeeds and
  before any normalize/pin mutation. It records:
  - `id` (tagging placeholder specs this apply authored) and `stylePinBefore`
    (effective prior style pin value, `null` = no rule);
  - `tokenStaging`: prior staged pin/unsets for the token across every variant,
    group, style and pin scope (because the apply's `clearStagedPin` clears the
    token's single-swap staging);
  - `removedPins`: every variant pin the apply deletes with its prior staged
    set/unset state (old tokens plus redundant shared-token pins);
  - `rows`: each affected row's prior per-shape attribute value/attr (the
    placeholder token or literal raw value) captured before rewrite.
- **Repeated apply-change choice:** repeated style applies on the same
  `group|style|token` reuse the first record. New affected rows/shapes are
  merged in, but the original pre-first-rule token staging and
  `stylePinBefore` are kept, so Remove restores the original pre-rule colors
  rather than an intermediate style color (owner-decided semantics). A rule
  that already existed on disk before the session keeps its prior disk value on
  Remove after an in-session change (the record's captured staging clears the
  new staged override and reveals the prior rule; documented choice).
- **Template undo:** the apply's placeholder specs are tagged with `undoId`
  and carry their drawer `op`. Remove drops only that record's specs and
  replays any later unrelated specs on the prior stored template snapshot or
  the row baseline (no whole-staging restore). Before the first removed spec
  stored snapshots stay byte-verbatim, so prior literal paints/opacity values
  and the exact save plan are restored without needing literal-write verbs;
  because this is an in-session (pre-save) undo, the disk template was never
  normalized.
- **Stage undo:** removed variant pins are restored to their exact prior staged
  set/unset state; the token's prior staging across all scopes/styles is
  cleared and restored; empty style/variant pin maps are cleaned; the row's
  placeholder op is rebuilt from the last remaining spec (or removed) and
  `syncPinOps` rebuilds pin ops. Records are cleared on `discard()` and on a
  successful save `commit()` (a saved rule therefore has no undo record, as
  intended).
- **No-record safety:** with no undo record, Remove checks every row of the
  style whose template uses the token: a resolving variant pin or a lower
  fallback (`inheritedTokenValue`: group pin or default/vocabulary) allows the
  plain `stylePinUnset`; if any drawing would become unresolvable it refuses
  with `STYLE_RULE_NO_FALLBACK` ("Cannot remove this style color because the
  drawing has no fallback color.") and stages nothing.
- **UI:** the Remove button calls `removeStylePinResult`; on success it clears
  Revert state, shows `Removed <summary> from the <style> style — the drawing is
  back to its previous color.` in the fixed-height status line and toast, and
  `renderAll()` refreshes preview/shapes/list; on refusal the reason appears
  inline in the fixed-height error slot plus toast. No native popups or
  layout-affecting changes were added.

## Acceptance

- [x] Style apply records a targeted undo record keyed `group|style|token`
      (prior style pin state, token staging, removed variant pins, per-row
      prior shape attributes); repeated apply-change keeps the original.
- [x] Remove with a record restores exact prior templates (placeholder or
      literal), variant pins and style state; plan/ops equal pre-apply; no
      dangling token or unresolved hatch.
- [x] Later unrelated staged edits (drawing rewrite + pin, another style rule)
      survive Remove; prior staging before the apply is restored verbatim.
- [x] Opacity style apply (token normalization, new attribute, old token pin)
      undoes the same way.
- [x] No-record case unseats safely when a lower fallback exists and refuses
      with a clear message when the token would become unresolved.
- [x] UI Remove wiring reports restored status in the fixed-height status line
      and errors inline/toast; preview/shapes list update on `renderAll()`.
- [x] Tests in `tests/workbench.mjs`, `tests/workbench-fixtures.mjs` (new
      `style-remove-undo`, 30 fixtures) and `tests/app-contract.test.mjs`.
- [x] `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` passes.
- [x] Release: commit, fast-forward main, annotated tag `v0.63.4` pushed with
      main to origin; evidence recorded in ticket/CHANGELOG/README.

## What changed

| Path | Change |
| --- | --- |
| `lib/workbench/engine.ts` | `StyleApplyUndo`/`StylePinRemoveResult`, `removeStylePinResult`, `styleApplyUndos` keyed group/style/token, capture/restore of token staging and removed variant pins, tagged placeholder specs with `op`, template undo via spec removal + later-spec replay on baseline, no-record fallback check (`styleRemoveWouldUnresolve`), `removeStylePin` boolean wrapper, clear records on discard/commit |
| `lib/workbench/copy.ts` | `STYLE_RULE_NO_FALLBACK` and `styleRuleRemovedStatus(style, summary, restored)` pure status/error copy |
| `ui/workbench/Bench.tsx` | Remove uses `removeStylePinResult`, reports restored status in the fixed-height editorial status line + toast, surfaces refusal inline (`addError`) + toast, clears Revert state, refreshes preview/shapes via `renderAll()`, clears status on selection/applies/discard/reload/target-change |
| `tests/workbench.mjs` | style-remove-undo engine cases: fresh restore (exact templates/render/plan/ops), later drawing rewrite survives, later style rule survives, prior staging before apply, repeated apply-change, prior disk rule change, literal paint restore, opacity old-token + literal + pin restore, new attribute restore, saved no-fallback refusal, fallback unset, copy |
| `tests/workbench-fixtures.mjs` | new `style-remove-undo` fixture (30 fixtures total) covering apply→remove restoration, later edit survival, repeated apply-change, saved no-fallback refusal |
| `tests/app-contract.test.mjs` | pins `removeStylePinResult`, undo record/template/pin/staging helpers, fallback refusal copy, Remove UI result/status/error wiring |
| `README.md`, `CHANGELOG.md` | v0.63.4 behaviour + release notes |

## Evidence

Baseline: `main` at `46c05b0` (clean, after `v0.63.3`), worktree
`.worktrees/BUG-011/`, branch `ticket/BUG-011-style-remove-undo`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh check-clean && bash scripts/worktree-guard.sh create BUG-011 style-remove-undo` | exit 0; `worktree=.worktrees/BUG-011/`; `branch=ticket/BUG-011-style-remove-undo` |
| planning commit | `git show --stat ed58101` | 2 files: `tickets/BUG-011-style-remove-undo/ticket.md` + `tickets/INDEX.md`, +59 |
| implementation commit | `git show --stat 80301ec` | 8 files changed, 1134 insertions(+), 30 deletions(-) |
| workbench suite | `node tests/workbench.mjs` | exit 0; `Removing a style rule undoes the style apply`; `Remove restores the exact pre-apply template bytes`; `Remove keeps a later unrelated staged rewrite`; `Remove keeps another style rule made later`; `Remove after a repeated apply-change restores the original pre-rule state`; `Remove restores the previous literal paint exactly`; `Remove undoes an opacity style apply exactly`; `removing a saved rule with no fallback refuses safely`; final `workbench new-icon/style/persistence cases agree` |
| fixtures | `node tests/workbench-fixtures.mjs` | exit 0; `fixture style-remove-undo: PASS`; `30 / 30 PASS` |
| conformance | `CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts node --test tests/app-contract.test.mjs` | exit 0; `tests 23`, `pass 23`, `fail 0` |
| local gates | `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` | exit 0; all unit suites pass; `30 / 30 PASS`; conformance `tests 23 / pass 23 / fail 0`; drift `all checks passed`; bundle `OK: build/ags-icme.js (3408216 bytes)`; typecheck `OK: 0 errors in the ags-icme tree`; `live-corpus: PASS` |
| release | `git rev-parse v0.63.4` / `git rev-parse v0.63.4^{commit}` | tag object `168c864893d8aabe27c5f0cf31906f3c988594c3`; commit `80301ec2fdaac4bc651149a091579ebea291aad7` |
| pushed | `git push origin main` + `git push origin v0.63.4` + `git ls-remote origin refs/heads/main refs/tags/v0.63.4` | main `46c05b0..80301ec`; tag `[new tag] v0.63.4`; remote main `80301ec2fdaac4bc651149a091579ebea291aad7`, remote tag `168c864893d8aabe27c5f0cf31906f3c988594c3` |

## Deferred

- The `dotfiles-v3` composition pin bump (`icme: v0.63.4`) belongs to the
  coordinator's next slice; no pins or live corpus data were edited here.
- Live GUI click-through (`make live-window`) was not run in this
  non-interactive environment; gates cover typecheck, bundle, units,
  fixtures, conformance, drift and live-corpus.
- Saved/loaded style rules have no in-memory history of pre-rule colors, so
  Remove either unsets safely to a lower fallback or refuses with an inline
  error; restoring pre-rule colors for saved rules would need persisted
  history (not in scope).
