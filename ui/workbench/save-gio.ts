// GJS write executor for the workbench save (design D5: the GUI shells out,
// Python owns YAML).
//
// Every staged row is a pinned itr verb since itr v0.4.0 (surface style
// selections since v0.5.0):
//   - a new category       -> `itr manifest add-group`   (surface + serves)
//   - a style on the axis   -> `itr manifest add-style`
//   - a surface style pick  -> `itr manifest set-surface-style`
//                              (`--style`, or `--unset` for the default)
//   - a style-art / import  -> template file + `itr manifest add-variant`
//                              (--state, --style, --mapping)
//   - a delete              -> `itr manifest delete-variant` (its guard --
//                              a variant named by bar_mappings.states -- refuses
//                              and leaves the file byte-identical)
//   - a placeholder pin     -> `itr mapping set` (unchanged)
//
// The plan is ordered by the engine (groups -> styles -> surface styles ->
// template files -> variant rows -> pins -> deletes), so every intermediate
// file is a valid manifest: a bare category between add-group and its first
// add-variant is the documented intermediate, and set-surface-style runs only
// after the style it selects is declared. The loop runs the plan as written and
// stops at the first refusal, so a guard error surfaces with the itr text
// attached.

import GLib from "gi://GLib?version=2.0";
import {
  manifestAddGroup,
  manifestAddStyle,
  manifestAddVariant,
  manifestDeleteVariant,
  manifestSetSurfaceStyle,
  mappingSet,
  templateSetPlaceholder,
} from "../../lib/itr.ts";
import { publishIcmeSaved } from "../../lib/icme-saved-gio.ts";
import type { SavePlan, SaveWriter } from "../../lib/workbench/engine.ts";

export interface WorkbenchWriteContext {
  iconsYaml: string;
  templateDir: string;
}

function ensureParent(path: string): void {
  GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
}

/** Build the save executor for the current edit target. */
export function createWorkbenchWriter(context: WorkbenchWriteContext): SaveWriter {
  return {
    async apply(plan: SavePlan): Promise<void> {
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
          case "template": {
            const path = GLib.build_filenamev([
              context.templateDir,
              ...write.templateRel.split("/"),
            ]);
            ensureParent(path);
            if (!GLib.file_set_contents(path, write.svg)) {
              throw new Error(`could not write template ${path}`);
            }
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
          case "placeholder": {
            const path = GLib.build_filenamev([
              context.templateDir,
              ...write.templateRel.split("/"),
            ]);
            if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
              throw new Error(`template does not exist: ${path}`);
            }
            for (const shapeId of write.shapeIds) {
              await templateSetPlaceholder(path, shapeId, write.token);
            }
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
      }

      // The existing pipeline: the runtime is listening for icme.saved and
      // regenerates the artifacts, then apps refresh.
      publishIcmeSaved(context.iconsYaml);
    },
  };
}
