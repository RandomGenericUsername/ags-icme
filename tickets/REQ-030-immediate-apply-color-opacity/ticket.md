---
id: REQ-030
title: "Apply colors and opacity immediately in the workbench editor"
kind: requirement
status: in-progress
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-030/
branch: ticket/REQ-030-immediate-apply-color-opacity
---

# Apply colors and opacity immediately in the workbench editor

## Requirement

Owner-approved refinement of the REQ-029 Colors section
(`ui/workbench/Bench.tsx` `placeholdersSection`): the Color and Opacity tabs
must act on click/edit, not through a separate Apply button.

- Color tab: remove the Apply button. Clicking a palette role or **Automatic
  surface ink** immediately applies that choice to the selected target using the
  current **Apply to** scope and the existing engine logic
  (`colorTokenChoice` + `addPlaceholder`, drawing or style scope). The preview
  picture, the shapes list and the **Defined for the `<style>` style** section
  update immediately. Clicking the already-current role is a no-op with no
  toast.
- Opacity tab: remove the Apply button. A valid 0..1 entry change (and Enter)
  applies immediately through the existing scope-aware attr-aware logic
  (`opacityTokenChoice` + `addPlaceholder` / `stageScopedTokens`), reusing an
  existing token or generating an opaque token as today. Invalid/intermediate
  text (`""`, `"0."`, `"1.5"`) shows inline guidance without applying and
  without toast spam. The live value entry keeps focus and caret while typing.
  Changing the opacity attribute selector applies the current valid value to the
  newly selected attribute immediately.
- The **Apply to** scope selector (This drawing / All drawings in the
  `<style>` style (N), default drawing) and **Clear selection** stay; the scope
  in effect at click/edit time is used. No native GTK popups/dialogs and no
  `{{TOKEN}}` names in UI or toasts.
- The status line no longer says "After applying"; it describes what just
  happened/current state (e.g. "the selected shape of all 4 drawings in the
  badge style now paints X", "Shape 2 now paints X"). Hover preview text on a
  color choice stays informative. Apply errors (e.g. style normalization
  failure) remain inline and via toast.
- Staging semantics are unchanged (Discard undoes; Save & regenerate writes);
  one confirmation toast per actual applied change, none on no-op/selection.

## Acceptance

- [ ] Both Apply buttons are gone; color clicks and live opacity edits call the
      existing engine apply path immediately.
- [ ] Clicking a role/automatic color applies at the current scope; already
      current is a quiet no-op; errors stay inline and toasted.
- [ ] Valid opacity edits and Enter apply live at the current scope/attr;
      invalid/intermediate text does not apply, shows inline guidance and does
      not toast-spam; the entry preserves text/focus/caret.
- [ ] Changing the opacity attribute applies the current valid value live.
- [ ] Scope selector and Clear selection remain; default scope is drawing; no
      native popups/dialogs or token names.
- [ ] Status line reflects immediate/current state with hover preview; tests
      updated in `tests/workbench.mjs`, `tests/workbench-fixtures.mjs` and
      `tests/app-contract.test.mjs`.
- [ ] `make gates` passes; release version bumped, annotated tag pushed.

## What changed

(to be recorded in the implementation commit)

## Evidence

(to be recorded in the release commit)
