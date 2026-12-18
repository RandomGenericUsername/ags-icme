// Persistence plan for a Shows assignment: the authored consumer manifest is
// the permanent copy, while the validated projection under the installed spine
// is the tool-side mirror the bench reads back.
//
// The IO (GLib) lives in `ui/workbench/Bench.tsx`; this module only names the
// files and bytes so plain node can pin the write order and optional siblings.

import type { PreparedManifest } from "./manifests.ts";

export type ManifestWriteKind = "yaml" | "json" | "registry" | "projection";

export interface ManifestWrite {
  path: string;
  contents: string;
  kind: ManifestWriteKind;
}

export interface ManifestPersistenceArgs {
  /** The app checkout that owns the authored `icon-consumer.yaml`. */
  checkout: string;
  prepared: PreparedManifest;
  /** File-existence probe for the optional generated siblings. */
  exists: (path: string) => boolean;
  /** Where to mirror the YAML read by the bench projection directory. */
  projectionYamlPath?: string;
}

/** The projection's human YAML path (`<dataDir>/dotfiles/icon-consumers/<id>.yaml`). */
export function consumerProjectionYamlPath(dataDir: string, consumerId: string): string {
  const base = dataDir.replace(/\/+$/, "");
  return `${base}/dotfiles/icon-consumers/${consumerId}.yaml`;
}

/**
 * Files written for one prepared Shows edit, authored copy first:
 *   icon-consumer.yaml, optional icon-consumer.json, optional
 *   consumer-registry.json, then the projection YAML (if supplied).
 *
 * Writing the projection YAML refreshes the copy `readManifestFiles` prefers
 * over the installed tag, so a reload cannot keep showing the stale binding.
 */
export function manifestPersistenceWrites(args: ManifestPersistenceArgs): ManifestWrite[] {
  const base = args.checkout.replace(/\/+$/, "");
  const writes: ManifestWrite[] = [
    { path: `${base}/icon-consumer.yaml`, contents: args.prepared.yaml, kind: "yaml" },
  ];
  if (args.prepared.json !== undefined && args.exists(`${base}/icon-consumer.json`)) {
    writes.push({ path: `${base}/icon-consumer.json`, contents: args.prepared.json, kind: "json" });
  }
  if (
    args.prepared.registryJson !== undefined &&
    args.exists(`${base}/consumer-registry.json`)
  ) {
    writes.push({
      path: `${base}/consumer-registry.json`,
      contents: args.prepared.registryJson,
      kind: "registry",
    });
  }
  if (args.projectionYamlPath !== undefined) {
    writes.push({ path: args.projectionYamlPath, contents: args.prepared.yaml, kind: "projection" });
  }
  return writes;
}
