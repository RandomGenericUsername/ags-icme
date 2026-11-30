// GJS-backed disk half of the mapping-show cache (see lib/workbench/show-cache.ts).
//
// The file is $XDG_CACHE_HOME/ags-icme/mapping-show.json: one entry keyed by
// the target + icons/defaults mtimes. A cache miss is not an error (first run,
// a corrupt/old file), and a write failure never blocks the open path.

import GLib from "gi://GLib?version=2.0";
import type { MappingShow } from "../../lib/itr.ts";

interface DiskEntry {
  key: string;
  at: number;
  show: MappingShow;
}

function cachePath(): string {
  return GLib.build_filenamev([GLib.get_user_cache_dir(), "ags-icme", "mapping-show.json"]);
}

function readText(path: string): string | null {
  try {
    const [ok, bytes] = GLib.file_get_contents(path);
    return ok ? new TextDecoder().decode(bytes) : null;
  } catch {
    return null;
  }
}

/** The last good show for `key`, or null on a miss/corrupt/old entry. */
export function readCachedShow(key: string): MappingShow | null {
  const text = readText(cachePath());
  if (text === null) return null;
  try {
    const entry = JSON.parse(text) as DiskEntry;
    if (entry.key !== key) return null;
    if (!Array.isArray(entry.show?.groups)) return null;
    return entry.show;
  } catch {
    return null;
  }
}

/** Replace the disk entry (atomic-enough: write temp, then rename). */
export function writeCachedShow(key: string, show: MappingShow): void {
  try {
    const path = cachePath();
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
    const tmp = `${path}.tmp`;
    if (!GLib.file_set_contents(tmp, JSON.stringify({ key, at: Date.now(), show }))) return;
    GLib.rename(tmp, path);
  } catch {
    // Cache is an optimization; never fail an open because of it.
  }
}

/** Invalidate both the file and a stale temp after a successful save. */
export function clearCachedShow(): void {
  try {
    const path = cachePath();
    if (GLib.file_test(path, GLib.FileTest.EXISTS)) GLib.unlink(path);
    const tmp = `${path}.tmp`;
    if (GLib.file_test(tmp, GLib.FileTest.EXISTS)) GLib.unlink(tmp);
  } catch {
    // best effort
  }
}
