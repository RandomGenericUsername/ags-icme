---
id: REQ-029
title: "Persist style-level color mappings and apply colors across a style"
kind: requirement
status: done
lane: direct
tag: v0.63.0
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-029/
branch: ticket/REQ-029-style-level-colors
---

# Persist style-level color mappings and apply colors across a style

## Requirement

The corpus has only group and variant color mappings, so applying one color to
every drawing of a style rewrote N templates and N variant pins and could leave
the style silently disagreeing with itself (the wifi badge drift). Add a real
persistent style layer (`style_mappings`) as the fourth layer of the merge order
and expose it in the icon bench without showing internal token names.

- `icons.yaml` group `style_mappings: {<style>: {TOKEN: value}}` is parsed into
  the workbench corpus (`GroupDef.styleMappings`), shown with origin `style`,
  and merged `defaults < group < style_mappings[<variant style>] < variant`.
- The engine stages real `stylePin` / `stylePinUnset` ops and write
  instructions (`itr mapping set/unset --style`), preserving the REQ-026
  single-swap staging invariant (one token has one pending scope).
- Applying a color or opacity to a shape at style scope canonicalizes the
  target token across the style, normalizes differing drawings through the
  existing placeholder-rewrite machinery (no SVG write for drawings already on
  the token), removes redundant/dead variant pins, and writes one style rule
  (or drops it when it repeats the inherited value). A drawing that cannot be
  normalized fails loudly with no partial staging.
- Re-applying a different color to a style-mapped part edits only the style
  rule (zero SVG writes). Variant pins still win (per-state exceptions).
- Reserved surface ink `COLOR_FOREGROUND` / `COLOR_JOIN` is never style-pinnable.
- The bench offers an in-window **Apply to** scope choice (This drawing /
  All drawings in the `<style>` style (N)) for both Color and Opacity, a
  **Defined for the `<style>` style** section with human summaries and
  Change/Remove actions, and style-aware "After applying" preview text. No
  `{{TOKEN}}` names appear in the UI or toasts.
- Preview (`envFull`) equals itr render with the style layer.

## Acceptance

- [x] `readManifestRows` parses `style_mappings`; `artFromShow` handles origin
      `style`; `GroupDef.styleMappings` carries the layer.
- [x] `envFull`/`colorMappings` precedence is defaults < group < style < variant
      including staged style pins/unsets; preview equals itr render.
- [x] `stylePin`/`stylePinUnset` ops, write plan, `mappingSetArgv` /
      `mappingUnsetArgv` `--style`, and `save-gio` handling are wired.
- [x] Style apply canonicalizes the token, normalizes divergent drawings (wifi
      badge drift fixture), removes old/dead variant pins, and skips SVG writes
      for drawings already on the token.
- [x] Re-applying a different color at style scope writes one style pin and zero
      placeholder writes; a style pin equal to the inherited group/default value
      is dropped/unset (no dead pin).
- [x] Reserved ink is refused at style scope; an un-normalizable drawing fails
      loudly with nothing staged.
- [x] The bench has an in-window scope selector for Color and Opacity, the
      "Defined for the `<style>` style" section with Change/Remove, style-aware
      preview text, and no token names in UI strings/toasts.
- [x] Unit/fixture/save/conformance suites cover the above and pass
      `make gates`.
- [x] Annotated tag `v0.63.0` pushed to origin; CHANGELOG updated.

## What changed

