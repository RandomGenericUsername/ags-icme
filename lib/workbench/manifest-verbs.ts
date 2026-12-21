// Pure argv builders for the `itr manifest` row verbs (itr v0.4.0; the
// surface-style selection is itr v0.5.0).
//
// Kept free of `ags/process` so the node suites can pin the exact verb, flags
// and order the GJS executor uses (`ui/workbench/save-gio.ts`). `lib/itr.ts`
// re-exports these and adds the executor that shells out.
//
// D5: Python owns YAML. The GUI never writes a row itself; it names the verb.

export type ManifestSurface = "wallpaper" | "dark-glass" | "solid";

export interface ManifestGroupArgs {
  iconsYaml: string;
  group: string;
  surface: ManifestSurface;
  serves?: ReadonlyArray<ManifestSurface>;
  mapping?: Record<string, string>;
}

export interface ManifestStyleArgs {
  iconsYaml: string;
  group: string;
  style: string;
}

export interface ManifestVariantArgs {
  iconsYaml: string;
  group: string;
  variant: string;
  template: string;
  output: string;
  state?: string;
  style?: string;
  mapping?: Record<string, string>;
}

export interface ManifestDeleteArgs {
  iconsYaml: string;
  group: string;
  variant: string;
}

/**
 * `surface_styles[surface] = style` (itr v0.5.0). `unset` removes the entry
 * instead: an absent entry is the server default, `styles[0]`.
 */
export interface ManifestSurfaceStyleArgs {
  iconsYaml: string;
  group: string;
  surface: ManifestSurface;
  style?: string;
  unset?: boolean;
}

function mappingFlags(mapping: Record<string, string> | undefined): string[] {
  const flags: string[] = [];
  for (const [token, value] of Object.entries(mapping ?? {})) {
    flags.push("--mapping", `${token}=${value}`);
  }
  return flags;
}

export function manifestAddGroupArgv(args: ManifestGroupArgs): string[] {
  const argv = ["manifest", "add-group", args.iconsYaml, "--group", args.group, "--surface", args.surface];
  for (const surface of args.serves ?? []) argv.push("--serves", surface);
  argv.push(...mappingFlags(args.mapping));
  return argv;
}

export function manifestAddStyleArgv(args: ManifestStyleArgs): string[] {
  return ["manifest", "add-style", args.iconsYaml, "--group", args.group, "--style", args.style];
}

export function manifestAddVariantArgv(args: ManifestVariantArgs): string[] {
  const argv = [
    "manifest",
    "add-variant",
    args.iconsYaml,
    "--group",
    args.group,
    "--variant",
    args.variant,
    "--template",
    args.template,
    "--output",
    args.output,
  ];
  if (args.style !== undefined) argv.push("--style", args.style);
  if (args.state !== undefined) argv.push("--state", args.state);
  argv.push(...mappingFlags(args.mapping));
  return argv;
}

export function manifestDeleteVariantArgv(args: ManifestDeleteArgs): string[] {
  return ["manifest", "delete-variant", args.iconsYaml, "--group", args.group, "--variant", args.variant];
}

export interface ManifestDefaultStyleArgs {
  iconsYaml: string;
  group: string;
  style?: string;
  unset?: boolean;
}

/** `itr manifest set-default-style` (the icon's default drawing). */
export function manifestSetDefaultStyleArgv(args: ManifestDefaultStyleArgs): string[] {
  const argv = ["manifest", "set-default-style", args.iconsYaml, "--group", args.group];
  if (args.unset === true) argv.push("--unset");
  else if (args.style !== undefined) argv.push("--style", args.style);
  return argv;
}

export interface ManifestCategoryStyleArgs {
  iconsYaml: string;
  group: string;
  category: "bar" | "panel";
  style?: string;
  unset?: boolean;
}

/** `itr manifest set-category-style` (schema_major 3 where-it-draws). */
export function manifestSetCategoryStyleArgv(args: ManifestCategoryStyleArgs): string[] {
  const argv = [
    "manifest",
    "set-category-style",
    args.iconsYaml,
    "--group",
    args.group,
    "--category",
    args.category,
  ];
  if (args.unset === true) argv.push("--unset");
  else if (args.style !== undefined) argv.push("--style", args.style);
  return argv;
}

export interface ManifestSubstitutionArgs {
  iconsYaml: string;
  group: string;
  cell: string;
  target?: string;
  unset?: boolean;
}

/** `itr manifest substitution-set` (a missing cell's explicit answer). */
export function manifestSubstitutionSetArgv(args: ManifestSubstitutionArgs): string[] {
  const argv = [
    "manifest",
    "substitution-set",
    args.iconsYaml,
    "--group",
    args.group,
    "--cell",
    args.cell,
  ];
  if (args.target !== undefined) argv.push("--to", args.target);
  return argv;
}

