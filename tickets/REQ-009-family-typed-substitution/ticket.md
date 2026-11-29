---
id: REQ-009
title: "Mirror the family-typed placeholder substitution (itr v0.3.2) in the preview"
kind: requirement
status: done
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-009/
branch: ticket/REQ-009-family-typed-substitution
---

# Mirror the family-typed placeholder substitution (itr v0.3.2) in the preview

## Requirement

`lib/substitute.ts` is the preview's second implementation of icon-template
placeholder substitution, pinned byte-identical to itr's
`PlaceholderSubstitutionService` by `tests/fixtures/substitution.json`
(`dotfiles-v3/openspec/changes/add-icon-workbench/design.md` §6,
`inputs/icon-architecture.md` §9). itr v0.3.2 (REQ-002 in that repo) made the
grammar family-typed; the preview must mirror it before the workbench flows
land.

- `COLOR_*` placeholders keep today's semantics: a mapping value is a declared
  role resolved through the palette, or a `#` literal passed through.
- `OPACITY_*` placeholders resolve to a numeric literal passed through
  verbatim after range validation (`0 <= value <= 1`, itr's strict literal
  grammar). A valid opacity never consults the palette.
- Invalid values behave exactly as itr v0.3.2: safe mode raises
  `InvalidOpacityValueError` with itr's contract message; unsafe mode leaves
  the token verbatim. The preview adds no crash: it renders its unresolved
  marker in the default display mode.
- Every other placeholder name keeps today's v1 behaviour.

Scope: the mirror (`lib/substitute.ts`), the shared fixture, the unit/contract
tests and the README. Out: the workbench UX (separate dispatch), any
`dotfiles-v3`/itr/schema pin change, and (deliberately) the itr repo tree.

## Acceptance

- [x] `lib/substitute.ts` classifies `^COLOR_[A-Z0-9_]+$`,
  `^OPACITY_[A-Z0-9_]+$` and everything else, and keeps `COLOR_*`/other
  resolution unchanged.
- [x] A valid `OPACITY_*` literal (itr grammar + `0..1`) is emitted verbatim and
  never resolved through the palette.
- [x] An invalid `OPACITY_*` value raises `InvalidOpacityValueError` with itr's
  exact message in safe mode, stays verbatim in unsafe mode, and renders the
  unresolved marker in the default preview mode.
- [x] `tests/fixtures/substitution.json` gains valid/invalid/unsafe and
  quoted/unquoted numeric cases while every pre-existing case stays
  byte-identical; the contract runner asserts preview, safe and unsafe modes.
- [x] `tests/substitution.mjs` covers the family grammar, value space, the
  three modes and the error identities, and is part of `make test`.
- [x] Parity proof: the same template+env through itr v0.3.2 and icme's
  `substitute` is byte-identical for COLOR-only (v1), valid OPACITY, invalid
  OPACITY safe, invalid OPACITY unsafe and mixed families.
- [x] `make gates` green; annotated tag cut; merged to `main` with the ticket
  closed.

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `lib/substitute.ts` | 40-122 | family grammar (`tokenFamily`), itr literal grammar + range (`isValidOpacityLiteral`), `preview`/`safe`/`unsafe` modes, itr-identical error classes/messages |
| `tests/fixtures/substitution.json` | 68-144 | 8 appended family cases; first 8 cases byte-identical (2406-byte prefix, comma only) |
| `tests/contract.mjs` | 1-70 | asserts preview + safe (+ unsafe when pinned) for every case |
| `tests/substitution.mjs` | 1-187 | new unit suite: grammar, value space, modes, error identities |
| `Makefile` | 24 | `substitution` registered in `TEST_SUITES` |
| `README.md` | 26, 133-166, 236-245 | token-family contract, modes, fixture parity, divergence note |
| `CHANGELOG.md` | 3-22 | v0.7.0 release notes |

