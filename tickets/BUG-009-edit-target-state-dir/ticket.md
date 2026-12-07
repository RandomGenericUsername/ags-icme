---
id: BUG-009
title: "The saved edit target never persists because its config path is a symlink into the installed unit"
kind: bug
status: done
lane: direct
severity: high
tag: v0.18.12
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-009/
branch: ticket/BUG-009-edit-target-state-dir
repro: "Choose a repo target in the footer Edit target menu, relaunch the editor, then run `test -f \"${XDG_CONFIG_HOME:-$HOME/.config}/ags-icme/target.json\"` and `test -f \"${XDG_STATE_HOME:-$HOME/.local/state}/ags-icme/target.json\"`: neither exists and the footer is back on the installed spine."
observed: "lib/inputs.ts writes the choice to `$XDG_CONFIG_HOME/ags-icme/target.json`, but `~/.config/ags-icme` is a symlink to the installed app unit (`<install>/config/ags-icme` -> the immutable tag). The write lands in the tag (or fails); no target.json exists anywhere, every launch falls back to the installed spine, and ./bootstrap.sh overwrites the spine so the owner's edits are lost."
expected: "The saved target lives at `$XDG_STATE_HOME/ags-icme/target.json` (GLib.get_user_state_dir()), durable across tag updates and outside every app unit. The reader prefers state, optionally migrates a legacy config file only when it is a real file in a real user-writable directory, never writes the config dir/unit, verifies the write and surfaces a toast on failure; the footer names the saved target after relaunch."
---

# The saved edit target never persists because its config path is a symlink into the installed unit

## Repro

1. Open the editor, use **Edit target** and choose a `dotfiles-assets` checkout.
2. Relaunch the editor (hide/show or restart the bar).
3. Inspect the footer and both candidate files:

```sh
test -f "${XDG_CONFIG_HOME:-$HOME/.config}/ags-icme/target.json"; echo "config=$?"
test -f "${XDG_STATE_HOME:-$HOME/.local/state}/ags-icme/target.json"; echo "state=$?"
```

## Observed

`lib/inputs.ts` persisted at `$XDG_CONFIG_HOME/ags-icme/target.json`. On the
installed composition `~/.config/ags-icme` is a symlink to
`<install>/config/ags-icme`, which is the immutable installed tag. The write
landed in the tag (or failed); no `target.json` existed in either candidate
path. Every launch fell back to the installed spine, and `./bootstrap.sh` then
overwrote the spine — the owner's edits were lost.

## Expected

- The saved target is `$XDG_STATE_HOME/ags-icme/target.json`
  (`GLib.get_user_state_dir()`), created on demand. State is durable across app
  tag updates and is not part of any unit/tag.
- The reader prefers the state file; only when it is absent may it migrate a
  legacy `$XDG_CONFIG_HOME/ags-icme/target.json` **and only if that is a real
  file inside a real, user-writable directory**. A config dir that is a symlink
  to the unit is ignored, never treated as config and never written.
- The **Edit target** control persists and reloads from the state path. The
  footer names the saved target after a relaunch.
- The write is verified (read-back); a failed write surfaces a toast rather
  than silence.

## Fix notes

The path model and read/write/migration logic live in a pure
`lib/target-store.ts` with an injectable IO seam, so plain node tests it;
`lib/inputs.ts` wires the GLib/Gio adapter (`GLib.get_user_state_dir()`,
`GLib.get_user_config_dir()` for the legacy read only). The store writes only
the state path, creates the state dir, verifies the read-back, and rejects
symlinked/non-writable legacy candidates. `EditorWindow` turns a throw into the
existing toast string the workbench already renders.

## Acceptance

- [x] The saved-target path is `$XDG_STATE_HOME/ags-icme/target.json`.
- [x] Save/read round-trips and survives a simulated relaunch.
- [x] A failed/unverified write raises and the editor shows the toast.
- [x] No code path writes `$XDG_CONFIG_HOME/ags-icme`.
- [x] Legacy migration only accepts a real file in a real writable directory.
- [x] `make test`, `make conformance`, `make drift`, `make typecheck`,
      `make bundle` and `make ci` pass.
