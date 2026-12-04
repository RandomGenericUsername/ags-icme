---
id: REQ-022
title: "Let a manifest-only button choose the app's registered action"
kind: requirement
status: done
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

- Planning commit: `b4fa3c3` (`tickets(REQ-022): plan button action selection
  for manifest-only panels`).
- Implementation commit: `ff77d21` (`feat(REQ-022): let a button choose the
  app's registered action`).
- Registry source: `lib/workbench/manifests.ts` — `consumerActions(registry)`
  returns the registry's `actions` in order (empty when no registry).
  `validateSpotKind` refuses a `button` without an action.
  `finalizePrepared` now runs `lintConsumerNames` against
  `registryWithHostOpenFlags(...)`, so a prepared spot/panel gets the same
  named action refusal as the load-time lint. `prepareAddSpot` takes the
  optional registry; `prepareAddPanel` already did.
- Apply: `lib/workbench/apply.ts` — `validatePreparedManifest` and
  `applyPreparedManifest` take the optional registry, run `lintConsumerNames`
  with the host-managed `<panelId>Open` flag merged in, and refuse before
  `ensureParent`/`writeFile`. `ui/workbench/apply-gio.ts` forwards it;
  `ui/workbench/Workbench.ts` supplies `manifestLoad.registries[consumerId]`.
- UI: `ui/workbench/Inspector.ts` — `buttonActionFields(actions)` renders the
  action dropdown (`(choose an action)` + the app's actions), the plain rule,
  and "This app registers no actions" with an insensitive dropdown. Both
  `addSpotForm` and `addPanelForm` show it only for `kind === "button"` and add
  `action` to the prepared spec; the label field is the existing text entry.
- Copy: `lib/workbench/copy.ts` — `BUTTON_ACTION_HELP` = "Buttons need an
  action registered by the app; the bench offers the app's actions.";
  `NO_REGISTERED_ACTIONS` = "This app registers no actions"; `HELP_ACTIONS`
  gains the button line. The jargon guard passes.
- Gates on `ff77d21`
  (`AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform
  CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts`):
  `make test` exit 0, `tests/workbench-fixtures.mjs` **22 / 22 PASS** (new
  `button-action`); `make conformance` 21/21 pass; `make drift` `all checks
  passed`; `make ci` exit 0; `make bundle` 2421892 bytes; `make typecheck`
  `0 errors in the ags-icme tree`; `make gates` exit 0.
- New/changed tests: `tests/workbench-fixtures.mjs` `button-action` (registry
  source, text + action in a new panel and spot, YAML/JSON, missing /
  unregistered / empty-registry refusal); `tests/apply.mjs` (registered action
  applies; unregistered action refused with no write/restart);
  `tests/app-contract.test.mjs` (copy constants, registry lint in prepare and
  apply, the form controls). `tests/fixtures/manifests/registries/bar.json`
  declares the `devLaunch` test action.
- Release: annotated tag `v0.18.2` (tag object `6a38525`, commit `ff77d21`);
  composition pin `icme: v0.18.2`.

## Deferred

- The action still has to exist in the app's own `consumer-registry.json`; the
  bench offers names, it does not create app code. The bar fixture uses the
  `devLaunch` test action; the real bar registry adds it when its app change
  lands.
