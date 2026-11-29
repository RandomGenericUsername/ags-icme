// GJS write executor for the workbench save (design D5: the GUI shells out,
// Python owns YAML).
//
// What the pinned itr CLI can express today:
//   - variant placeholder pins -> `itr mapping set --variant` (family-typed);
//   - imported art             -> the template file + `itr mapping register`.
//
// What it cannot express yet: `icons.yaml` rows for a style switch, a created
// style, a style-art variant, a new category or a deletion. Those are the
// schema_major 2 manifest writer (itr slice 2/3). This executor rejects them
// BEFORE writing anything, so a save is all-or-nothing and staging survives.

import GLib from "gi://GLib?version=2.0";
import { manifestRegister, mappingSet } from "../../lib/itr.ts";
import { publishIcmeSaved } from "../../lib/icme-saved-gio.ts";
import type { SavePlan, SaveWriter } from "../../lib/workbench/engine.ts";

export interface WorkbenchWriteContext {
  iconsYaml: string;
  templateDir: string;
}

export class UnsupportedRowError extends Error {
  readonly groups: string[];

  constructor(groups: string[]) {
    super(
      `the pinned itr CLI has no manifest verb for: ${groups.join(", ")} ` +
        "(style / category / delete rows land with the schema_major 2 writer) - nothing was written",
    );
    this.name = "UnsupportedRowError";
    this.groups = groups;
  }
}

function ensureParent(path: string): void {
  GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
}

/** Build the save executor for the current edit target. */
export function createWorkbenchWriter(context: WorkbenchWriteContext): SaveWriter {
  return {
    async apply(plan: SavePlan): Promise<void> {
      const rows = plan.writes.filter((write) => write.kind === "row");
      if (rows.length > 0) {
        throw new UnsupportedRowError([...new Set(rows.map((row) => row.group))]);
      }

      for (const write of plan.writes) {
        if (write.kind !== "template") continue;
        const path = GLib.build_filenamev([
          context.templateDir,
          write.group,
          ...(write.style !== undefined ? [write.style] : []),
          `${write.variant}.svg`,
        ]);
        ensureParent(path);
        if (!GLib.file_set_contents(path, write.svg)) {
          throw new Error(`could not write template ${path}`);
        }
      }

      for (const write of plan.writes) {
        if (write.kind !== "register") continue;
        await manifestRegister({
          manifestYaml: context.iconsYaml,
          group: write.group,
          variant: write.variant,
          template: GLib.build_filenamev([context.templateDir, write.templateRel]),
          output: GLib.build_filenamev([context.templateDir, write.outputRel]),
        });
      }

      for (const write of plan.writes) {
        if (write.kind !== "pin") continue;
        await mappingSet({
          iconsYaml: context.iconsYaml,
          group: write.group,
          variant: write.variant,
          placeholder: write.token,
          token: write.value,
          templateDir: context.templateDir,
        });
      }

      // The existing pipeline: the runtime is listening for icme.saved and
      // regenerates the artifacts, then apps refresh.
      publishIcmeSaved(context.iconsYaml);
    },
  };
}
