---
id: BUG-005
title: "The workbench shows developer jargon and no plain-language help"
kind: bug
status: done
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-005/
branch: ticket/BUG-005-workbench-plain-language-help
tag: v0.17.1
severity: medium
repro: "Open the workbench; read the top of Consumers (HONEST_STRUCTURE_NOTE), the slot inspector boundary and the no-slot toast."
observed: "The user sees 'Slots and panels are authored in the app manifests; this bench cannot create them (bar panel phase 2 is deferred).', 'apps are descriptive-only for structure (bar panel phase 2 is deferred).' and 'no existing slot can take this group - slot creation is app code (deferred)'. There is no always-available explanation of what the user can do."
expected: "Plain, action-oriented copy: a 'What can I do?' help affordance listing browse/edit (Library), see usage (Consumers) and change an existing spot's icon (Consumers -> Assign); a boundary sentence only where assignment happens; the toast 'No existing spot uses this icon on that surface.'; and 'No app manifests found. Run provisioning, then reopen.' when nothing loads. No user-facing string contains 'phase 2', 'deferred', 'descriptive-only' or the old honest-note wording."
---

# The workbench shows developer jargon and no plain-language help

## Repro

Open the workbench window, then:

1. read the note at the top of the **Consumers** tab;
2. select a slot and read the bottom of the slot inspector;
3. open a library group and press **Assign to a consumer slot...** for a group
   no existing slot can take.

## Observed

- Consumers banner: `Slots and panels are authored in the app manifests; this
  bench cannot create them (bar panel phase 2 is deferred). Assignment changes
  only an existing slot's group.`
- Slot inspector: `No new slot or panel can be created here: apps are
  descriptive-only for structure (bar panel phase 2 is deferred).`
- Toast: `no existing slot can take this group - slot creation is app code
  (deferred)`.
- Empty manifest state: `no consumer manifests found - provision the
  icon-consumers projection or install the app tags`.
- No always-available help: the user cannot tell what the bench is for.

## Expected

- An always-available **What can I do?** toolbar button opening a compact panel
  with three actions in plain language:
  - browse the icon library and edit an icon's colors or art (Library);
  - see where an icon is used (Consumers);
  - change which icon an existing spot uses (open a spot in Consumers, then
    Assign; the app applies it on its next update).
- The boundary is a sentence where assignment happens, not a banner:
  `You can change the icon inside spots that already exist. Adding new panels or
  buttons is an app change, not a bench action.`
- Toast: `No existing spot uses this icon on that surface.`
- Empty manifests: `No app manifests found. Run provisioning, then reopen.`
- A guard test scans the UI string literals and fails on `phase 2`, `deferred`,
  `descriptive-only` or the old honest-note name.

## Fix notes

User-facing wording only; no data-model, manifest, save, or refresh behavior
changes. The Library/Consumers/Manifest tabs stay. Code comments stay.

## Files

- `lib/workbench/copy.ts` (new) - one pure home for the help actions, boundary,
  no-compatible-spot toast, empty states and plain intros.
- `lib/workbench/manifests.ts` - the old `HONEST_STRUCTURE_NOTE` export is
  removed.
- `lib/workbench/engine.ts` - `PROMOTION_NOTE` is the plain save/publish note.
- `ui/workbench/Workbench.ts` - always-available **What can I do?** toolbar
  button + compact revealer, plain Consumers/Library/Manifest intros, empty
  states, footer tagline and the no-compatible-spot toast.
- `ui/workbench/Inspector.ts` - assignment boundary where assignment happens;
  plain slot/group inspector copy.
- `style.css` - `.wb-help*` panel styling.
- `README.md`, `CHANGELOG.md` - v0.17.1 wording.
- `tests/app-contract.test.mjs` - copy assertions + the jargon guard test.
- `tests/workbench-fixtures.mjs` - the honest-note fixture now checks the
  plain boundary.

## Evidence

- Implementation commit: `c77d88d` (`fix(BUG-005): plain-language workbench
  help and states`); planning commit `17abf0c`.
- `make ci CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts` exit 0:
  every Node suite green, `16 / 16 PASS` fixtures, conformance `tests 21 /
  pass 21 / fail 0`, drift `all checks passed`.
- `make typecheck` exit 0: `OK: 0 errors in the ags-icme tree` (28 tolerated
  AGS-runtime errors, 0 platform errors).
- `make bundle` exit 0: `build/ags-icme.js` 2199788 bytes.
- Guard test: `no user-facing workbench string carries developer jargon`
  PASS; it scans the string literals in `lib/workbench/copy.ts`,
  `lib/workbench/engine.ts`, `ui/workbench/Workbench.ts`,
  `ui/workbench/Inspector.ts` and `ui/workbench/Manager.ts` for `phase 2`,
  `deferred`, `descriptive-only`, the old honest-note name and the old note
  wording.
- Release: annotated tag `v0.17.1`; composition pin `icme: v0.17.1`.
