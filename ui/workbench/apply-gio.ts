// GJS binding for the live apply (REQ-021).
//
// The pure half (`lib/workbench/apply.ts`) validates the edited manifest and
// decides what to write/restart. This file owns only the desktop IO:
//
//   - the projection path from the platform helper
//     (`runtimeConsumerManifestPath`, `<XDG_DATA_HOME>/dotfiles/icon-consumers/
//     <id>.json`), never a hand-built path;
//   - the directory + atomic file write;
//   - `systemctl --user restart dotfiles-ags-bar` through one tiny exec helper.
//
// A failed restart is returned as a warning, never thrown: the projection is
// already written and the bar will read it on its next start.

import GLib from "gi://GLib?version=2.0";
import Gio from "gi://Gio?version=2.0";
import { runtimeConsumerManifestPath } from "ags-platform/adapters/consumer-runtime";
import type { ConsumerRegistry } from "ags-platform/ports/consumer-manifest";
import type { Corpus } from "../../lib/workbench/corpus.ts";
import {
  applyPreparedManifest,
  BAR_RESTART_COMMAND,
  type ApplyResult,
} from "../../lib/workbench/apply.ts";
import type { PreparedManifest } from "../../lib/workbench/manifests.ts";

function errorText(bytes: Uint8Array | null): string {
  if (bytes === null) return "";
  const text = new TextDecoder().decode(bytes).trim();
  return text === "" ? "" : `: ${text}`;
}

/** Run the one bar-restart command; report a non-zero exit or spawn failure. */
function restartBar(): { ok: true } | { ok: false; error: string } {
  try {
    const [spawned, , stderr, waitStatus] = GLib.spawn_command_line_sync(BAR_RESTART_COMMAND);
    if (!spawned) return { ok: false, error: "the command could not be started" };
    if (waitStatus !== 0) {
      return { ok: false, error: `exit ${waitStatus}${errorText(stderr)}` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function ensureParent(path: string): boolean {
  try {
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
    return true;
  } catch {
    return false;
  }
}

function writeFile(path: string, contents: string): boolean {
  try {
    const file = Gio.File.new_for_path(path);
    const [ok] = file.replace_contents(
      new TextEncoder().encode(contents),
      null,
      false,
      Gio.FileCreateFlags.REPLACE_DESTINATION,
      null,
    );
    return ok;
  } catch {
    return false;
  }
}

/** Apply one prepared edit to this app's runtime projection. */
export function applyToDesktop(
  consumerId: string,
  prepared: PreparedManifest,
  corpus: Corpus,
  registry?: ConsumerRegistry,
): ApplyResult {
  const path = runtimeConsumerManifestPath(consumerId);
  return applyPreparedManifest(
    consumerId,
    prepared,
    corpus,
    path,
    {
      ensureParent,
      writeFile,
      restartBar,
    },
    registry,
  );
}
