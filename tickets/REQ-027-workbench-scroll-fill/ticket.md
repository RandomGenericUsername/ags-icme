---
id: REQ-027
title: "Make the workbench fill the window and scroll the right pane and drawer"
kind: requirement
status: done
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-027/
branch: ticket/REQ-027-workbench-scroll-fill
---

# Make the workbench fill the window and scroll the right pane and drawer

## Requirement

The owner reported (with a screenshot) that the workbench right pane clips at
the top and leaves a huge empty middle: the spot/group inspector and drawing
manager are a plain `Gtk.Box` with no scroll area, while the staged drawer sits
at the bottom. The window should use its full height and each pane should scroll
independently.

1. **The workbench fills the window.** The workbench root is the vexpand child
   of its window; no parent caps its height or puts it in a non-expanding box.
   `body` vexpands and both `left` and `right` fill it.
2. **The right pane scrolls.** Wrap the right pane (inspector and drawing
   manager) in a vertical `Gtk.ScrolledWindow` (hscroll `NEVER`, vscroll
   `AUTOMATIC`, hexpand/vexpand), so long inspector content scrolls inside the
   pane instead of clipping at the top. The left tree keeps its own
   ScrolledWindow; the two scroll independently.
3. **The staged drawer is a bottom panel that cannot starve the body.** It is
   hidden by default, revealed by **review changes**, uses a `Gtk.Revealer`
   (or an equivalently sized box) capped to a sensible share of the window
   (roughly 28-32%), and carries its own scrolled diff. When hidden, the body
   gets the full height; no fixed pane height leaves a dead gap.
4. **Chrome stays fixed.** The top bar, tabs, toolbar/help and footer do not
   scroll; only the tree and inspector scroll inside the body.
5. **CSS.** `.wb-inv-body`, `.wb-manager-pane` and `.wb-drawer` make the panes
   fill and the drawer sit flush at the bottom; remove any min-height that
   creates the gap.
6. **Structural tests.** The pure suite cannot render GTK, so conformance
   asserts the right pane is inside a ScrolledWindow, the body and panes
   vexpand, the drawer is a revealer/sized panel, and no fixed pane height
   remains.
7. **Release.** Run `make test`, `make conformance`, `make drift`,
   `make typecheck`, `make bundle` and `make ci`; tag `v0.18.7`; update the
   composition pin to `icme: v0.18.7`.

## Acceptance

- [x] The workbench root and body fill the window; left and right panes both
  vexpand inside the body.
- [x] The right pane is a vertical ScrolledWindow (hscroll NEVER, vscroll
  AUTOMATIC) that scrolls inspector/manager content instead of clipping it.
- [x] The staged drawer is hidden by default and revealed by **review
  changes**; it is capped to roughly 28-32% of the window with its own scrolled
  diff and does not take height when hidden.
- [x] The top bar, tabs, toolbar/help and footer stay fixed; tree and inspector
  scroll independently.
- [x] `.wb-inv-body`, `.wb-manager-pane`, `.wb-drawer` fill the panes and the
  drawer sits flush at the bottom; no min-height creates a gap.
- [x] Conformance asserts the pane/drawer structure and the absence of fixed
  pane heights.
- [x] `make test`, `make conformance`, `make drift`, `make typecheck`,
  `make bundle` and `make ci` pass.
- [x] Annotated tag `v0.18.7`; composition pin `icme: v0.18.7`.

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `ui/workbench/Workbench.ts` | 114-121, 416-423, 485-527, 572-618, 1431, 1460-1470 | root/body/left vexpand; `rightPane` ScrolledWindow around the inspector/manager host; removed the duplicate `root.append(body)` that left an expanding empty overlay beside the body; drawer revealer + capped drawer scroller; save opens via the revealer |
| `style.css` | 650-657, 678-692 | `.wb-manager-pane` scroll chrome, `.wb-manager-inner`, `.wb-drawer-reveal`/`-scroll`/`-body`; no pane `min-height` |
| `tests/app-contract.test.mjs` | 518-580 | structural conformance: root/body/panes vexpand, one body parent, right pane scroll policy, hidden revealer + capped drawer, no fixed pane height |
| `README.md`, `CHANGELOG.md` | - | fill/scroll + bounded drawer walkthrough and v0.18.7 entry |

## Box hierarchy

Before (the bug):

```text
window
└─ wb-root (no vexpand)
   ├─ wb-top / wb-tabs / wb-toolbar / helpRevealer   fixed chrome
   ├─ wb-inv-body (vexpand)        <- first parent is root
   │  ├─ left (no vexpand) -> tree Scroll
   │  └─ right plain Box (vexpand) -> inspector
   ├─ overlay (vexpand)            <- empty: stack.append(body) failed
   │  └─ stack -> notice only
   ├─ drawer (visible:false)
   └─ footer
```

