// The workbench's IconSource bridge (REQ-014).
//
// The platform kit draws a tagged `IconSource` (a file or a themed name); the
// engine owns the canvas truth as SVG BYTES (`engine.slotBytes`). Gdk loads SVG
// files through its own pixbuf loader, so the bridge writes each distinct byte
// string to a content-addressed file once and hands the kit a `file` source.
// The path changes with the bytes, so a style flip or a staged edit repaints
// instead of showing a stale image (Gtk.Image caches by file path).
//
// This is the only new I/O the canvas adds; the engine stays pure.

import GLib from "gi://GLib?version=2.0";
import type { IconSource } from "ags-platform/ports/icon-source";
import type { Workbench } from "../../lib/workbench/engine.ts";
import type { Slot } from "../../lib/workbench/layout.ts";

/** FNV-1a: a small deterministic content tag, sufficient for a cache filename. */
function contentTag(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function canvasCacheDir(): string {
  return GLib.build_filenamev([GLib.get_user_cache_dir(), "ags-icme", "canvas"]);
}

/** The kit source for one slot's current save-truth bytes (null = no art yet). */
export function slotIconSource(engine: Workbench, slot: Slot): IconSource | null {
  const bytes = engine.slotBytes(slot.id);
  if (!bytes.includes("<svg")) return null;
  const dir = canvasCacheDir();
  GLib.mkdir_with_parents(dir, 0o755);
  const path = GLib.build_filenamev([dir, `${slot.id}-${contentTag(bytes)}.svg`]);
  if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
    GLib.file_set_contents(path, bytes);
  }
  return { kind: "file", path };
}

/**
 * Resolve a kit slot address back to the engine's call site and its art. A
 * descriptor address with no matching slot is a bug, so it paints nothing and
 * the canvas stays honest instead of guessing another group.
 */
export function slotIconSourceAt(
  engine: Workbench,
  group: string,
  surface: string,
  stateKey: string,
): IconSource | null {
  const slot = engine.slots.find(
    (entry) => entry.group === group && entry.surface === surface && entry.stateKey === stateKey,
  );
  return slot === undefined ? null : slotIconSource(engine, slot);
}
