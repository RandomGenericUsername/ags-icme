---
id: REQ-028
title: "Persist the edit target so the bench edits the repo checkout, not the spine"
kind: requirement
status: done
lane: direct
tag: v0.18.10
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-028/
branch: ticket/REQ-028-persistent-edit-target
---

# Persist the edit target so the bench edits the repo checkout, not the spine

## Requirement

The owner edited the corpus in the icon bench, the footer said “target is the
installed spine”, and `./bootstrap.sh` re-deployed the pinned assets tag over the
spine — his edits were lost. The bench must edit the **repo checkout** when one
is available (durable) and use the spine only as an explicit, clearly temporary
target.

- Persist the choice at `$XDG_CONFIG_HOME/ags-icme/target.json`:
  `{ kind: "repo", root }` or `{ kind: "spine" }`.
- Resolution order: saved choice → existing detection
  (`DOTFILES_DEV_INPUTS_ROOT`, `ICME_REPO_ROOT`, cwd ancestors, siblings) →
  spine. The saved choice wins.
- A footer **Edit target** control offers a directory chooser (assets repo root
  must contain `icons/mappings/icons.yaml` + `icons/templates`) and **Use
  installed spine**; a change persists and reloads the corpus/show.
- The footer always names the target: `repo: <path>` or
  `installed spine (temporary - provisioning reverts it)`.
- Durability: a repo save writes the repo first and mirrors the same bytes to
  the spine (v0.15 behavior); a spine save keeps the warning and never writes a
  repo.
- A repo save states: “Saved to the repo. Provisioning deploys the pinned tag;
  tag + bump the pin to keep it.” No tagging from the bench.

## Acceptance

- [x] `target.json` round-trips both kinds; malformed/partial files fall back.
- [x] Saved choice wins over detection; invalid saved repo falls through;
      detection wins over spine.
- [x] The footer control validates the repo root and refuses a folder missing
      either authored file.
- [x] The footer always names the target, including the temporary spine wording.
- [x] Repo saves mirror to the spine; spine saves only warn and never write a
      repo.
- [x] The repo promotion note is shown; the bench never tags.
- [x] `make test`, `make conformance`, `make drift`, `make typecheck`,
      `make bundle` and `make ci` pass.
- [x] Annotated tag `v0.18.10`; composition pin `icme: v0.18.10`.

## What changed

| Path | Change |
| --- | --- |
| `lib/targets.ts` | saved-target parse/serialize, repo-root validation, resolution precedence |
| `lib/inputs.ts` | `target.json` read/write under the XDG config dir; saved-first resolution |
| `lib/workbench/save-route.ts` | pure repo-mirror vs spine-warning route |
| `lib/workbench/copy.ts` | Edit-target labels, footer sentences, repo promotion note |
| `ui/workbench/Workbench.ts` | footer target label + Edit target menu/chooser; route wiring |
| `ui/EditorWindow.tsx` | persist the choice, re-resolve targets, reload inputs |
| `style.css` | target footer/menu styles |
| `tests/targets.mjs` | persistence round-trip, validation, precedence, footer text |
| `tests/workbench-save.mjs` | repo-mirror vs spine-warning route |
| `tests/app-contract.test.mjs` | persistence/control/save guards (legacy chooser guard kept) |
| `README.md`, `CHANGELOG.md` | v0.18.10 behaviour |

## Evidence

Baseline: `main` at `268ccb5` (clean, `v0.18.9`), worktree
`.worktrees/REQ-028/`, branch `ticket/REQ-028-persistent-edit-target`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create REQ-028 persistent-edit-target` | exit 0; `worktree=.worktrees/REQ-028/`, `branch=ticket/REQ-028-persistent-edit-target` |
| planning commit | `git show --stat afa87d0` | ticket + INDEX only, 2 files |
| implementation commit | `git show --stat 291731b` | 12 files, +715/-51 |
| target round-trip + validation | `node tests/targets.mjs` | `ok serialized repo choice round-trips`; `ok serialized spine choice round-trips`; `ok a root missing icons.yaml is refused`; `ok a root missing icons/templates is refused`; `target cases agree` |
| resolution precedence | `node tests/targets.mjs` | `ok a valid saved repo wins over detection`; `ok a saved spine wins over detection`; `ok an invalid saved repo falls through to detection`; `ok the spine is the last resort`; `ok an invalid saved repo with no detection ends on the spine` |
| footer text | `node tests/targets.mjs` | `ok the repo footer names the checkout`; `ok the spine footer is explicit about being temporary`; `ok the spine footer reads as the temporary installed target` |
| save route | `node tests/workbench-save.mjs` | `ok a repo target routes a spine mirror`; `ok a spine target carries the overwrite warning`; `ok a spine target never routes a repo mirror`; `ok a repo target never carries the spine warning`; `workbench-save: PASS` |
| local gates | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make gates` | exit 0; fixtures `27 / 27 PASS`; conformance `tests 23 / pass 23 / fail 0`; drift `all checks passed`; `OK: build/ags-icme.js (2653704 bytes)`; `OK: 0 errors in the ags-icme tree` |
| stock CI | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make ci` | exit 0; conformance `23` pass; drift `all checks passed` |
| release | `git rev-parse v0.18.10` / `git rev-parse v0.18.10^{commit}` | tag object `ab205d7a859ede1860f80bbaf41ea92399fa8d8f`; commit `291731ba60e1528d902da592e39dd47a68c57b53` |
| pushed | `git push origin main` + `git push origin v0.18.10` + `git ls-remote origin refs/heads/main refs/tags/v0.18.10` | main `268ccb5..ef1509f`; tag `[new tag] v0.18.10`; remote main `ef1509f524ae75fe012df334eb86580be1bcc053`, remote tag `ab205d7a859ede1860f80bbaf41ea92399fa8d8f` |

## Deferred

- The composition pin `icme: v0.18.10` belongs to `dotfiles-v3`
  (`dotfiles/provisioning/apps.yaml`); this ticket's scope is the `ags-icme`
  repo only, so the parent composition session applies the pin. The release tag
  itself is immutable here.
