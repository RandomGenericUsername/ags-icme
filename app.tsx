import app from "ags/gtk4/app";
import GLib from "gi://GLib?version=2.0";
import Gtk from "gi://Gtk?version=4.0";
import style from "./style.css";
// The shared platform desktop kit's presentational sheet (REQ-014). The canvas
// renders the real bar/panel through the kit; this is the kit's own styling,
// not a workbench copy.
import kitStyle from "ags-platform/kit/desktop/style.css";
// Appearance through the platform Generations v3 consumer (contracts v0.12.0):
// one composed provider for palette + skin + mode and one monitor on the single
// repointed `$XDG_STATE_HOME/dotfiles/current` hop. This replaces the split
// Theme + Skin pair and the v2 multi-pointer read.
import { createAppearance } from "ags-platform/adapters/appearance";
import {
  APPEARANCE_REFRESH_COMMAND,
  createAppearanceRefreshHandler,
} from "ags-platform/ports/appearance-refresh";
import { EditorWindow, WINDOW_NAME, refreshEditorPalette } from "./ui/EditorWindow";
import { handleEditorRequest } from "./lib/requests";

// This app's slice of the v3 appearance plane: the runtime-composed
// `current/manifest.json` + `current/appearance/ags-icme.css` (palette + skin +
// mode) behind the one `current` hop. The adapter owns the provider and its
// file monitor, so a generation change reloads from the monitor; the
// generation-bound request handler below is the runtime's direct trigger. A
// missing artifact is a no-op, leaving the bundled `style.css` glass fallback.
const appearance = createAppearance({ configDir: "ags-icme" });

/**
 * Register one top-level window with the application.
 *
 * gnim types a JSX element — what `EditorWindow(monitor, appearance)` returns —
 * as `JSX.Element`, which it declares as the base `GObject.Object`, while AGS's
 * `app.add_window` is typed to take a `Gtk.Window`. At runtime the object a JSX
 * root call returns IS the `Gtk.Window` the tree was rooted in, so the cast
 * states a runtime truth the compiler cannot see. Same helper as `bar/app.tsx`
 * and the other migrated apps.
 */
function addWindow(element: JSX.Element): void {
  app.add_window(element as Gtk.Window);
}

// The runtime is the only appearance-refresh trigger (AD-27, Generations v3).
// The platform helper installs the requested generation first, then runs the
// app-owned work: the editor's pending-preserving refresh. It answers
// `deferred` while a save is in progress and while a show refresh is already
// in flight, so staged edits, selection and loaded inputs survive every
// request. The helper owns the single generation-bound JSON response.
const appearanceRefresh = createAppearanceRefreshHandler(appearance, async () => {
  const result = await refreshEditorPalette();
  return result;
});

/** Present/focus the one editor window (the idempotent request surface). */
let presentAttempts = 0;
function showEditorWindow(): void {
  const window = app.get_window(WINDOW_NAME);
  if (!window) {
    // The bus name is claimed before main() creates the window. A request can
    // arrive in that window (cold start); nudge once the window exists instead
    // of answering "ok" and leaving the user with nothing on screen.
    if (presentAttempts >= 20) return;
    presentAttempts += 1;
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 25, () => {
      showEditorWindow();
      return GLib.SOURCE_REMOVE;
    });
    return;
  }
  presentAttempts = 0;
  window.set_visible(true);
  window.present();
}

function hideEditorWindow(): void {
  const window = app.get_window(WINDOW_NAME);
  if (window) window.set_visible(false);
}

app.start({
  css: `${kitStyle}\n${style}`,
  instanceName: "icon-color-mapping-editor",
  // One requestHandler slot: dispatch the fixed appearance-refresh command to
  // the platform helper; toggle/show present the window (never hide it), so a
  // second keypress during a slow cold start cannot close it.
  requestHandler(argv: string[], res: (response: string) => void) {
    try {
      if (argv[0] === APPEARANCE_REFRESH_COMMAND) {
        appearanceRefresh(argv, res);
        return;
      }
      handleEditorRequest(
        argv,
        (value) => {
          // Flush the D-Bus reply on the next loop turn: a cold-start request
          // can arrive while GTK is still mapping the window, and an inline
          // res() has been observed to leave the caller waiting (REQ-013).
          GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            res(value);
            return GLib.SOURCE_REMOVE;
          });
        },
        {
          show: showEditorWindow,
          hide: hideEditorWindow,
        },
      );
    } catch (error) {
      res(`error: ${String(error)}`);
    }
  },
  main() {
    // Register the one window FIRST. The AGS bus name is claimed before
    // `main()` runs, so a launcher's `ags toggle` can land in the gap between
    // registration and the first window. Adding the window before the
    // appearance work keeps that gap to the construction itself; a throw here
    // must never leave a bus-owning zombie that answers `ToggleWindow` with
    // "no window registered" (BUG-004), so the app quits instead.
    const monitor = app.get_monitors()[0];
    if (!monitor) {
      console.error("icme: no monitor - cannot create the editor window");
      app.quit();
      return;
    }
    try {
      addWindow(EditorWindow(monitor, appearance));
    } catch (error) {
      console.error("icme: editor window construction failed", error);
      app.quit();
      return;
    }
    // One apply installs the committed generation's composed palette + skin +
    // mode sheet. Missing artifacts are a no-op and an identical generation is
    // coalesced. It runs after the window exists so a slow/failed artifact
    // read can never keep the window off the bus.
    try {
      appearance.apply();
    } catch (error) {
      console.error("icme: appearance apply failed; using the bundled sheet", error);
    }
  },
});
