---
id: BUG-006
title: "The spot inspector gives no feedback that a style pick was only staged"
kind: bug
status: in-progress
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-006/
branch: ticket/BUG-006-staged-save-feedback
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
