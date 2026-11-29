---
id: REQ-009
title: "Mirror the family-typed placeholder substitution (itr v0.3.2) in the preview"
kind: requirement
status: in-progress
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

- [ ] `lib/substitute.ts` classifies `^COLOR_[A-Z0-9_]+$`,
  `^OPACITY_[A-Z0-9_]+$` and everything else, and keeps `COLOR_*`/other
  resolution unchanged.
- [ ] A valid `OPACITY_*` literal (itr grammar + `0..1`) is emitted verbatim and
  never resolved through the palette.
- [ ] An invalid `OPACITY_*` value raises `InvalidOpacityValueError` with itr's
  exact message in safe mode, stays verbatim in unsafe mode, and renders the
  unresolved marker in the default preview mode.
- [ ] `tests/fixtures/substitution.json` gains valid/invalid/unsafe and
  quoted/unquoted numeric cases while every pre-existing case stays
  byte-identical; the contract runner asserts preview, safe and unsafe modes.
- [ ] `tests/substitution.mjs` covers the family grammar, value space, the
  three modes and the error identities, and is part of `make test`.
- [ ] Parity proof: the same template+env through itr v0.3.2 and icme's
  `substitute` is byte-identical for COLOR-only (v1), valid OPACITY, invalid
  OPACITY safe, invalid OPACITY unsafe and mixed families.
- [ ] `make gates` green; annotated tag cut; merged to `main` with the ticket
  closed.
