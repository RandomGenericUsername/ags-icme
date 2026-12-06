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

- [ ] `target.json` round-trips both kinds; malformed/partial files fall back.
- [ ] Saved choice wins over detection; invalid saved repo falls through;
      detection wins over spine.
- [ ] The footer control validates the repo root and refuses a folder missing
      either authored file.
- [ ] The footer always names the target, including the temporary spine wording.
- [ ] Repo saves mirror to the spine; spine saves only warn and never write a
      repo.
- [ ] The repo promotion note is shown; the bench never tags.
- [ ] `make test`, `make conformance`, `make drift`, `make typecheck`,
      `make bundle` and `make ci` pass.
- [ ] Annotated tag `v0.18.10`; composition pin `icme: v0.18.10`.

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

Filled after the release gates.

## Deferred

- The composition pin `icme: v0.18.10` belongs to `dotfiles-v3`
  (`dotfiles/provisioning/apps.yaml`); this ticket's scope is the `ags-icme`
  repo only, so the parent composition session applies the pin. The release tag
  itself is immutable here.
