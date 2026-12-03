---
id: REQ-021
title: "Apply a prepared manifest edit to the running desktop"
kind: requirement
status: in-progress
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

- Planning commit: pending.

## Deferred

- The runtime JSON is a temporary projection: promoting the edit permanently
  is still the app checkout write plus the app's own build/tag/release.
- Provisioning is the authority: any later compose/provision rewrites the
  runtime JSON from the committed YAML. The UI states this instead of
  pretending the apply is permanent.