/** `itr manifest substitution-unset` (back to the prefilled default). */
export function manifestSubstitutionUnsetArgv(args: ManifestSubstitutionArgs): string[] {
  return [
    "manifest",
    "substitution-unset",
    args.iconsYaml,
    "--group",
    args.group,
    "--cell",
    args.cell,
  ];
}

export function manifestSetSurfaceStyleArgv(args: ManifestSurfaceStyleArgs): string[] {
  const argv = [
    "manifest",
    "set-surface-style",
    args.iconsYaml,
    "--group",
    args.group,
    "--surface",
    args.surface,
  ];
  if (args.unset === true) argv.push("--unset");
  else if (args.style !== undefined) argv.push("--style", args.style);
  return argv;
}

/**
 * `itr mapping set` (REQ-026): one variant pin, or a group-scope pin when
 * `variant` is omitted (every style and state). Kept pure so the node suites
 * can pin the exact argv the GJS executor runs.
 */
export interface MappingSetArgs {
  iconsYaml: string;
  group: string;
  /** Omitted = group scope (`--icon` only, no `--variant`). */
  variant?: string;
  /** Style scope (`--style`, mutually exclusive with `--variant`). */
  style?: string;
  placeholder: string;
  token: string;
  unsafe?: boolean;
  dryRun?: boolean;
  withDiff?: boolean;
  templateDir?: string;
}

export function mappingSetArgv(args: MappingSetArgs): string[] {
  if (args.variant !== undefined && args.style !== undefined) {
    throw new Error("--style and --variant are mutually exclusive");
  }
  const argv = [
    "mapping",
    "set",
    args.iconsYaml,
    "--placeholder",
    args.placeholder,
    "--token",
    args.token,
  ];
  if (args.unsafe === true) argv.push("--unsafe");
  if (args.dryRun === true) argv.push("--dry-run");
  if (args.withDiff === true) argv.push("--diff");
  if (args.templateDir !== undefined) argv.push("--template-dir", args.templateDir);
  argv.push("--icon", args.group);
  if (args.style !== undefined) argv.push("--style", args.style);
  else if (args.variant !== undefined) argv.push("--variant", args.variant);
  return argv;
}

/**
 * `itr mapping unset` (itr v0.6.1, BUG-007): remove a variant override
 * (`--variant`) or the group `color_mappings` entry (no `--variant`). An
 * unknown entry is a named error; the GUI only stages a removal when a corpus
 * pin exists. Kept pure so the node suites pin the exact argv.
 */
export interface MappingUnsetArgs {
  iconsYaml: string;
  group: string;
  /** Omitted = group scope (`--icon` only, no `--variant`). */
  variant?: string;
  /** Style scope (`--style`, mutually exclusive with `--variant`). */
  style?: string;
  placeholder: string;
}

export function mappingUnsetArgv(args: MappingUnsetArgs): string[] {
  if (args.variant !== undefined && args.style !== undefined) {
    throw new Error("--style and --variant are mutually exclusive");
  }
  const argv = ["mapping", "unset", args.iconsYaml, "--icon", args.group];
  if (args.style !== undefined) argv.push("--style", args.style);
  else if (args.variant !== undefined) argv.push("--variant", args.variant);
  argv.push("--placeholder", args.placeholder);
  return argv;
}

/** The shape attributes `itr template set-placeholder` can author (v0.6.0). */
export type TemplatePlaceholderAttr =
  | "fill"
  | "stroke"
  | "fill-opacity"
  | "stroke-opacity"
  | "opacity";

export interface TemplateSetPlaceholderArgs {
  path: string;
  shapeId: number;
  /** `COLOR_*` / `OPACITY_*` (or any other name the art uses). */
  name: string;
  /** Explicit attribute; omitted keeps itr's inferred paint attribute. */
  attr?: TemplatePlaceholderAttr;
  /** A numeric opacity literal instead of a name (itr v0.6.0). */
  value?: string;
}

/**
 * `itr template set-placeholder` (itr v0.6.0). An OPACITY_* name is written
 * with `--attr fill-opacity|stroke-opacity|opacity`; the COLOR_* path stays
 * the inferred `fill`/`stroke` write with no `--attr`.
 */
export function templateSetPlaceholderArgv(args: TemplateSetPlaceholderArgs): string[] {
  const argv = [
    "template",
    "set-placeholder",
    args.path,
    "--shape",
    String(args.shapeId),
    "--name",
    args.name,
  ];
  if (args.attr !== undefined) argv.push("--attr", args.attr);
  if (args.value !== undefined) argv.push("--value", args.value);
  return argv;
}
