// GJS write executor for the workbench save (design D5: the GUI shells out,
// Python owns YAML).
//
// Every staged row is a pinned itr verb since itr v0.4.0 (surface style
// selections since v0.5.0):
//   - a new category       -> `itr manifest add-group`   (surface + serves)
//   - a style on the axis   -> `itr manifest add-style`
//   - a surface style pick  -> `itr manifest set-surface-style`
//                              (`--style`, or `--unset` for the default)
//   - a new row             -> `itr manifest add-variant`
//                              (--state, --style, --mapping)
//   - a delete              -> `itr manifest delete-variant` (its guard --
//                              a variant named by bar_mappings.states -- refuses
//                              and leaves the file byte-identical)
//   - a placeholder pin     -> `itr mapping set` (variant, or group when the
//                              chosen scope is Whole group: `--icon` only)
//   - a computed unpin      -> `itr mapping unset` (variant, or group when the
//                              chosen scope is Whole group; itr v0.6.1)
//
// The engine orders the plan so the verbs that can refuse run BEFORE any
// template file is overwritten (groups -> styles -> surface styles -> variant
// rows -> deletes -> template files -> placeholders -> pins). This executor
// applies that order as written and reports each completed step, so a refusal
// names exactly what landed and staging stays intact for a retry.
//
// Template writes are atomic: `<file>.tmp` (Gio replace_contents) with a
// `<file>.bak` of the previous bytes, never a truncate-in-place.

import GLib from "gi://GLib?version=2.0";
import Gio from "gi://Gio?version=2.0";
import {
  manifestAddGroup,
  manifestAddStyle,
  manifestAddVariant,
  manifestDeleteVariant,
  manifestSetCategoryStyle,
  manifestSetDefaultStyle,
  manifestSetSurfaceStyle,
  manifestSubstitutionSet,
  manifestSubstitutionUnset,
  mappingSet,
  mappingUnset,
  templateSetPlaceholder,
} from "../../lib/itr.ts";
import { publishIcmeSaved } from "../../lib/icme-saved-gio.ts";
import { isWellFormedSvg } from "../../lib/svg.ts";
import { isContained } from "../../lib/workbench/save-plan.ts";
import type {
  SavePlan,
  SaveReport,
  SaveStep,
  SaveWriter,
  WriteInstruction,
} from "../../lib/workbench/engine.ts";

export interface WorkbenchMirror {
  /** The installed spine's `icons.yaml` (runtime watcher reads this). */
  iconsYaml: string;
  /** The installed spine's template root. */
  templateRoot: string;
}

export interface WorkbenchWriteContext {
  iconsYaml: string;
  templateDir: string;
  /**
   * When the edit target is a repo checkout, mirror every changed corpus file
   * here so the runtime watcher sees the change live. Best-effort: a mirror
   * failure is reported, never fatal.
   */
  mirror?: WorkbenchMirror;
}

function ensureParent(path: string): void {
  GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
}

/** One atomic write (Gio replace_contents is write-temp + rename). */
function atomicWrite(path: string, contents: string): void {
  ensureParent(path);
  const file = Gio.File.new_for_path(path);
  const bytes = new TextEncoder().encode(contents);
  const [ok] = file.replace_contents(
    bytes,
    null,
    false,
    Gio.FileCreateFlags.REPLACE_DESTINATION,
    null,
  );
  if (!ok) {
    throw new Error(
      `could not write ${path}: the atomic rename failed; the previous file is unchanged`,
    );
  }
}

/** Keep `<file>.bak` of the previous bytes before a template edit. */
function backupFile(path: string): void {
  if (!GLib.file_test(path, GLib.FileTest.EXISTS)) return;
  const [ok, bytes] = GLib.file_get_contents(path);
  if (!ok) throw new Error(`could not read ${path} for the .bak backup`);
  const backup = `${path}.bak`;
  const file = Gio.File.new_for_path(backup);
  ensureParent(backup);
  const [written] = file.replace_contents(
    bytes,
    null,
    false,
    Gio.FileCreateFlags.REPLACE_DESTINATION,
    null,
  );
  if (!written) throw new Error(`could not write the backup ${backup}`);
}

