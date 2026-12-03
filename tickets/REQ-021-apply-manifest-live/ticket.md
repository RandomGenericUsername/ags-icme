---
id: REQ-021
title: "Apply a prepared manifest edit to the running desktop"
kind: requirement
status: done
lane: direct
links:
  openspec: dotfiles-v3/docs/118-icon-consumer-manifest.md
  bmad: none
worktree: .worktrees/REQ-021/
branch: ticket/REQ-021-apply-manifest-live
---

# Apply a prepared manifest edit to the running desktop

## Requirement

The live-apply slice of the consumer-manifest program. `ags-platform v1.9.1`
adds `runtimeConsumerManifestPath(id)` and `loadRuntimeConsumerManifest(id,
bundled)`: apps read `<install>/icon-consumers/<id>.json` first and fall back
to their bundled manifest. `dotfiles-provision v0.1.128` writes that JSON
beside the YAML on every provision, so a bench-written JSON is reverted by the
next provision (the repo-authored manifest wins). The bar is restart-mode; the
on-demand apps read the JSON on their next launch.

1. **Apply to desktop (temporary)** next to **Prepare manifest edit** in the
   slot-assignment, add-spot and add-panel flows. It is an additional action,
   never a replacement: Prepare keeps writing the authored
   `icon-consumer.yaml` + generated `icon-consumer.json` + merged registry in
   the app checkout, uncommitted.
2. **Validate before writing.** Re-read the edited YAML with the platform
   `readConsumerManifest` and run `lintConsumerManifest` against the loaded
   corpus. Refuse with the named issues; write nothing on refusal.
3. **Write the runtime projection.** Write the validated manifest as JSON to
   `runtimeConsumerManifestPath(id)` (the platform helper, never a hand-built
   path), creating the directory when it is missing.
4. **Restart the bar.** For the `bar` consumer, run
   `systemctl --user restart dotfiles-ags-bar` through a small exec helper. A
   restart failure is reported and the written file is left in place (it
   applies on the next bar start). A non-bar app reports "applies on next
   launch" and does not restart anything.
5. **Plain-language boundary.** The applied state says: "Applied to the
   running desktop. Provisioning reverts this; keep the authored manifest to
   make it permanent." The help copy and the guard test stay jargon-free.
6. **Tests.** The apply writes the JSON (fake fs), validation refusal, the
   restart command (fake exec), the note, and the non-bar path. Never
   commit/tag/release from the apply action.

## Done-when

- `make test`, `make conformance`, `make drift`, `make typecheck`,
  `make bundle`, `make ci` and `make gates` green.
- The pin is `ags-platform v1.9.1` (Makefile + CI checkout).
- Annotated tag `v0.18.1`; composition pin `icme: v0.18.1`.

## Evidence

- Planning commit: `73a8686` (`tickets(REQ-021): plan the live apply step`).
- Implementation commit: `fecd323` (`feat(REQ-021): apply a prepared manifest
  edit to the running desktop`).
- Apply flow: `lib/workbench/apply.ts` (`validatePreparedManifest` re-reads the
  edited YAML with `readConsumerManifest` and runs `lintConsumerManifest`
  against `iconGroupLookup(corpus)`; `applyPreparedManifest` writes
  `JSON.stringify(manifest, null, 2) + "\n"` to the caller's path, then either
  stops for `next-launch` or calls the injected `restartBar`). The GJS binding
  `ui/workbench/apply-gio.ts` takes the path from
  `runtimeConsumerManifestPath(id)` and runs
  `systemctl --user restart dotfiles-ags-bar` through
  `GLib.spawn_command_line_sync`; a non-zero exit or spawn failure is a
  warning, never a throw and never a deleted file.
- UI: `ui/workbench/Inspector.ts` — `applyAction` renders **Apply to desktop
  (temporary)** beside **Prepare manifest edit**, disabled until a prepare
  succeeds; `applyResultPanel` shows the named issues or the success note and
  path. Wired in `ui/workbench/Workbench.ts` (`applyEdit`) for the slot
  assignment, add-spot and add-panel flows. Prepare's authored checkout write
  is unchanged; `AssignResult.prepared` carries exactly the previewed edit.
- Copy: `lib/workbench/copy.ts` — `APPLY_LABEL`, `APPLY_NOTE` ("Applied to the
  running desktop. Provisioning reverts this; keep the authored manifest to
  make it permanent."), `APPLY_NEXT_LAUNCH_NOTE`, `APPLY_RESTART_FAILED_NOTE`;
  `HELP_ACTIONS` and `STRUCTURE_BOUNDARY` name the apply.
- `CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts
  AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform make gates`
  exit 0 on `fecd323`: `all apply checks passed`; `21 / 21 PASS`; `all checks
  passed`; bundle 2406220 bytes; `0 errors in the ags-icme tree` (28 tolerated
  AGS-runtime errors, 0 platform errors).
- `... make ci` exit 0: test (including `tests/apply.mjs`) + conformance 21/21
  + drift `all checks passed`.
- New suite: `tests/apply.mjs` — bar apply writes the projection JSON (fake
  fs; no derived `groups`/`surfaces`; round-trips through the platform reader),
  invalid-group refusal names the issue and writes nothing, id mismatch
  refusal, the exact restart command, restart failure leaves the file and
  reports the error, directory/write failures refuse without a restart, the
  non-bar next-launch path, and the note wording.
- Guard: `tests/app-contract.test.mjs` pins the v1.9.1 Makefile/CI pin, the
  `runtimeConsumerManifestPath` use (no hand-built path), apply re-reading and
  linting the manifest, and the jargon-free copy scan now includes
  `lib/workbench/apply.ts`.
- Release: annotated tag `v0.18.1` (tag object `fdf3c82`, commit `fecd323`);
  composition pin `icme: v0.18.1`.

## Deferred

- The runtime JSON is a temporary projection: promoting the edit permanently
  is still the app checkout write plus the app's own build/tag/release.
- Provisioning is the authority: any later compose/provision rewrites the
  runtime JSON from the committed YAML. The UI states this instead of
  pretending the apply is permanent.