- [x] Annotated tag `v0.18.12`; composition pin `icme: v0.18.12`.

## What changed

| Path | Change |
| --- | --- |
| `lib/targets.ts` | pure `stateTargetDir` / `stateTargetPath` / `legacyTargetDir` / `legacyTargetPath`; state-not-config rationale |
| `lib/target-store.ts` | new pure store: state-first read, verified write, migration gating, injectable IO seam |
| `lib/inputs.ts` | GLib/Gio adapter; `GLib.get_user_state_dir()` save path; legacy read-only migration; `legacyTargetSettingsPath` |
| `ui/EditorWindow.tsx` | write failure message reaches the existing toast path |
| `tests/target-store.mjs` | state path, round-trip, write failure/corruption, no config write, migration gates, simulated relaunch |
| `tests/targets.mjs` | state vs legacy path assertions |
| `tests/app-contract.test.mjs` | state path and migration/write guards |
| `Makefile` | run the new suite |
| `README.md`, `CHANGELOG.md` | v0.18.12 behaviour |

## Evidence

Baseline: `main` at `fa84b13` (clean, `v0.18.11`), worktree
`.worktrees/BUG-009/`, branch `ticket/BUG-009-edit-target-state-dir`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create BUG-009 edit-target-state-dir` | exit 0; `worktree=.worktrees/BUG-009/`, `branch=ticket/BUG-009-edit-target-state-dir` |
| planning commit | `git show --stat 406be4b` | ticket + INDEX only, 2 files |
| implementation commit | `git show --stat 6cbfe7e` | 10 files, +538/-37 |
| state path + migration | `node tests/target-store.mjs` | `ok the saved target is <XDG_STATE_HOME>/ags-icme/target.json`; `ok a real legacy file in a real writable dir is migrated`; `ok a config dir that is a symlink is never treated as config`; `target-store cases agree` |
| write failure surfaces | `node tests/target-store.mjs` | `ok a refused write throws`; `ok an unverified write throws`; `ok no save writes the legacy config path` |
| relaunch | `node tests/target-store.mjs` | `ok the saved target survives a simulated relaunch`; `ok the migrated choice survives a simulated relaunch` |
| unit suites | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make test` | exit 0; `841` `ok` lines; `target-store cases agree`; no FAIL |
| conformance | `make conformance` | exit 0; `tests 23 / pass 23 / fail 0` |
| drift | `make drift` | exit 0; `all checks passed` |
| bundle | `make bundle` | exit 0; `OK: build/ags-icme.js (2698828 bytes)` |
| typecheck | `make typecheck` | exit 0; `OK: 0 errors in the ags-icme tree` |
| local gates | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make gates` | exit 0; `target-store cases agree`; conformance `23` pass; drift `all checks passed`; bundle `2698828 bytes`; typecheck `0 errors` |
| stock CI | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make ci` | exit 0; conformance `23` pass; drift `all checks passed` |
| release | `git rev-parse v0.18.12` / `git rev-parse v0.18.12^{commit}` | tag object `07c318b77138dbe4436aa5416c003d8f4854f09a`; commit `6cbfe7e0ecaa695d709ce78efe50d014c9da1c91` |
| pushed | `git push origin main` + `git push origin v0.18.12` + `git ls-remote origin refs/heads/main refs/tags/v0.18.12` | main `fa84b13..1cd882b`; tag `[new tag] v0.18.12`; remote main `1cd882ba46771d1c6689f83b97826c7e8df49c5c`, remote tag `07c318b77138dbe4436aa5416c003d8f4854f09a` |

## Deferred

- The composition pin `icme: v0.18.12` belongs to `dotfiles-v3`
  (`dotfiles/provisioning/apps.yaml`); this ticket's scope is the `ags-icme`
  repo only, so the parent composition session applies the pin.