function templatePath(context: WorkbenchWriteContext, rel: string): string {
  if (!isContained(context.templateDir, rel)) {
    throw new Error(`refusing template path outside the template root: ${rel}`);
  }
  return GLib.build_filenamev([context.templateDir, ...rel.split("/")]);
}

function stepLabel(write: WriteInstruction): string {
  switch (write.kind) {
    case "group":
      return write.group;
    case "style":
      return `${write.group}/${write.style}`;
    case "surfaceStyle":
      return `${write.group}[${write.surface}]=${write.style}`;
    case "surfaceStyleUnset":
      return `${write.group}[${write.surface}]=<default>`;
    case "defaultStyle":
      return `${write.group}[default]=${write.style}`;
    case "categoryStyle":
      return `${write.group}[${write.category}]=${write.style}`;
    case "categoryStyleUnset":
      return `${write.group}[${write.category}]=<default>`;
    case "substitution":
      return `${write.group}[${write.cell}]=${write.target}`;
    case "substitutionUnset":
      return `${write.group}[${write.cell}]=<default>`;
    case "template":
      return write.templateRel;
    case "variant":
      return `${write.group}/${write.variant}`;
    case "pin":
      return `${write.group}/${write.variant}/${write.token}`;
    case "groupPin":
      return `${write.group}/${write.token}`;
    case "stylePin":
      return `${write.group}/${write.style}/${write.token}`;
    case "stylePinUnset":
      return `${write.group}/${write.style}/${write.token} (unset)`;
    case "pinUnset":
      return `${write.group}/${write.variant}/${write.token} (unset)`;
    case "groupPinUnset":
      return `${write.group}/${write.token} (unset)`;
    case "placeholder":
      return `${write.group}/${write.variant}/${write.token}${write.attr === undefined ? "" : `@${write.attr}`}`;
    case "delete":
      return `${write.group}/${write.variant}`;
    default: {
      const exhaustive: never = write;
      return JSON.stringify(exhaustive);
    }
  }
}

