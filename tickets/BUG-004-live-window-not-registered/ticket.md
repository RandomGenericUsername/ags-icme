---
id: BUG-004
title: "The live editor window grows past the screen and never looks registered"
kind: bug
status: done
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-004/
branch: ticket/BUG-004-live-window-not-registered
tag: v0.12.1
severity: high
repro: "ags run -d ~/.config/ags-icme --log-file /tmp/icme.log & sleep 3; ags toggle icon-color-mapping-editor-window -i icon-color-mapping-editor; ags request show -i icon-color-mapping-editor; hyprctl layers | grep -A2 gtk4-layer-shell; grim -o eDP-1 /tmp/icme.png"
observed: "The layer-shell window is 1920x1125 at 0,2 (not the 1280x800 default), the footer is off-screen, and the screen looks exactly like the desktop: the descriptor canvas paints the live wallpaper and a mirrored bar. The user reads this as 'the window never opened'; an earlier instance's log also carries `no window registered with name \"icon-color-mapping-editor-window\"` from the launcher's `ags toggle` fallback."
expected: "The one window registers as `icon-color-mapping-editor-window`, is 1280x800 and visibly the editor (canvas + footer), renders the eleven-node bar descriptor from `$XDG_STATE_HOME/ags/bar-layout.json`, answers `ags request show|toggle` with `ok` in under 100 ms, and the live log has no window-registration, GLib source or promise-rejection errors."
---

# The live editor window grows past the screen and never looks registered

## Repro

```sh
ags run -d ~/.config/ags-icme --log-file /tmp/icme.log &
sleep 3
ags toggle icon-color-mapping-editor-window -i icon-color-mapping-editor
ags request show -i icon-color-mapping-editor
hyprctl layers
grim -o eDP-1 /tmp/icme.png
```

## Root cause

`Canvas.repaint()` is called from `WorkbenchView`'s construction
(`ui/workbench/Workbench.ts:399`, `loadCorpus()` -> `refreshAll()`). At that
point the window is not mapped and the canvas has no allocation, but
`repaint()` mounted the kit at `currentScale = 1`
(`ui/workbench/Canvas.ts:261-266` before the fix). `applyGeometry()` then set
`scene.set_size_request(1920, 1080)` and the wallpaper/bar requests to the full
`SCENE` size. The layer-shell window's natural size became
`1920x1080 + 45` footer = **1920x1125**, overriding the `default_width=1280` /
`default_height=800` props (`ui/EditorWindow.tsx:511-512`) and covering the
whole monitor (`xywh: 0 2 1920 1125`). The canvas is a desktop mirror
(wallpaper + descriptor bar), so the result is pixel-identical to the desktop
with the footer clipped off-screen: the editor looks like it never opened, and
`ags request show`/`ags toggle` appear to do nothing.

The `no window registered` CRITICAL in the supplied log comes from the AGS
`ToggleWindow` D-Bus method (`/usr/share/ags/js/lib/gtk4/app.ts:164-168`) when
the launcher falls back to `ags toggle` before `main()` has registered the
window: the bus name is claimed before `main()`, and a construction throw used
to leave a windowless bus owner. The `GLib-CRITICAL: Source ID ... was not found`
is the pre-v0.11.1 `GLib.source_remove(tickId)` bug (BUG-002); v0.12.0 already
calls `overlay.remove_tick_callback(tickId)` (`ui/workbench/Canvas.ts:283-289`),
and the current live run logs neither. The `Unhandled promise rejection` is
AGS's uncaught async `ToggleWindow` on that same windowless instance.

Moving the mount from construction to the map tick exposed a second live-path
defect: the kit's `DesktopNodeView` creates per-node reactive effects, and a
mount from the tick callback runs outside gnim's `createRoot`, so every mount
warned `Error: effects created outside a createRoot will never be disposed`.

## Fix

- `ui/workbench/Canvas.ts`
  - `currentScale` starts at `0` and `repaint()` only marks the canvas dirty;
    it never mounts before the overlay has a real allocation. The map tick
    computes the fit scale from the actual 1280x800 window and mounts there.
  - `applyLayout()` is idempotent while the fit scale is unchanged, so the
    frame tick no longer re-lays-out every frame.
  - The stage is `hexpand`/`vexpand` with `overflow: HIDDEN`; it fills its slot
    instead of driving the window's natural size.
  - The kit subtree mounts inside `createRoot`, and a remount disposes the
    previous root, so the per-node effects are owned and torn down.
