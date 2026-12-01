// Pure save-plan primitives: the platform name grammar, template path
// containment, copy-on-write target resolution and the mtime guard.
//
// The engine owns the plan's content; this module owns the rules the plan must
// satisfy BEFORE the first byte is written. Keeping it pure lets plain node pin
// every rule (`tests/workbench-save.mjs`) without GIO.
//
// Name grammar: the real corpus (`dotfiles-assets` v1.1.0 `icons.yaml`) uses
// lowercase kebab names for every group, variant, state and style
// (`wifi-not-connected`, `battery-0-charging`, `power-menu`). The pinned itr
// validators accept the same shape. Anything else is refused here, so a path
// segment can never become `..`, `/`, an empty segment or an absolute path.

/** One group/variant/state/style name segment. */
export const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

/** One template path segment (dots are allowed in the final `*.svg` name). */
export const TEMPLATE_SEGMENT_RE = /^[a-z0-9][a-z0-9.-]*$/;

/** A variant `output:` is a bare file name. */
export const OUTPUT_RE = /^[a-z0-9][a-z0-9.-]*\.svg$/;

export function isValidName(value: unknown): boolean {
  return typeof value === "string" && NAME_RE.test(value);
}

/**
 * A template path is relative, forward-slash separated, every segment is a
 * legal corpus segment and the last one is `*.svg`. `..`, `.`, empty segments,
 * backslashes and absolute paths are refused.
 */
export function isSafeTemplateRel(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  if (value.startsWith("/") || value.includes("\\") || value.includes("\0")) return false;
  const parts = value.split("/");
  if (parts.length < 2) return false;
  if (!parts[parts.length - 1].endsWith(".svg")) return false;
  return parts.every((part) => part !== "." && part !== ".." && TEMPLATE_SEGMENT_RE.test(part));
}

/** True when `rel` (already safe) stays inside `root` after joining. */
export function isContained(root: string, rel: string): boolean {
  if (!isSafeTemplateRel(rel)) return false;
  const base = root.replace(/\/+$/, "");
  const joined = `${base}/${rel}`;
  // The path grammar forbids `..`, so a prefix check is sufficient and does
  // not need filesystem canonicalisation (which the pure suite cannot do).
  return joined.startsWith(`${base}/`);
}

export interface TemplateOwner {
  group: string;
  variant: string;
  templateRel: string;
}

export type TemplateDecision =
  | { kind: "in-place"; rel: string }
  | { kind: "copy"; rel: string }
  | { kind: "refuse"; reason: string };

function ownerKey(group: string, variant: string): string {
  return `${group}/${variant}`;
}

/** template rel -> `group/variant` rows that draw it, in corpus order. */
export function templateOwners(owners: ReadonlyArray<TemplateOwner>): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const owner of owners) {
    const list = index.get(owner.templateRel);
    if (list === undefined) index.set(owner.templateRel, [ownerKey(owner.group, owner.variant)]);
    else list.push(ownerKey(owner.group, owner.variant));
  }
  return index;
}

/** The non-shared canonical path for one edited row. */
export function canonicalTemplateRel(
  group: string,
  rowName: string,
  style: string | undefined,
): string {
  return style === undefined
    ? `${group}/${rowName}/icon.svg`
    : `${group}/${rowName}/${style}/icon.svg`;
}

/**
 * Decide where one row's art lands.
 *
 * - the requested path is not used by another row -> write it in place;
 * - it is shared -> copy-on-write to the row's canonical
 *   `<group>/<variant>/<style>/icon.svg`;
 * - the canonical path is shared too -> refuse with a named error.
 *
 * The caller supplies every row that will exist after the plan (the corpus
 * plus staged rows) and any template path this same plan already reserved.
 */
export function resolveTemplateTarget(args: {
  requestedRel: string;
  group: string;
  rowName: string;
  style?: string;
  owners: ReadonlyArray<TemplateOwner>;
  reserved?: ReadonlySet<string>;
}): TemplateDecision {
  if (!isSafeTemplateRel(args.requestedRel)) {
    return { kind: "refuse", reason: `unsafe template path '${args.requestedRel}'` };
  }
  const key = ownerKey(args.group, args.rowName);
  const users = (templateOwners(args.owners).get(args.requestedRel) ?? []).filter(
    (owner) => owner !== key,
  );
  if (users.length === 0) return { kind: "in-place", rel: args.requestedRel };
  const copyRel = canonicalTemplateRel(args.group, args.rowName, args.style);
  if (!isSafeTemplateRel(copyRel)) {
    return { kind: "refuse", reason: `unsafe copy-on-write path '${copyRel}'` };
  }
  const copyUsers = [
    ...(templateOwners(args.owners).get(copyRel) ?? []),
    ...(args.reserved?.has(copyRel) ? ["<this plan>"] : []),
  ].filter((owner) => owner !== key);
  if (copyUsers.length > 0) {
    return {
      kind: "refuse",
      reason:
        `shared template '${args.requestedRel}' is used by ${users.join(", ")} and the ` +
        `copy-on-write target '${copyRel}' is also shared`,
    };
  }
  return { kind: "copy", rel: copyRel };
}

// ---------------------------------------------------------------------------
// mtime guard
// ---------------------------------------------------------------------------

export interface MtimeSnapshot {
  iconsYaml: string;
  icons: number | null;
  templateRoot: string;
  /** template rel -> mtime seconds at load. */
  templates: Record<string, number | null>;
}

export function snapshotMtimes(
  iconsYaml: string,
  templateRoot: string,
  templateRels: Iterable<string>,
  mtimeOf: (path: string) => number | null,
): MtimeSnapshot {
  const templates: Record<string, number | null> = {};
  for (const rel of templateRels) {
    templates[rel] = mtimeOf(`${templateRoot.replace(/\/+$/, "")}/${rel}`);
  }
  return { iconsYaml, icons: mtimeOf(iconsYaml), templateRoot, templates };
}

/**
 * Paths whose mtime no longer matches the snapshot. An unreadable file has a
 * `null` mtime; a `null` in the snapshot therefore only matches an unreadable
 * file, so a deleted/created file is a change too.
 */
export function changedSince(
  snapshot: MtimeSnapshot,
  mtimeOf: (path: string) => number | null,
): string[] {
  const changed: string[] = [];
  if (mtimeOf(snapshot.iconsYaml) !== snapshot.icons) changed.push(snapshot.iconsYaml);
  const root = snapshot.templateRoot.replace(/\/+$/, "");
  for (const [rel, expected] of Object.entries(snapshot.templates)) {
    const path = `${root}/${rel}`;
    if (mtimeOf(path) !== expected) changed.push(path);
  }
  return changed;
}
