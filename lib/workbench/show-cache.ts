// The mapping-show cache: one key per (target, manifest mtime, defaults mtime).
//
// The open path used to spawn `itr mapping show` on every show refresh and
// wait ~0.8 s before the first inventory tree could paint. The key makes both caches safe:
//   - the in-memory cache serves repeated refreshes (appearance refresh, a
//     window re-open in the same process) without a subprocess;
//   - the XDG disk cache serves the NEXT process start, so the inventory paints
//     from the last good show while the warm refresh runs in the background.
//
// Pure: no gi://*, no ags/* imports, so plain node runs it (see tests).

/** How long an in-memory result is served without a warm refresh. */
export const SHOW_CACHE_TTL_MS = 5 * 60_000;

export interface ShowCacheInputs {
  iconsYaml: string;
  templateRoot: string;
  iconsMtime: number | null;
  defaultsMtime: number | null;
}

/**
 * A stable identity for the inputs the show depends on. Any target, manifest
 * or vocabulary change yields a miss; mtimes are the file system's truth.
 */
export function showCacheKey(inputs: ShowCacheInputs): string {
  return JSON.stringify([
    inputs.iconsYaml,
    inputs.templateRoot,
    inputs.iconsMtime,
    inputs.defaultsMtime,
  ]);
}

interface Entry<T> {
  key: string;
  value: T;
  at: number;
}

/** Small TTL cache with explicit invalidation (the writer calls it on save). */
export class MemoryShowCache<T> {
  private entry: Entry<T> | null = null;

  get(key: string, now: number, ttl = SHOW_CACHE_TTL_MS): T | null {
    if (this.entry === null) return null;
    if (this.entry.key !== key) return null;
    if (now - this.entry.at > ttl) return null;
    return this.entry.value;
  }

  set(key: string, value: T, now: number): void {
    this.entry = { key, value, at: now };
  }

  clear(): void {
    this.entry = null;
  }
}