`ui/Preview.tsx` and `ui/TemplatesTab.tsx` are unchanged: they call
`substitute(svg, mappings, palette)` and therefore keep the default `preview`
mode (today's display contract).

## Evidence

Baseline: `main` at `88a4892` (clean); `make test` exit 0 before any edit.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create REQ-009 family-typed-substitution` | exit 0; `worktree=.worktrees/REQ-009/`, `branch=ticket/REQ-009-family-typed-substitution` |
| family/value-space/mode unit suite | `node tests/substitution.mjs` | exit 0; 51 `ok` lines, `substitution cases agree` |
| fixture contract (all 3 modes) | `node tests/contract.mjs` | exit 0; `16 cases agree (preview + safe + unsafe)` |
| existing fixture cases untouched | python prefix compare of `git show HEAD:tests/fixtures/substitution.json` vs the new case list | `old case-list body is an exact byte prefix of the new body: True` (2406 bytes; appended `,\n    {…`) |
| new fixture stays consumable by itr v0.3.2's unmodified agreement logic | `PYTHONPATH=icon-templates-renderer/src .venv/bin/python fixture_python.py <new fixture>` | `16 fixture cases, 0 failure(s)`, exit 0 (safe + optional unsafe per case) |
| parity: COLOR-only (v1) | `bash parity.sh` | `PASS  COLOR-only (v1): itr render == icme preview` |
| parity: OPACITY valid (unquoted `0.50`) | same | `PASS  OPACITY valid (unquoted 0.50): itr render == icme preview` (both `fill-opacity="0.5"`) |
| parity: OPACITY invalid, safe | same | `PASS  OPACITY invalid safe: itr exit 1 == icme throw (identical message)` — both `Mapping for 'OPACITY_BAR_1' must be a numeric literal in [0, 1], got '1.5'` |
| parity: OPACITY invalid, unsafe | same | `PASS  OPACITY invalid unsafe: itr --unsafe == icme unsafe (verbatim token)` |
| parity: mixed families | same | `PASS  mixed families: itr render == icme preview` and `== icme unsafe` (`#e0e0e0` + `0.25` + `#1a1a2e`) |
| gates | `make gates CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform` | exit 0: test all suites agree (contract 16 cases, substitution suite), conformance `pass 16 fail 0`, drift `all checks passed`, bundle `OK: build/ags-icme.js (1203208 bytes)`, typecheck `OK: 0 errors in the ags-icme tree` |
| release tag | `git tag -a v0.7.0 -m "ags-icme v0.7.0 — family-typed substitution mirror (itr v0.3.2)"` on `0899143` | annotated tag created, never moved |

Reference side: itr at `v0.3.2` (`d5f09e7`, `git status --porcelain` empty);
`.venv/bin/itr --version` still reports the stale editable metadata `0.2.0`,
so the parity harness runs `itr.py` (a console-app wrapper) against the
`src/` tree and records `git describe --tags` as the version evidence.

Consumer pin the parent session needs:
`dotfiles-v3/dotfiles/provisioning/apps.yaml:110` — `tag: v0.6.1` →
`tag: v0.7.0` (repo `https://github.com/RandomGenericUsername/ags-icme.git`).

## Deviations

1. **itr's vendored fixture copy was not updated** (`Do not modify other
   repos`). `icon-templates-renderer/tests/fixtures/icme-substitution.json`
   still holds the 8-case v1 set, so the two copies are not byte-identical
   until the parent session syncs them. The new fixture was verified to pass
   itr's unmodified agreement logic (16/16 above), so the sync is a plain copy
   plus the existing `pytest tests/unit/domain/test_substitution_agreement.py`.
2. **Unquoted YAML numeric scalars are pinned as their post-normalization
   text** (`0.50` → `"0.5"`), not as JSON numbers. The Python agreement test
   passes the fixture table verbatim to the service, and the service's typed
   value space is `str` — itr's config loader performs `str(item)` first. A JSON
   number in the fixture would make the unmodified Python test raise
   `InvalidOpacityValueError` and break the pair mid-train. The unquoted
   scalar path is proven end-to-end by the parity harness instead
   (`OPACITY_BAR_1: 0.50` in `icons.yaml` → itr emits `0.5` → icme matches).
3. **Three modes, with `preview` as the default**, rather than a boolean
   `unsafe` argument. `safe` = itr's error, `unsafe` = itr's leave-token, and
   `preview` preserves the standing "the preview never crashes" invariant for
   the existing UI call sites (marker instead of a raise). The fixture pins all
   three; only `safe`/`unsafe` are claimed byte-identical to itr.
4. **`package.json` stays `0.1.0`.** This repo's releases are the CHANGELOG plus
   an annotated tag (v0.6.0/v0.6.1 did the same); no package version file is
   bumped.

## Closeout

Commits on `ticket/REQ-009-family-typed-substitution`: `78d7bcf` (planning
ticket + index), `9278d83` (mirror + fixture + tests + README), `0899143`
(v0.7.0 release notes). Annotated tag `v0.7.0` on `0899143`; merged to `main`
fast-forward.
