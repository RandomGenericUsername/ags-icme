---
id: BUG-009
title: "The saved edit target never persists because its config path is a symlink into the installed unit"
kind: bug
status: in-progress
lane: direct
severity: high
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

`lib/inputs.ts` persists at `$XDG_CONFIG_HOME/ags-icme/target.json`. On the
installed composition `~/.config/ags-icme` is a symlink to
`<install>/config/ags-icme`, which is the immutable installed tag. The write
lands in the tag (or fails); no `target.json` exists in either candidate path.
Every launch falls back to the installed spine, and `./bootstrap.sh` then
overwrites the spine — the owner's edits are lost.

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

Extract the path model and the read/write/migration logic into a pure
`lib/target-store.ts` with an injectable IO seam so plain node can test it; wire
the GLib/Gio adapter in `lib/inputs.ts`. The store writes only the state path,
creates the state dir, verifies the read-back, and rejects symlinked/non-writable
legacy candidates. Regression tests cover the state path, round-trip, write
failure/corruption, no config writes, migration gating and a simulated relaunch.

## Acceptance

- [ ] The saved-target path is `$XDG_STATE_HOME/ags-icme/target.json`.
- [ ] Save/read round-trips and survives a simulated relaunch.
- [ ] A failed/unverified write raises and the editor shows the toast.
- [ ] No code path writes `$XDG_CONFIG_HOME/ags-icme`.
- [ ] Legacy migration only accepts a real file in a real writable directory.
- [ ] `make test`, `make conformance`, `make drift`, `make typecheck`,
      `make bundle` and `make ci` pass.
- [ ] Annotated tag `v0.18.12`; composition pin `icme: v0.18.12`.
