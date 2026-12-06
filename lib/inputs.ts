// Input resolution for the editor session.
//
// The editor has two explicit, independent targets:
//   - installed: the seeded spine under the user data dir
//       templateRoot = <spineHome>/icon-templates
//       iconsYaml    = <spineHome>/icon-mappings/icons.yaml
//   - repo: a dotfiles-assets checkout (the current layout) or the legacy
//     dotfiles-v3 composition root, whichever is detected:
//       assets: <root>/icons/templates, <root>/icons/mappings/icons.yaml
//       legacy: <root>/dotfiles/assets/icon-templates,
//               <root>/dotfiles/config/icon-template-color-scheme-mappings/icons.yaml
//
// The owner's saved choice at `$XDG_CONFIG_HOME/ags-icme/target.json` wins over
// detection (`chooseTarget`): saved -> detection -> spine. The repo target is
// preferred for a fresh session when a checkout is detectable; otherwise the
// installed spine is used. The palette is the platform Theme provider (never a
// path read here).
//
// ICME_TEMPLATE_ROOT / ICME_ICONS_YAML are backward-compatible overrides for
// the repo target only — installed always points at the real spine.

import GLib from "gi://GLib?version=2.0";
import Gio from "gi://Gio?version=2.0";

import {
  chooseTarget,
  installedPaths,
  isAssetsRepoRoot,
  legacyRepoPaths,
  normalizeRoot,
  parseSavedTarget,
  repoPaths,
  serializeSavedTarget,
  type DetectedRepo,
  type EditTarget,
  type SavedTarget,
  type TargetPaths,
  type TargetSource,
} from "./targets.ts";

export type { EditTarget, SavedTarget, TargetPaths, TargetSource } from "./targets.ts";

export interface EditorInputs {
  templateRoot: string;
  iconsYaml: string;
}

export interface EditorTargets {
  installed: TargetPaths;
  repo: TargetPaths | null;
  /** The checkout root the footer names (null for the installed spine). */
  repoRoot: string | null;
  /** default choice for a fresh editor session */
  defaultTarget: EditTarget;
  /** Where defaultTarget came from (saved choice, detection or the spine). */
  source: TargetSource;
}

const REPO_MANIFEST = "icons/mappings/icons.yaml";
const LEGACY_MANIFEST = "dotfiles/config/icon-template-color-scheme-mappings/icons.yaml";
const CONFIG_FILE = "target.json";

function spineHome(): string {
  return `${GLib.get_user_data_dir()}/dotfiles`;
}

function exists(path: string): boolean {
  return GLib.file_test(path, GLib.FileTest.EXISTS);
}

/** True when a path lives under the install spine (not a repo checkout). */
export function isSpinePath(path: string): boolean {
  return path === spineHome() || path.startsWith(`${spineHome()}/`);
}

/**
 * Detect a repo checkout, first valid win:
 *   1. DOTFILES_DEV_INPUTS_ROOT
 *   2. ICME_REPO_ROOT (backward compatibility)
 *   3. cwd ancestor walk (assets layout)
 *   4. sibling <dirname(cwd)>/dotfiles-assets
 *   5. sibling legacy <dirname(cwd)>/dotfiles-v3
 * Hints 1-2 accept either the assets layout or a legacy composition root.
 */