`gtk_box_append: assertion 'gtk_widget_get_parent (child) == NULL' failed`
(the body was appended to `root` and then to `stack`), so the empty overlay
shared the extra height with the body: the clipped top and the dead middle.

After:

```text
window
└─ wb-root (hexpand/vexpand)
   ├─ wb-top / wb-tabs / wb-toolbar / helpRevealer   fixed chrome
   ├─ overlay (vexpand)
   │  └─ stack (hexpand/vexpand)
   │     ├─ wb-inv-body (hexpand/vexpand)
   │     │  ├─ left (vexpand) -> tree Scroll (vscroll AUTOMATIC)
   │     │  └─ rightPane Scroll (h NEVER / v AUTOMATIC, hexpand/vexpand)
   │     │     └─ right wb-manager-inner -> inspector / drawing manager
   │     └─ notice
   ├─ drawerRevealer (reveal_child:false; SLIDE_UP) -> drawer -> capped Scroll
   └─ footer
```

## Evidence

Baseline: `main` at `d2fb03b` (clean, `v0.18.6`), worktree
`.worktrees/REQ-027/`, branch `ticket/REQ-027-workbench-scroll-fill`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create REQ-027 workbench-scroll-fill` | exit 0; `worktree=.worktrees/REQ-027/`, `branch=ticket/REQ-027-workbench-scroll-fill` |
| baseline | `git log --oneline -1` | `d2fb03b` |
| planning commit | `git show --stat e005722` | ticket + INDEX only, 2 files |
| implementation commit | `git show --stat 93e29f7` | 5 files, +182/-23 |
| root cause | live GTK log while the old tree was running | `Gtk-CRITICAL ... gtk_box_append: assertion 'gtk_widget_get_parent (child) == NULL' failed` (duplicate body parent) |
| structural test | `node --test tests/app-contract.test.mjs` | `✔ the workbench fills the window and scrolls the right pane and drawer`; `tests 22 / pass 22 / fail 0` |
| gates | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make gates` | exit 0; tests pass; fixtures `25 / 25 PASS`; conformance `22` pass; drift `all checks passed`; `bundle OK: build/ags-icme.js (2553168 bytes)`; `typecheck OK: 0 errors in the ags-icme tree` |
| stock CI | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make ci` | exit 0; tests pass; fixtures `25 / 25 PASS`; conformance `22` pass; drift `all checks passed` |
| live window | `bash scripts/live-window-check.sh --restart` | `PASS: live window registered, presented and answering` (request show `ok` in 30ms, no window/rejection/source failures) |
| live layout (hidden drawer) | `ags run` from the worktree + `grim /tmp/opencode/icme-final.png` | tree and inspector fill the body to the footer; no empty middle; drawer has zero height |
| live layout (open drawer) | temporary demo run with the revealer open + `grim /tmp/opencode/icme-drawer-open.png` | drawer sits above the footer, body keeps ~400px of height, diff scrolls inside the capped panel |
| release | `git rev-parse v0.18.7` / `git rev-parse v0.18.7^{commit}` | tag object `8d750de966217b337deced44adc92ad5800c0054`; commit `93e29f78a279168ac8a6138f3e2e4b992900bd3c` |
| pushed | `git push origin main` + `git push origin v0.18.7` + `git ls-remote origin refs/heads/main refs/tags/v0.18.7` | main `d2fb03b..feeaa95`; tag `[new tag] v0.18.7`; remote main `feeaa95ac7e5e450d9dfc622e19ee29695f8488c`, remote tag `8d750de966217b337deced44adc92ad5800c0054` |

`make gates` needs `CONTRACTS_ROOT` and `AGS_PLATFORM_DEV` inside a worktree
(the Makefile defaults resolve under `.worktrees/`); this is the documented
local override, not a code change.

## Deferred

- The composition pin `icme: v0.18.7` belongs to `dotfiles-v3`
  (`dotfiles/provisioning/apps.yaml`); this ticket's scope is the `ags-icme`
  repo only, so the parent composition session applies the pin. The release
  tag itself is immutable here.
- The drawer cap is a fixed maximum (`DRAWER_MAX_HEIGHT = 240`, ~30% of the
  800px default). GTK4 has no percentage max-height; a non-default very short
  window would make the cap a larger share, but it still cannot exceed the
  panel's own natural height and never a fixed pane height.