/** Build the save executor for the current edit target. */
export function createWorkbenchWriter(context: WorkbenchWriteContext): SaveWriter {
  return {
    async apply(plan: SavePlan, onStep?: (step: SaveStep) => void): Promise<SaveReport> {
      const touchedTemplates = new Set<string>();
      let index = 0;
      for (const write of plan.writes) {
        switch (write.kind) {
          case "group":
            await manifestAddGroup({
              iconsYaml: context.iconsYaml,
              group: write.group,
              surface: write.surface,
              serves: write.serves,
            });
            break;
          case "style":
            await manifestAddStyle({
              iconsYaml: context.iconsYaml,
              group: write.group,
              style: write.style,
            });
            break;
          case "surfaceStyle":
            await manifestSetSurfaceStyle({
              iconsYaml: context.iconsYaml,
              group: write.group,
              surface: write.surface,
              style: write.style,
            });
            break;
          case "surfaceStyleUnset":
            await manifestSetSurfaceStyle({
              iconsYaml: context.iconsYaml,
              group: write.group,
              surface: write.surface,
              unset: true,
            });
            break;
          case "defaultStyle":
            await manifestSetDefaultStyle({
              iconsYaml: context.iconsYaml,
              group: write.group,
              style: write.style,
            });
            break;
          case "categoryStyle":
            await manifestSetCategoryStyle({
              iconsYaml: context.iconsYaml,
              group: write.group,
              category: write.category,
              style: write.style,
            });
            break;
          case "categoryStyleUnset":
            await manifestSetCategoryStyle({
              iconsYaml: context.iconsYaml,
              group: write.group,
              category: write.category,
              unset: true,
            });
            break;
          case "substitution":
            await manifestSubstitutionSet({
              iconsYaml: context.iconsYaml,
              group: write.group,
              cell: write.cell,
              target: write.target,
            });
            break;
          case "substitutionUnset":
            await manifestSubstitutionUnset({
              iconsYaml: context.iconsYaml,
              group: write.group,
              cell: write.cell,
            });
            break;
          case "template": {
            const path = templatePath(context, write.templateRel);
            backupFile(path);
            atomicWrite(path, write.svg);
            touchedTemplates.add(write.templateRel);
            break;
          }
          case "variant":
            await manifestAddVariant({
              iconsYaml: context.iconsYaml,
              group: write.group,
              variant: write.variant,
              template: write.templateRel,
              output: write.outputRel,
              state: write.state,
              style: write.style,
              mapping: write.mappings,
            });
            break;
          case "pin":
            await mappingSet({
              iconsYaml: context.iconsYaml,
              group: write.group,
              variant: write.variant,
              placeholder: write.token,
              token: write.value,
              templateDir: context.templateDir,
            });
            break;
          case "groupPin":
            await mappingSet({
              iconsYaml: context.iconsYaml,
              group: write.group,
              placeholder: write.token,
              token: write.value,
              templateDir: context.templateDir,
            });
            break;
          case "stylePin":
            await mappingSet({
              iconsYaml: context.iconsYaml,
              group: write.group,
              style: write.style,
              placeholder: write.token,
              token: write.value,
              templateDir: context.templateDir,
            });
            break;
          case "stylePinUnset":
            await mappingUnset({
              iconsYaml: context.iconsYaml,
              group: write.group,
              style: write.style,
              placeholder: write.token,
            });
            break;
          case "pinUnset":
            await mappingUnset({
              iconsYaml: context.iconsYaml,
              group: write.group,
              variant: write.variant,
              placeholder: write.token,
            });
            break;
          case "groupPinUnset":
            await mappingUnset({
              iconsYaml: context.iconsYaml,
              group: write.group,
              placeholder: write.token,
            });
            break;
          case "placeholder": {
            const path = templatePath(context, write.templateRel);
            if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
              throw new Error(`template does not exist: ${path}`);
            }
            backupFile(path);
            for (const shapeId of write.shapeIds) {
              await templateSetPlaceholder(path, shapeId, write.token, write.attr);
            }
            const [ok, bytes] = GLib.file_get_contents(path);
            const edited = ok ? new TextDecoder().decode(bytes) : "";
            if (!isWellFormedSvg(edited)) {
              throw new Error(
                `template ${path} is not well-formed after the placeholder edit; ` +
                  `restore ${path}.bak before retrying`,
              );
            }
            touchedTemplates.add(write.templateRel);
            break;
          }
          case "delete":
            await manifestDeleteVariant({
              iconsYaml: context.iconsYaml,
              group: write.group,
              variant: write.variant,
            });
            break;
          default: {
            const exhaustive: never = write;
            throw new Error(`unknown write instruction: ${JSON.stringify(exhaustive)}`);
          }
        }
        onStep?.({ index, kind: write.kind, label: stepLabel(write) });
        index += 1;
      }

      // Repo first, then the spine mirror: same bytes, so the runtime watcher
      // sees the live change. A mirror failure is reported, never rolled back.
      const warnings: string[] = [];
      if (context.mirror !== undefined) {
        try {
          for (const rel of touchedTemplates) {
            const source = templatePath(context, rel);
            const [ok, bytes] = GLib.file_get_contents(source);
            if (!ok) throw new Error(`cannot read ${source} for the spine mirror`);
            atomicWrite(
              GLib.build_filenamev([context.mirror.templateRoot, ...rel.split("/")]),
              new TextDecoder().decode(bytes),
            );
          }
          const [ok, icons] = GLib.file_get_contents(context.iconsYaml);
          if (!ok) throw new Error(`cannot read ${context.iconsYaml} for the spine mirror`);
          atomicWrite(context.mirror.iconsYaml, new TextDecoder().decode(icons));
        } catch (error) {
          warnings.push(
            `spine mirror failed (the repo checkout is written): ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }

      // The existing pipeline: the runtime is listening for icme.saved and
      // regenerates the artifacts, then apps refresh.
      publishIcmeSaved(context.iconsYaml);
      return { warnings };
    },
  };
}
