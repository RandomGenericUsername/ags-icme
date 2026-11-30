---
id: BUG-002
title: "The `ags request` reply can be cancelled by a stale Gtk tick id"
kind: bug
status: done
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-002/
branch: ticket/BUG-002-request-reply-source-id
severity: high
repro: "ags run -d ~/.config/ags-icme --log-file /tmp/icme.log; timeout 2 ags request hide -i icon-color-mapping-editor; timeout 2 ags request show -i icon-color-mapping-editor; tail -n 5 /tmp/icme.log"
observed: "Both requests exit 124 (no reply); the log prints `GLib-CRITICAL **: Source ID N was not found when attempting to remove it`, and a subsequent `busctl --user call io.Astal.icon-color-mapping-editor /io/Astal/Application io.Astal.Application Request as 1 show` also hangs."
expected: "`hide` and `show` each return `ok` within 100 ms; no GLib-CRITICAL is logged; `show` maps/focuses the one `icon-color-mapping-editor-window`."
---

# The `ags request` surface wedges after a window unmap

## Repro

```sh
ags run -d ~/.config/ags-icme --log-file /tmp/icme.log &
sleep 3
timeout 2 ags request hide -i icon-color-mapping-editor
timeout 2 ags request show -i icon-color-mapping-editor
tail -n 5 /tmp/icme.log
```

## Observed (v0.11.0)

- `hide` and `show` both exit 124. The app log names a GLib source that was
  already gone:

  ```text
  (gjs:PID): GLib-CRITICAL **: 13:35:43.267: Source ID 269 was not found when attempting to remove it
  ```

- After that, every implemented `io.Astal.Application` method (`Request`,
  `ToggleWindow`, `Inspector`) hangs, while `Introspect` still answers. The
  provisioned launcher then walks its 8 s `ags request` timeout and retries,
  which is the owner's "several presses" symptom.

## Expected

- `hide`/`show`/`toggle` answer `ok` in well under 100 ms.
- No `GLib-CRITICAL` from a normal hide/show cycle.
- `show`/`toggle` present and focus the one window.

## Diagnosis correction

The instance name is not the root cause and the Astal request surface is not
missing:

- `ags request` calls `io.Astal.Application.Request` at the fixed path
  `/io/Astal/Application` (`/usr/share/ags/js/lib/app/dbus.ts:20`,
  `.../lib/app/dbus.ts:44`). v0.11.0 exports that path and interface:
  `busctl --user introspect io.Astal.icon-color-mapping-editor /io/Astal/Application`
  lists `io.Astal.Application.Request`.
- A fresh v0.11.0 instance whose `instanceName` is the hyphenated probe
  `icme-test` answers `ags request show -i icme-test` with `ok` in 13 ms, so a
  hyphen in the instance name is not the trigger. The `/io/Astal/ags` path in
  the report is Gtk's `org.freedesktop.Application` object, not an
  `org.astal.ags` request interface; the bar also serves the request method at
  `/io/Astal/Application`.

## Root cause

`ui/workbench/Canvas.ts:216` cancelled the Gtk tick callback returned by
`overlay.add_tick_callback` with `GLib.source_remove(tickId)` in the widget's
`unmap` handler. A Gtk tick callback id is not a GLib source id, and GTK
already removes the tick source on unmap. The stale integer can be recycled by
the next live source — in this path the `GLib.idle_add` that flushes the
`ags request` reply (`app.tsx:94`). `GLib.source_remove` then deletes the reply
source (or logs "Source ID N was not found"), so the caller never receives
`ok` and the launcher retries.

## Fix notes

- Cancel the tick callback with `overlay.remove_tick_callback(tickId)`.
- Keep the one-slot `requestHandler` dispatch and the one-idle-turn reply
  flush; no request semantics change.
- Regression gate: `tests/app-contract.test.mjs` forbids
  `GLib.source_remove(tickId)` in `ui/workbench/Canvas.ts` and pins the idle
  reply flush; `tests/requests.mjs` pins hide-then-show answering `ok`.

## Acceptance

- [x] `hide` then `show` answer `ok` quickly and the log has no GLib-CRITICAL.
- [x] Three consecutive `ags request toggle` calls each answer `ok` <100 ms
  and leave the one window visible/focused.
- [x] `make gates` is green on the ticket branch.
- [x] Immutable annotated tag v0.11.1 after the fix; v0.11.0 never moved.

## Implementation

- `ui/workbench/Canvas.ts:216-224` — unmap now calls
  `overlay.remove_tick_callback(tickId)`; the old
  `GLib.source_remove(tickId)` is gone.
- `tests/app-contract.test.mjs` — new conformance cases: the request reply
  keeps its one-idle-turn flush; the canvas must use
  `remove_tick_callback` and never `GLib.source_remove(tickId)`.
- `tests/requests.mjs` — hide-then-show both answer `ok`.
- Implementation commit: `b47c792` on
  `ticket/BUG-002-request-reply-source-id`.

## Live verification (tagged artifact, v0.11.1)

Ran the tagged tree (`git archive HEAD` into a scratch dir, platform v1.4.1,
`ags run -d <dir>`), then:

```text
show    rc=0    17ms out=ok | mapped 281,164 1358x800
toggle  rc=0    14ms out=ok | mapped 281,164 1358x800
toggle  rc=0    13ms out=ok | mapped 281,164 1358x800
toggle  rc=0    12ms out=ok | mapped 281,164 1358x800
hide    rc=0    12ms out=ok | (no layer: hidden)
show    rc=0    13ms out=ok | mapped 281,164 1358x800
busctl Request show rc=0 10ms -> s "ok"
```

- `busctl --user tree io.Astal.icon-color-mapping-editor` shows
  `/io/Astal/Application` (the request object) and
  `/io/Astal/icon_color_mapping_editor` (Gtk's application object).
- `busctl --user introspect ... /io/Astal/Application` lists
  `io.Astal.Application.Request method as -> s`.
- The app log after the show/toggle/hide cycle is empty except the
  pre-existing Gdk frame-timings warning: **no GLib-CRITICAL**.
- Focus note: `window.present()` is called on every show/toggle, but Hyprland
  does not report `gtk4-layer-shell` surfaces through `activewindow`, and GTK's
  `is-active` stays false under `Astal.Keymode.ON_DEMAND` (focus is granted on
  a pointer click). Visibility and presentation are measured; compositor
  focus for a layer surface is outside the request path. Tried EXCLUSIVE
  transiently on a scratch copy: still not reported active, so no shipped
  change was made.

## A/B reproduction

A scratch copy of the same tree with only `GLib.source_remove(tickId)`
restored: `show` returned `ok` in 14 ms, then `hide` exited 124 after 3005 ms
and `show` after it exited 124 after 3006 ms. With
`remove_tick_callback`, the same sequence answers `ok` in 12–13 ms.
