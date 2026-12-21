// Typed wrapper around `itr mapping …` for the editor GUI.
//
// The GUI shells out to the CLI (see design D5): Python owns YAML in both
// directions and the GUI stays a pure view. All functions raise ItrError on
// CLI failure with the stderr text attached.

import { execAsync } from "ags/process";

import {
  manifestAddGroupArgv,
  manifestAddStyleArgv,
  manifestAddVariantArgv,
  manifestDeleteVariantArgv,
  manifestSetCategoryStyleArgv,
  manifestSetDefaultStyleArgv,
  manifestSetSurfaceStyleArgv,
  manifestSubstitutionSetArgv,
  manifestSubstitutionUnsetArgv,
  mappingSetArgv,
  mappingUnsetArgv,
  templateSetPlaceholderArgv,
  type ManifestCategoryStyleArgs,
  type ManifestDefaultStyleArgs,
  type ManifestDeleteArgs,
  type ManifestGroupArgs,
  type ManifestStyleArgs,
  type ManifestSubstitutionArgs,
  type ManifestSurfaceStyleArgs,
  type ManifestVariantArgs,
  type MappingUnsetArgs,
  type TemplatePlaceholderAttr,
  type TemplateSetPlaceholderArgs,
} from "./workbench/manifest-verbs.ts";


export type MappingOrigin = "vocabulary" | "group" | "style" | "variant";

export interface MappingEntry {
  placeholder: string;
  token: string;
  origin: MappingOrigin;
}

export interface VariantMappingView {
  variant: string;
  template_path: string;
  svg_body: string;
  mappings: MappingEntry[];
}

export interface GroupMappingView {
  group: string;
  variants: VariantMappingView[];
}

export interface MappingShow {
  groups: GroupMappingView[];
  palette: Record<string, string>;
  missing_tokens: string[];
  shadows: Record<string, string[]>;
}

export interface MappingSetResult {
  group: string;
  variant: string | null;
  placeholder: string;
  token: string;
  dry_run: boolean;
  diff: string;
}

export interface MappingSetDefaultResult {
  placeholder: string;
  token: string;
  dry_run: boolean;
  diff: string;
  shadows: string[];
}

export interface TemplateShape {
  id: number;
  tag: string;
  paint_attr: "fill" | "stroke";
  placeholder: string | null;
  literal: string | null;
}

export interface TemplateAnalyzeResult {
  path: string;
  mode: "templated" | "bare";
  shapes: TemplateShape[];
}

export interface TemplateScanEntry {
  path: string;
  mode: "templated" | "bare";
}

export function templateScan(root: string): Promise<TemplateScanEntry[]> {
  return runJson<{ templates: TemplateScanEntry[] }>(["template", "scan", root]).then(
    (payload) => payload.templates,
  );
}

export interface RegisterResult {
  group: string;
  variant: string;
}

export class ItrError extends Error {
  readonly argv: string[];
  constructor(argv: string[], message: string) {
    super(`itr ${argv.join(" ")} failed: ${message}`);
    this.name = "ItrError";
    this.argv = argv;
  }
}

async function runJson<T>(argv: string[]): Promise<T> {
  let stdout: string;
  try {
    stdout = await execAsync(["itr", "--output-format", "json", ...argv]);
  } catch (error) {
    throw new ItrError(argv, String(error));
  }
  try {
    return JSON.parse(stdout) as T;
  } catch (error) {
    throw new ItrError(argv, `unparseable output: ${String(error)}`);
  }
}

export interface ShowArgs {
  iconsYaml: string;
  icon?: string;
  templateDir?: string;
}

export function mappingShow(args: ShowArgs): Promise<MappingShow> {
  const argv = ["mapping", "show", args.iconsYaml];
  if (args.icon !== undefined) argv.push("--icon", args.icon);
  if (args.templateDir !== undefined) argv.push("--template-dir", args.templateDir);
  return runJson<MappingShow>(argv);
}

export interface SetArgs {
  placeholder: string;
  token: string;
  unsafe?: boolean;
  dryRun?: boolean;
  withDiff?: boolean;
  templateDir?: string;
}

function setArgv(command: "set" | "set-default", target: string, args: SetArgs): string[] {
  const argv = ["mapping", command, target, "--placeholder", args.placeholder, "--token", args.token];
  if (args.unsafe === true) argv.push("--unsafe");
  if (args.dryRun === true) argv.push("--dry-run");
  if (args.withDiff === true) argv.push("--diff");
  if (args.templateDir !== undefined) argv.push("--template-dir", args.templateDir);
  return argv;
}

export interface SetGroupArgs extends SetArgs {
  iconsYaml: string;
  group: string;
  variant?: string;
  style?: string;
}

export function mappingSet(args: SetGroupArgs): Promise<MappingSetResult> {
  return runJson<MappingSetResult>(
    mappingSetArgv({
      iconsYaml: args.iconsYaml,
      group: args.group,
      ...(args.variant === undefined ? {} : { variant: args.variant }),
      ...(args.style === undefined ? {} : { style: args.style }),
      placeholder: args.placeholder,
      token: args.token,
      ...(args.unsafe === undefined ? {} : { unsafe: args.unsafe }),
      ...(args.dryRun === undefined ? {} : { dryRun: args.dryRun }),
      ...(args.withDiff === undefined ? {} : { withDiff: args.withDiff }),
      ...(args.templateDir === undefined ? {} : { templateDir: args.templateDir }),
    }),
  );
}