- `ui/workbench/Workbench.ts`
  - the two long footer labels ellipsize (28/32 chars), so the footer's
    minimum width fits the 1280 default instead of widening the window to
    1316.
- `app.tsx`
  - `main()` registers the editor window FIRST, before `appearance.apply()`,
    and a construction failure logs and calls `app.quit()`: a windowless bus
    owner must not linger to answer `ToggleWindow`.
- `tests/app-contract.test.mjs` — new source invariants for the registration
  order/fail-closed path and the post-allocation, rooted mount.
- `scripts/live-window-check.sh` + `make live-window` — a LOCAL regression
  check that runs the real app and asserts: the window name is registered
  (`ags toggle` exits 0), `ags request show` returns `ok` in under 1 s, and the
  live log has no `no window registered`, unhandled rejection, `GLib-CRITICAL`
  or `Gjs-WARNING`.

## Acceptance

- [x] The window registers as `icon-color-mapping-editor-window` and
  `ags toggle` exits 0.
- [x] The live window is 1280x800 at (320,164), visibly the editor, with the
  footer on-screen.
- [x] The canvas renders the 11-node bar descriptor from
  `$XDG_STATE_HOME/ags/bar-layout.json` (workspaces, clock, media, audio,
  battery, bluetooth, network, btop, thunderbird, panel-opener, power).
- [x] `ags request show` and `toggle` return `ok` in <100 ms.
- [x] The live log is free of registration, GLib-source and rejection errors.
- [x] `make gates` is green; the fixtures stay 11/11.
- [x] Immutable annotated tag v0.12.1 after the fix; v0.12.0 is never moved.

## Live verification (v0.12.0 -> v0.12.1 branch)

`KEEP=1 bash scripts/live-window-check.sh --restart --log /tmp/opencode/live-window.log`:

```text
==> live-window: starting icon-color-mapping-editor from .../.worktrees/BUG-004
ok   live-window: icon-color-mapping-editor-window is registered (ags toggle succeeds)
ok   live-window: request show -> ok in 17ms
ok   live-window: request toggle -> ok
ok   live-window: log has no window/rejection/source failures
PASS: live window registered, presented and answering
```

Request timings on the running instance:

```text
request show                                            rc=0 out=ok 14ms
request toggle                                          rc=0 out=ok 11ms
ags toggle window                                       rc=0 out= 12ms
request hide                                            rc=0 out=ok 11ms
request show                                            rc=0 out=ok 14ms
ags toggle window                                       rc=0 out= 13ms
ags toggle window                                       rc=0 out= 14ms
```

Window geometry:

```text
Layer level 3 (overlay):
    Layer 55b6d00f0930: xywh: 320 164 1280 800, a: 1, namespace: gtk4-layer-shell, pid: 1570058
```

Screenshot: `/tmp/opencode/icme-v0121-live.png` (editor window with the
descriptor bar at the top and the `Icon Workbench` footer at the bottom);
pre-fix evidence `/tmp/opencode/v0120-live.png` (1920x1125, footer clipped).
The descriptor on this host has `bar entries: 11` (`workspaces`, `clock`,
`media`, `audio`, `icon battery`, `icon bluetooth`, `icon network`, `icon
btop`, `icon thunderbird`, `panel-opener settings`, `icon power`) and five
settings-panel rows.

## Gates

```text
CONTRACTS_ROOT=... make gates   -> exit 0
  fixtures                      -> 11 / 11 PASS
  conformance                   -> 21 pass / 0 fail
  drift                         -> all checks passed
  bundle                        -> OK: build/ags-icme.js (1868664 bytes)
  typecheck                     -> OK: 0 errors in the ags-icme tree
```

## Pin values (reported, not edited)

- Composition `dotfiles/provisioning/apps.yaml` icme pin: `v0.12.0`
  (unchanged here; the composition bump to `v0.12.1` belongs to `dotfiles-v3`).
- This repo's tuple remains `ags-platform` v1.5.0 / `contracts` v0.14.0.

## Deviations

1. The supplied `no window registered` evidence predates the v0.12.0 install
   (log mtime 13:51; the tag was installed at 14:58). The v0.12.0 live run
   registers the window; the regression reproduced here is the 1920x1125
   pre-map growth (the visual "never opened"). The registration hardening is
   still shipped because the bus-name/`main()` race is real and the launcher
   exercises it.
2. A true automated live test needs a Wayland session, so `make live-window`
   is LOCAL, not part of `make gates`/CI. The headless conformance invariants
   pin the same failure (registration order + post-allocation mount).
