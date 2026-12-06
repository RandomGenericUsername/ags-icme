// Pure save routing: which files Save writes, and whether it can mirror.
//
// The durability rule (REQ-028):
//   - a repo target writes the authored checkout first and mirrors the same
//     bytes to the installed spine so the runtime watcher sees the live change;
//   - a spine target is the explicit, temporary target: it writes the spine
//     only (the executor's target) and carries the overwrite warning. It never
//     writes a repo checkout.
//
// Keeping this pure makes the route node-testable without GIO; the executor
// (`ui/workbench/save-gio.ts`) owns the actual repo-first/mirror writes.

import type { TargetPaths } from "../targets.ts";

export interface SaveMirror {
  iconsYaml: string;
  templateRoot: string;
}

export interface SaveRoute {
  /** Present for a repo target: mirror the repo bytes to the installed spine. */
  mirror?: SaveMirror;
  /** Present for a spine target: the edits are overwritten by provisioning. */
  warning?: string;
}

/** The spine target's existing warning (kept verbatim from v0.15). */
export const SPINE_TARGET_WARNING =
  "target is the installed spine: bootstrap rsyncs icon-mappings/icon-templates " +
  "with delete:true, so these edits will be overwritten on the next provision";

/**
 * Route one save. A repo target mirrors to the installed spine; a spine target
 * does not (the executor already writes the spine) and warns instead.
 */
export function resolveSaveRoute(args: {
  target: "repo" | "installed";
  installed: TargetPaths;
}): SaveRoute {
  if (args.target === "installed") return { warning: SPINE_TARGET_WARNING };
  return {
    mirror: {
      iconsYaml: args.installed.iconsYaml,
      templateRoot: args.installed.templateRoot,
    },
  };
}