function detectRepo(): DetectedRepo | null {
  for (const hint of [
    GLib.getenv("DOTFILES_DEV_INPUTS_ROOT"),
    GLib.getenv("ICME_REPO_ROOT"),
  ]) {
    if (!hint) continue;
    const root = normalizeRoot(hint);
    if (exists(`${root}/${REPO_MANIFEST}`)) return { paths: repoPaths(root), root };
    if (exists(`${root}/${LEGACY_MANIFEST}`)) return { paths: legacyRepoPaths(root), root };
  }

  const cwd = GLib.get_current_dir();
  let dir = cwd;
  for (;;) {
    if (exists(`${dir}/${REPO_MANIFEST}`)) return { paths: repoPaths(dir), root: dir };
    const parent = GLib.path_get_dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  const parentDir = GLib.path_get_dirname(cwd);
  const assetsSibling = `${parentDir}/dotfiles-assets`;
  if (exists(`${assetsSibling}/${REPO_MANIFEST}`)) {
    return { paths: repoPaths(assetsSibling), root: assetsSibling };
  }

  const legacySibling = `${parentDir}/dotfiles-v3`;
  if (exists(`${legacySibling}/${LEGACY_MANIFEST}`)) {
    return { paths: legacyRepoPaths(legacySibling), root: legacySibling };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Persisted edit target ($XDG_CONFIG_HOME/ags-icme/target.json)
// ---------------------------------------------------------------------------

/** The saved-target file path (XDG config convention, one config dir). */
export function targetSettingsPath(): string {
  const configHome = GLib.get_user_config_dir().replace(/\/+$/, "");
  return `${configHome}/ags-icme/${CONFIG_FILE}`;
}

/** Read the owner's saved choice; malformed/missing is null (fall back). */
export function readSavedTarget(): SavedTarget | null {
  try {
    const [ok, bytes] = GLib.file_get_contents(targetSettingsPath());
    if (!ok) return null;
    return parseSavedTarget(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

/** Persist the owner's choice. Throws when the file cannot be written. */
export function writeSavedTarget(target: SavedTarget): void {
  const path = targetSettingsPath();
  GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
  if (!GLib.file_set_contents(path, serializeSavedTarget(target))) {
    throw new Error(`could not write ${path}`);
  }
}

/** A directory is a choosable assets repo when both authored files exist. */
export function isValidRepoRoot(root: string): boolean {
  return isAssetsRepoRoot(root, {
    file: (path) => GLib.file_test(path, GLib.FileTest.EXISTS),
    dir: (path) => GLib.file_test(path, GLib.FileTest.IS_DIR),
  });
}

/** Resolve the installed and repo targets for this session. */
export function resolveTargets(): EditorTargets {
  const installed = installedPaths(spineHome());
  const saved = readSavedTarget();
  const choice = chooseTarget({
    saved,
    detected: detectRepo(),
    savedRepoValid: saved !== null && saved.kind === "repo" && isValidRepoRoot(saved.root),
  });
  const repo =
    choice.repo === null
      ? null
      : {
          templateRoot: GLib.getenv("ICME_TEMPLATE_ROOT") ?? choice.repo.templateRoot,
          iconsYaml: GLib.getenv("ICME_ICONS_YAML") ?? choice.repo.iconsYaml,
        };
  return {
    installed,
    repo,
    repoRoot: choice.repoRoot,
    defaultTarget: choice.target,
    source: choice.source,
  };
}

/** Inputs for an explicit target; falls back to installed when repo is absent. */
export function resolveInputs(
  target: EditTarget,
  targets: EditorTargets = resolveTargets(),
): EditorInputs {
  if (target === "repo" && targets.repo !== null) return { ...targets.repo };
  return { ...targets.installed };
}

/** Vocabulary file resolved alongside the manifest (mirrors the CLI). */
export function defaultsPathFor(iconsYaml: string): string {
  return `${GLib.path_get_dirname(iconsYaml)}/defaults.yaml`;
}

/** The corpus's declared role vocabulary, beside the manifest. */
export function vocabularyPathFor(iconsYaml: string): string {
  return `${GLib.path_get_dirname(iconsYaml)}/vocabulary.json`;
}

/** mtime seconds of a file, or null when it cannot be read. */
export function mtimeOf(path: string): number | null {
  try {
    const info = Gio.File.new_for_path(path).query_info(
      "time::modified",
      Gio.FileQueryInfoFlags.NONE,
      null,
    );
    return info.get_modification_date_time()?.to_unix() ?? null;
  } catch {
    return null;
  }
}
