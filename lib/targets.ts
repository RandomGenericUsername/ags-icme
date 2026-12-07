// Pure target-path model for the editor's two explicit input targets.
//
// `installed` is the seeded spine copy under the user data dir; `repo` is a
// `dotfiles-assets` checkout (or, for backward compatibility, the legacy
// dotfiles-v3 composition root). Paths here are plain strings — the GJS/Gio
// detection seams live in `inputs.ts`, not in this module, so plain node can
// type-strip and run it directly (see tests).
//
// The owner's saved choice (`$XDG_STATE_HOME/ags-icme/target.json`) is a
// `SavedTarget`: `{ kind: "repo", root }` or `{ kind: "spine" }`. The saved
// choice wins over detection; see `chooseTarget`. State (not config) is
// deliberate: the installed app config dir is a symlink to the immutable unit,
// so a config write would land in the tag and vanish on the next deploy.

export type EditTarget = "installed" | "repo";

export type SavedTarget = { kind: "repo"; root: string } | { kind: "spine" };

/** Where the session target came from: saved choice, detection, or the spine. */
export type TargetSource = "saved" | "detected" | "spine";

export interface TargetPaths {
  templateRoot: string;
  iconsYaml: string;
}

/** A detected repo checkout: its asset paths and the root the footer names. */
export interface DetectedRepo {
  paths: TargetPaths;
  root: string;
}

export interface TargetChoice {
  target: EditTarget;
  repo: TargetPaths | null;
  /** The repo checkout root (null when the target is the installed spine). */
  repoRoot: string | null;
  source: TargetSource;
}

/** Normalize a root + path segments into an absolute-ish path with single slashes. */
function joinPath(root: string, ...parts: string[]): string {
  const joined = [root, ...parts].join("/");
  const absolute = joined.startsWith("/");
  const normalized = joined.split("/").filter((segment) => segment.length > 0).join("/");
  return absolute ? `/${normalized}` : normalized;
}

/** One root spelling for persistence + display (no trailing slash). */
export function normalizeRoot(root: string): string {
  const trimmed = root.trim();
  if (trimmed === "/") return trimmed;
  return trimmed.replace(/\/+$/, "");
}

export function installedPaths(spineHome: string): TargetPaths {
  return {
    templateRoot: joinPath(spineHome, "icon-templates"),
    iconsYaml: joinPath(spineHome, "icon-mappings", "icons.yaml"),
  };
}

export function repoPaths(assetsRoot: string): TargetPaths {
  return {
    templateRoot: joinPath(assetsRoot, "icons", "templates"),
    iconsYaml: joinPath(assetsRoot, "icons", "mappings", "icons.yaml"),
  };
}

export function legacyRepoPaths(compositionRoot: string): TargetPaths {
  return {
    templateRoot: joinPath(compositionRoot, "dotfiles", "assets", "icon-templates"),
    iconsYaml: joinPath(
      compositionRoot,
      "dotfiles",
      "config",
      "icon-template-color-scheme-mappings",
      "icons.yaml",
    ),
  };
}

export function preferredTarget(repo: TargetPaths | null): EditTarget {
  return repo !== null ? "repo" : "installed";
}

// ---------------------------------------------------------------------------
// Saved target paths (state, with a legacy config read)
// ---------------------------------------------------------------------------

const TARGET_FILE = "target.json";
const APP_STATE_DIR = "ags-icme";

/** `$XDG_STATE_HOME/ags-icme` — durable user state, outside every app unit. */
export function stateTargetDir(stateHome: string): string {
  return joinPath(stateHome, APP_STATE_DIR);
}

/** `$XDG_STATE_HOME/ags-icme/target.json` — the one authoritative save path. */
export function stateTargetPath(stateHome: string): string {
  return joinPath(stateHome, APP_STATE_DIR, TARGET_FILE);
}

/** The legacy `$XDG_CONFIG_HOME/ags-icme` directory (migration read only). */
export function legacyTargetDir(configHome: string): string {
  return joinPath(configHome, APP_STATE_DIR);
}

/** The legacy `$XDG_CONFIG_HOME/ags-icme/target.json` (migration read only). */
export function legacyTargetPath(configHome: string): string {
  return joinPath(configHome, APP_STATE_DIR, TARGET_FILE);
}

// ---------------------------------------------------------------------------
// Saved target (persisted choice)
// ---------------------------------------------------------------------------

/**
 * Parse `target.json`. A malformed or unknown shape is null, so the caller
 * falls back to detection instead of trusting a partial file. A repo entry
 * without a non-empty root is refused for the same reason.
 */
export function parseSavedTarget(text: string | null): SavedTarget | null {
  if (text === null) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (record.kind === "spine") return { kind: "spine" };
  if (record.kind === "repo" && typeof record.root === "string") {
    const root = normalizeRoot(record.root);
    if (root !== "") return { kind: "repo", root };
  }
  return null;
}

/** Serialize the saved choice deterministically (pretty JSON + newline). */
export function serializeSavedTarget(target: SavedTarget): string {
  const body =
    target.kind === "repo"
      ? { kind: "repo", root: normalizeRoot(target.root) }
      : { kind: "spine" };
  return `${JSON.stringify(body, null, 2)}\n`;
}

/** The repo root a saved target names, or null for the spine. */
export function savedRepoRoot(target: SavedTarget | null): string | null {
  return target !== null && target.kind === "repo" ? target.root : null;
}

// ---------------------------------------------------------------------------
// Repo-root validation
// ---------------------------------------------------------------------------

/** Filesystem probes the caller supplies (pure seam for node tests). */
export interface RepoRootProbe {
  file(path: string): boolean;
  dir(path: string): boolean;
}

/**
 * A choosable assets repo root contains both authored files the bench needs:
 * `icons/mappings/icons.yaml` (a file) and `icons/templates` (a directory).
 * A folder missing either is refused instead of silently saving elsewhere.
 */
export function isAssetsRepoRoot(root: string, probe: RepoRootProbe): boolean {
  if (typeof root !== "string" || normalizeRoot(root) === "") return false;
  const paths = repoPaths(root);
  return probe.file(paths.iconsYaml) && probe.dir(paths.templateRoot);
}

// ---------------------------------------------------------------------------
// Resolution precedence
// ---------------------------------------------------------------------------

/**
 * Resolve the session target. The owner's saved choice wins:
 *   1. saved `spine`               -> the installed spine;
 *   2. saved `repo` (valid root)   -> that checkout;
 *   3. saved `repo` (invalid root) -> fall through to detection;
 *   4. detection                   -> the detected checkout;
 *   5. nothing detected            -> the installed spine.
 */
export function chooseTarget(args: {
  saved: SavedTarget | null;
  detected: DetectedRepo | null;
  savedRepoValid: boolean;
}): TargetChoice {
  const { saved, detected, savedRepoValid } = args;
  if (saved !== null) {
    if (saved.kind === "spine") {
      return { target: "installed", repo: null, repoRoot: null, source: "saved" };
    }
    if (savedRepoValid) {
      return {
        target: "repo",
        repo: repoPaths(saved.root),
        repoRoot: saved.root,
        source: "saved",
      };
    }
  }
  if (detected !== null) {
    return {
      target: "repo",
      repo: detected.paths,
      repoRoot: detected.root,
      source: "detected",
    };
  }
  return { target: "installed", repo: null, repoRoot: null, source: "spine" };
}
