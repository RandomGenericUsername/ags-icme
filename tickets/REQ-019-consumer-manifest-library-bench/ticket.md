---
id: REQ-019
title: "Library-first icon bench on the consumer manifest"
kind: requirement
status: done
lane: direct
links:
  openspec: dotfiles-v3/docs/118-icon-consumer-manifest.md
  bmad: none
worktree: .worktrees/REQ-019/
branch: ticket/REQ-019-consumer-manifest-library-bench
---

# Library-first icon bench on the consumer manifest

## Requirement

Doc 118 §8 and the `1b-library-first-actions.html` mock are the target UX.

1. Read the consumer manifests through `ags-platform/ports/consumer-manifest`
   (`readConsumerManifest`, `readConsumerRegistry`, `lintConsumerManifest`,
   `lintConsumerNames`) instead of the retired `ports/icon-consumers`
   declarations. Prefer the engine projection at `<spine>/icon-consumers/`;
   fall back to the installed app tags (`<install>/apps/<dir>/<tag>/
   icon-consumer.yaml`) when a manifest is not projected. Ignore projection
   derived fields (`groups`, `surfaces`).
2. Library-first IA: `categories.yaml` -> categories -> groups -> states,
   with per-group style tabs (bare/badge). One group entry, "used by" from the
   manifests' slots. The drawing manager keeps the v0.15 behavior (COLOR_*
   role pins, OPACITY_* numerics, origin group default / variant pin / staged,
   add placeholder COLOR_* only, Save) and the existing import/staging/save
   paths.
3. Consumers IA: consumer -> panels -> slots from the manifests. Slot
   inspector: consumer/panel/slot, surface, state function/variant, current
   group, assign a different group (only groups serving the slot surface),
   prepared `icon-consumer.yaml` slot edit written to the app checkout when
   present (uncommitted) or copyable, "open in library".
4. No new slot/panel creation (apps are descriptive-only for structure; bar
   phase 2 is deferred). Show the honest note in the UI and README.
5. The UI does not offer a COLOR_FOREGROUND role pin: the foreground/join role
   is surface-owned. Other roles stay selectable.
6. No skin/surface picker: previews use the system surface paint (wallpaper,
   dark-glass, solid); a slot's surface comes from the manifest and a library
   group uses its primary surface.
7. Registry: read the app's `consumer-registry.json`; validate code names with
   `lintConsumerNames` and report issues as notices. Assign changes only the
   slot's group; the state function name is fixed.

## Done-when

- `make ci` green (test + conformance + drift), typecheck and bundle green.
- 16 fixture checks kept in `tests/workbench-fixtures.mjs`.
- Annotated tag `v0.17.0`; composition pin `icme: v0.17.0`.

## Evidence

- Implementation commit: `d433935` (`feat(REQ-019): library-first bench on the
  consumer manifest`).
- `make gates CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts`
  exit 0; `16 / 16 PASS`; `all checks passed`; `0 errors in the ags-icme tree`;
  bundle 2192740 bytes.
- Projection precedence + fallback: `tests/workbench-fixtures.mjs`
  `projection-fallback` PASS (`projection preferred (derived fields ignored);
  tag fallback per app; 17 slots / 19 referenced groups`).
- Assignment: `slot-assign` PASS (`bar-audio keeps id/state/surface/size while
  the group becomes microphone; ui refused on wallpaper; inline panel edit
  works`).
- Placeholders: `library-drawing` PASS (`style tabs + group/staged origin;
  COLOR_FOREGROUND surface-owned; style switch reopens the same state`).
- Platform pin: `AGS_PLATFORM_VERSION := v1.9.0`, CI ref v1.9.0.
- Release: annotated tag `v0.17.0`; composition pin `icme: v0.17.0`.