| Path | Change |
| --- | --- |
| `lib/workbench/manifest-read.ts` | parses group `style_mappings` into `ManifestGroupRow.styleMappings` and refuses undeclared style keys |
| `lib/workbench/corpus.ts` | `GroupDef.styleMappings`, `CorpusArtRow.stylePins`, `artFromShow` origin `style` |
| `lib/workbench/engine.ts` | `stylePin`/`stylePinUnset` ops + writes, staged style maps, style-aware `envFor`/`envFull`/`colorMappings`/`tokenFields`/`previewTokens`, style apply canonicalization/normalization/dead-pin cleanup, `opacityTokenChoice`, `styleMappingsOf`, `removeStylePin`, single-swap `clearStagedPin` |
| `lib/workbench/manifest-verbs.ts`, `lib/itr.ts` | optional `--style` on `mapping set/unset` (mutually exclusive with `--variant`); origin `style` |
| `ui/workbench/save-gio.ts` | executes `stylePin`/`stylePinUnset` as `itr mapping set/unset --style` |
| `ui/workbench/Bench.tsx` | in-window Apply to selector (This drawing / All drawings in the `<style>` style (N)) for Color and Opacity, style-aware preview text, "Defined for the `<style>` style" human-summary section with Change/Remove, style-scope apply flows |
| `style.css` | scope + style-defined section styles |
| `tests/workbench.mjs`, `tests/workbench-fixtures.mjs`, `tests/workbench-save.mjs`, `tests/corpus-fixture.mjs`, `tests/app-contract.test.mjs` | style mappings parsing, 3-layer precedence/preview, wifi badge drift normalization, re-apply zero SVG writes, dead-pin drop/unset, opacity exceptions, reserved-ink refusal, fail-loud no-partial, removeStylePin, argv/save/preflight and UI guards |
| `README.md`, `CHANGELOG.md`, `tickets/REQ-026-state-scope-pins/ticket.md` | style-layer docs, v0.63.0 changelog, REQ-026 pivot record |

## Evidence

Baseline: `main` at `61c858d` (clean, `v0.62.0`), worktree
`.worktrees/REQ-029/`, branch `ticket/REQ-029-style-level-colors`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh check-clean && bash scripts/worktree-guard.sh create REQ-029 style-level-colors` | exit 0; `worktree=.worktrees/REQ-029/`, `branch=ticket/REQ-029-style-level-colors` |
| planning commit | `git show --stat 50d3dbe` | 4 files: REQ-029 ticket, REQ-026 pivot, INDEX, CHANGELOG |
| implementation commit | `git show --stat 4d8c58e` | 15 files, +2131/-98 |
| engine tests | `node tests/workbench.mjs` | exit 0; `style scope is one style write`; `style apply normalizes the divergent drawings`; `only the drifted drawings get a template write`; `the old drifted variant pins are removed`; `the dead style pin is not written`; `re-applying a color rewrites zero templates`; `reverting to the inherited value drops the dead style pin`; `an un-normalizable drawing fails loudly`; `a failed style apply stages nothing`; `workbench engine cases agree` |
| fixtures | `node tests/workbench-fixtures.mjs` | exit 0; `fixture state-scope : PASS (full -> high -> medium keeps network/default/wallpaper; style scope is one style pin; group pin survives reload; state map fixed)`; `27 / 27 PASS` |
| save suite | `node tests/workbench-save.mjs` | exit 0; `workbench-save: PASS` (style pin preflight: valid / reserved-ink / undeclared style / bad opacity) |
| local gates | `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` | exit 0; all test suites pass; fixtures `27 / 27 PASS`; conformance `tests 23 / pass 23 / fail 0`; drift `all checks passed`; bundle `OK: build/ags-icme.js (3271660 bytes)`; typecheck `OK: 0 errors in the ags-icme tree`; `live-corpus: PASS` |
| release | `git rev-parse v0.63.0` / `git rev-parse v0.63.0^{commit}` | tag object `6e80377e83861bed74a55ad8cbd18eda6110f19f`; commit `4d8c58e1c03eb74e1b66e5f612ac816294b9c50e` |
| pushed | `git push origin main` + `git push origin v0.63.0` + `git ls-remote origin refs/heads/main refs/tags/v0.63.0` | main `c61d861..4d8c58e`; tag `[new tag] v0.63.0`; remote main `4d8c58e1c03eb74e1b66e5f612ac816294b9c50e`, remote tag `6e80377e83861bed74a55ad8cbd18eda6110f19f` |

## Deferred

- The composition pin `icme: v0.63.0` (plus itr v0.7.5 / runtime v2.0.3)
  belongs to `dotfiles-v3` slice 5; this ticket's scope is `ags-icme` only.
- No live corpus data was edited (owner decision); the wifi badge drift is
  corrected post-shipping via the new style scope.
