// Read/persist the owner's edit-target choice.
//
// The authoritative file is `$XDG_STATE_HOME/ags-icme/target.json`. State is
// durable across app tag updates and sits outside every installed unit. The
// old `$XDG_CONFIG_HOME/ags-icme/target.json` is read once for migration and
// only when it is a real file in a real, user-writable directory: on the
// installed composition the config dir is a symlink to the immutable unit, so
// it must never be treated as config and never be written.
//
// All filesystem access goes through `TargetStoreIo`; `lib/inputs.ts` supplies
// the GLib/Gio adapter and plain node supplies an in-memory one in the tests.

import {
  legacyTargetDir,
  legacyTargetPath,
  parseSavedTarget,
  serializeSavedTarget,
  stateTargetDir,
  stateTargetPath,
  type SavedTarget,
} from "./targets.ts";

export interface TargetStoreIo {
  exists(path: string): boolean;
  /** A regular file (symlinks are rejected separately by the store). */
  isFile(path: string): boolean;
  isDir(path: string): boolean;
  isSymlink(path: string): boolean;
  /** True only for a directory this user can write into. */
  isWritableDir(path: string): boolean;
  /** File contents, or null when unreadable/missing. */
  readText(path: string): string | null;
  /** Write the whole file; false when the write did not succeed. */
  writeText(path: string, text: string): boolean;
  /** Create a directory and its parents (best effort; the write verifies it). */
  mkdirp(path: string): void;
}

export interface TargetStorePaths {
  stateDir: string;
  statePath: string;
  legacyDir: string;
  legacyPath: string;
}

export function targetStorePaths(stateHome: string, configHome: string): TargetStorePaths {
  return {
    stateDir: stateTargetDir(stateHome),
    statePath: stateTargetPath(stateHome),
    legacyDir: legacyTargetDir(configHome),
    legacyPath: legacyTargetPath(configHome),
  };
}

interface StateFileRead {
  present: boolean;
  target: SavedTarget | null;
}

/**
 * The saved-target store. `load()` prefers the state file and may migrate a
 * legacy config file; `save()` writes only the state path and verifies it.
 */
export class TargetStore {
  private readonly io: TargetStoreIo;
  private readonly paths: TargetStorePaths;

  constructor(io: TargetStoreIo, paths: TargetStorePaths) {
    this.io = io;
    this.paths = paths;
  }

  /** The saved choice, or null when nothing valid is saved. */
  load(): SavedTarget | null {
    const state = this.readState();
    if (state.present) return state.target;

    const legacy = this.readMigratableLegacy();
    if (legacy === null) return null;

    // Best effort: a failed migration still lets this session use the legacy
    // choice; the next explicit save (or relaunch) retries the state write.
    try {
      this.write(legacy);
    } catch {
      // Keep the legacy choice for this session rather than dropping it.
    }
    return legacy;
  }

  /** Persist the choice. Throws when the write cannot be verified. */
  save(target: SavedTarget): void {
    this.write(target);
  }

  /**
   * A legacy file is migratable only when both it and its directory are real
   * (not symlinks), the file is regular, and the directory is user-writable.
   * This deliberately rejects `~/.config/ags-icme -> <install>/config/ags-icme`.
   */
  legacyIsMigratable(): boolean {
    const { legacyDir, legacyPath } = this.paths;
    return (
      this.io.exists(legacyPath) &&
      !this.io.isSymlink(legacyPath) &&
      this.io.isFile(legacyPath) &&
      this.io.exists(legacyDir) &&
      !this.io.isSymlink(legacyDir) &&
      this.io.isDir(legacyDir) &&
      this.io.isWritableDir(legacyDir)
    );
  }

  private readState(): StateFileRead {
    if (!this.io.exists(this.paths.statePath)) {
      return { present: false, target: null };
    }
    return {
      present: true,
      target: parseSavedTarget(this.io.readText(this.paths.statePath)),
    };
  }

  private readMigratableLegacy(): SavedTarget | null {
    if (!this.legacyIsMigratable()) return null;
    return parseSavedTarget(this.io.readText(this.paths.legacyPath));
  }

  private write(target: SavedTarget): void {
    const { stateDir, statePath } = this.paths;
    this.io.mkdirp(stateDir);
    const text = serializeSavedTarget(target);
    if (!this.io.writeText(statePath, text)) {
      throw new Error(`could not write ${statePath}`);
    }
    if (this.io.readText(statePath) !== text) {
      throw new Error(`could not verify ${statePath}`);
    }
  }
}