/** Remove a variant override or the group `color_mappings` entry (v0.6.1). */
export function mappingUnset(args: MappingUnsetArgs): Promise<void> {
  return runVerb(mappingUnsetArgv(args));
}

export interface SetDefaultArgs extends SetArgs {
  defaultsYaml: string;
  manifestYaml?: string;
}

export function mappingSetDefault(args: SetDefaultArgs): Promise<MappingSetDefaultResult> {
  const argv = setArgv("set-default", args.defaultsYaml, args);
  if (args.manifestYaml !== undefined) argv.push("--icons", args.manifestYaml);
  return runJson<MappingSetDefaultResult>(argv);
}

export function templateAnalyze(path: string): Promise<TemplateAnalyzeResult> {
  return runJson<TemplateAnalyzeResult>(["template", "analyze", path]);
}

export function templateSetPlaceholder(
  path: string,
  shapeId: number,
  name: string,
  attr?: TemplatePlaceholderAttr,
  value?: string,
): Promise<TemplateAnalyzeResult> {
  const args: TemplateSetPlaceholderArgs = {
    path,
    shapeId,
    name,
    ...(attr === undefined ? {} : { attr }),
    ...(value === undefined ? {} : { value }),
  };
  return runJson<TemplateAnalyzeResult>(templateSetPlaceholderArgv(args));
}

export interface RegisterArgs {
  manifestYaml: string;
  group: string;
  variant: string;
  template: string;
  output: string;
}

export function manifestRegister(args: RegisterArgs): Promise<RegisterResult> {
  return runJson<RegisterResult>([
    "mapping",
    "register",
    args.manifestYaml,
    "--group",
    args.group,
    "--variant",
    args.variant,
    "--template",
    args.template,
    "--output",
    args.output,
  ]);
}

// ---------------------------------------------------------------------------
// `itr manifest` row verbs (itr v0.4.0, schema_major 2 writer; the surface
// style selection is itr v0.5.0)
//
// D5: Python owns YAML. Every staged workbench row is one of these verbs; a
// refusal is a non-zero exit with the guard message on stderr and the file
// byte-identical, so the caller can leave staging intact and show the message.
// The argv builders live in the pure `lib/workbench/manifest-verbs.ts`; this
// module only executes them.
// ---------------------------------------------------------------------------

export {
  manifestAddGroupArgv,
  manifestAddStyleArgv,
  manifestAddVariantArgv,
  manifestDeleteVariantArgv,
  manifestSetCategoryStyleArgv,
  manifestSetDefaultStyleArgv,
  manifestSetSurfaceStyleArgv,
  manifestSubstitutionSetArgv,
  manifestSubstitutionUnsetArgv,
  mappingSetArgv,
  mappingUnsetArgv,
} from "./workbench/manifest-verbs.ts";
export type {
  ManifestDefaultStyleArgs,
  ManifestDeleteArgs,
  ManifestGroupArgs,
  ManifestStyleArgs,
  ManifestSurface,
  ManifestSurfaceStyleArgs,
  ManifestVariantArgs,
  MappingUnsetArgs,
} from "./workbench/manifest-verbs.ts";

/** Run a write verb; the CLI's stdout is a sentence, the guard text is stderr. */
async function runVerb(argv: string[]): Promise<void> {
  try {
    await execAsync(["itr", ...argv]);
  } catch (error) {
    throw new ItrError(argv, String(error));
  }
}

export function manifestAddGroup(args: ManifestGroupArgs): Promise<void> {
  return runVerb(manifestAddGroupArgv(args));
}

export function manifestAddStyle(args: ManifestStyleArgs): Promise<void> {
  return runVerb(manifestAddStyleArgv(args));
}

export function manifestAddVariant(args: ManifestVariantArgs): Promise<void> {
  return runVerb(manifestAddVariantArgv(args));
}

export function manifestDeleteVariant(args: ManifestDeleteArgs): Promise<void> {
  return runVerb(manifestDeleteVariantArgv(args));
}

/** Select (or `unset`) the style a surface renders: `surface_styles[surface]`. */
export function manifestSetSurfaceStyle(args: ManifestSurfaceStyleArgs): Promise<void> {
  return runVerb(manifestSetSurfaceStyleArgv(args));
}

/** Select (or `unset`) the style a consumer category renders. */
export function manifestSetCategoryStyle(args: ManifestCategoryStyleArgs): Promise<void> {
  return runVerb(manifestSetCategoryStyleArgv(args));
}

/** Select the icon's default drawing (schema_major 3). */
export function manifestSetDefaultStyle(args: ManifestDefaultStyleArgs): Promise<void> {
  return runVerb(manifestSetDefaultStyleArgv(args));
}

/** Answer a missing `<state>/<style>` cell explicitly. */
export function manifestSubstitutionSet(args: ManifestSubstitutionArgs): Promise<void> {
  return runVerb(manifestSubstitutionSetArgv(args));
}

/** Clear a substitution (the cell prefills the default drawing again). */
export function manifestSubstitutionUnset(args: ManifestSubstitutionArgs): Promise<void> {
  return runVerb(manifestSubstitutionUnsetArgv(args));
}
