---
id: REQ-022
title: "Let a manifest-only button choose the app's registered action"
kind: requirement
status: in-progress
lane: direct
links:
  openspec: dotfiles-v3/docs/118-icon-consumer-manifest.md
  bmad: none
worktree: .worktrees/REQ-022/
branch: ticket/REQ-022-button-action
---

# Let a manifest-only button choose the app's registered action

## Requirement

A manifest-only panel can already gain standard elements from the bench, but a
`button` element has no action to run and no label to show. The consumer
registry is the app's build-time list of code names, including `actions`. The
bench must offer those actions so a manifest-only panel can create a working
button end to end (for example the bar's `devLaunch` test action).

1. **Button fields.** In both **Add a spot** and **New panel**, when the
   element kind is `button`, show a label/text field and an action dropdown
   populated from the selected consumer's `consumer-registry.json` `actions`.
   The prepared element carries `text` and `action`.
2. **No actions, no button.** When the registry has no actions, the form shows
   "This app registers no actions" and refuses a button without an action for
   a manifest-only panel.
3. **Named validation before writing.** Prepare and Apply run the platform
   `lintConsumerNames` with the consumer registry, so a button action that the
   app did not register is refused with a named issue before anything is
   written. Apply also accounts for the host-managed panel open flag it adds.
4. **Plain copy.** "Buttons need an action registered by the app; the bench
   offers the app's actions." No developer jargon (guard test).
5. **Tests.** A button with action + text added to a new spot and a new panel;
   the action dropdown source; refusal when the action is not registered;
   refusal when the registry has no actions; the prepared YAML/JSON; Apply
   validation of a button action.
6. **Release.** PATCH release `v0.18.2`; composition pin `icme: v0.18.2`.

## Done-when

- `make test`, `make conformance`, `make drift`, `make typecheck`,
  `make bundle`, `make ci` and `make gates` green.
- Annotated tag `v0.18.2`; composition pin `icme: v0.18.2`.

## Evidence

- Planning commit: pending.
- Implementation commit: pending.

## Deferred

- The action still has to exist in the app's own `consumer-registry.json`; the
  bench offers names, it does not create app code.
