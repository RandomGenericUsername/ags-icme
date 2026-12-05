---
id: BUG-006
title: "The spot inspector gives no feedback that a style pick was only staged"
kind: bug
status: done
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-006/
branch: ticket/BUG-006-staged-save-feedback
tag: v0.18.8
severity: medium
repro: "Open Consumers -> an app -> a panel -> a spot, pick a style, press 'Use <style> on <surface>', then look for an acknowledgement and at the footer/Save controls."
observed: "The click stages surface_styles and re-renders in place, but shows no toast. The footer count and the Save & regenerate button give no new emphasis, so the owner read the non-response as a failure. The spine later showed wifi.surface_styles.wallpaper stayed 'bare' while an earlier badge pin edit had saved, so the staging path worked and the UI never said so."
expected: "Every staging action from the spot/group inspector acknowledges itself with a short plain toast ('Staged — Save & regenerate to apply'; the use-style action names the result: 'Staged: <surface> now draws <style> — Save & regenerate'). The footer count updates on every staging action, the Save & regenerate button carries a visible staged emphasis while ops are pending, a staged style tab/action shows '*', and review changes shows the count. Nothing auto-saves and the drawer does not open automatically."
---

# The spot inspector gives no feedback that a style pick was only staged

## Repro

Open **Consumers -> app -> panel -> spot**, pick a style, press
**Use `<style>` on `<surface>`**, then watch for an acknowledgement.

## Observed

- `engine.applyStyle()` stages `surface_styles` and returns (`lib/workbench/engine.ts:1307`).
- The spot handler refreshes the view but shows no toast
  (`ui/workbench/Workbench.ts:1319`).
- The footer count can change, but neither the Save & regenerate button nor the
  review affordance makes the pending state visible. With no response, the
  owner assumed the click failed.

## Expected

- A plain toast after every staging action: `Staged — Save & regenerate to
  apply`; the use-style action names the result:
  `Staged: <surface> now draws <style> — Save & regenerate`.
- The footer count updates on every staging action.
- **Save & regenerate** gets a visible staged emphasis (CSS class + dot) while
  ops are pending; a staged style tab/action shows `*`.
- **review changes** shows the staged count.
- No auto-save; the drawer does not open automatically.

## Fix notes

Root cause: staging is the only mutation and Save is the only write, but the
spot/group inspector actions never surface that boundary. Regression tests
assert the use-style toast text, the footer count and staged flag, the
save-button staged class wiring, and that staging leaves an injected fake
writer untouched. The existing save guard (failed save keeps staging) stays.

## Acceptance

- [x] Every staging action from the spot/group inspector shows a plain toast:
      `Staged — Save & regenerate to apply`; **Use <style> on <surface>** names
      the result (`Staged: <surface> now draws <style> — Save & regenerate`).
- [x] The footer count updates on every staging action.
- [x] **Save & regenerate** gets a visible staged emphasis (`wb-save-staged`
      outline + dot) while ops are pending.
- [x] A staged style tab shows `*`.
- [x] **review changes** shows the pending count.
- [x] Staging never auto-saves and never opens the drawer.
- [x] Tests cover the toast text, the footer count/staged flag/review count, the
      save-button class wiring, and staging leaving the fake writer untouched.
- [x] `make test`, `make conformance`, `make drift`, `make typecheck`,
      `make bundle` and `make ci` pass.
- [x] Annotated tag `v0.18.8`; composition pin `icme: v0.18.8`.

## Files

- `lib/workbench/copy.ts` - `STAGED_TOAST`, `stagedStyleToast()` and
  `reviewChangesLabel()`.
- `lib/workbench/engine.ts` - `FooterModel.saveStaged` + `reviewLabel`.
- `ui/workbench/Workbench.ts` - spot use-style toast, footer/save emphasis and
  the review count.
- `ui/workbench/Inspector.ts` - group/spot use-style toast and the staged `*`
  on style tabs.
- `ui/workbench/Manager.ts` - staging toasts for style/default picks, delete,
  import/style/add/category staging and pins.
- `style.css` - `.wb-savebtn.wb-save-staged`.
- `tests/workbench-fixtures.mjs` - the `staged-feedback` fixture.
- `tests/app-contract.test.mjs` - toast/footer/class/CSS conformance asserts.
- `README.md`, `CHANGELOG.md` - v0.18.8 behaviour.

## Evidence

- Planning commit `d788b88`; implementation commit `469bbef`; tag `v0.18.8`
  (tag object `14679bd`, commit `469bbef`).
- `make test AGS_PLATFORM_DEV=...` exit 0, all suites including
  `workbench-fixtures` `26 / 26 PASS`.
- `make conformance` exit 0 (`tests 22 / pass 22 / fail 0`), including the new
  toast, starred-tab, save-class and CSS assertions.
- `make drift` exit 0 (`all checks passed`).
- `make typecheck` exit 0 (`OK: 0 errors in the ags-icme tree`).
- `make bundle` exit 0 (`build/ags-icme.js` 2560892 bytes).
- `make ci` exit 0.
- Pushed `main` (`691ddf1..64c014e`) and tag `v0.18.8`; remote main
  `64c014ea7cdfc25cb4c6580f7031131659905b5b`, remote tag
  `14679bd7e85059898678986f1c523d1889d3e733`.
- Guard: the existing save guard (a refused surface verb keeps staging and the
  preview) stays green; the new fixture proves staging left the fake writer
  untouched and Save made the only call.
