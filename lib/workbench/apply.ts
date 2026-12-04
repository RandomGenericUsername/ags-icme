// Live apply of a prepared edit (REQ-021).
//
// Prepare writes the AUTHORED edit to the app checkout (uncommitted). Apply
// additionally writes the validated manifest to the app's runtime projection,
// `<install>/icon-consumers/<id>.json` (via the platform path helper in the
// caller), so the running desktop can read it without an app rebuild:
//
//   - the bar is restart-mode: restart it and it reads the projection on start;
//   - an on-demand app reads the projection on its next launch.
//
// The projection is temporary by design: provisioning rewrites it from the
// repo-authored manifest. The UI says so; this module keeps the write and the
// restart side-effect-free and injectable so the node suites can pin both.
//
// Pure: no gi://*, no ags/* imports (the GLib/Gio binding lives in
// `ui/workbench/apply-gio.ts`).

import {
  lintConsumerManifest,
  lintConsumerNames,
  readConsumerManifest,
  type ConsumerManifest,
  type ConsumerRegistry,
} from "ags-platform/ports/consumer-manifest";
import type { Corpus } from "./corpus.ts";
import {
  APPLY_NEXT_LAUNCH_NOTE,
  APPLY_NOTE,
  APPLY_RESTART_FAILED_NOTE,
} from "./copy.ts";
import {
  iconGroupLookup,
  manifestDocument,
  registryWithHostOpenFlags,
  type PreparedManifest,
} from "./manifests.ts";

/** The consumer whose app must restart to re-read the projection. */
export const BAR_CONSUMER_ID = "bar";

/** The one restart command (pinned by the tests and the GJS executor). */
export const BAR_RESTART_COMMAND = "systemctl --user restart dotfiles-ags-bar";

export type ApplyMode = "restart" | "next-launch";

/** The bar restarts; every other app reads the projection on next launch. */
export function applyMode(consumerId: string): ApplyMode {
  return consumerId === BAR_CONSUMER_ID ? "restart" : "next-launch";
}

/** The runtime-projection writes/restart the apply owns. Injected for tests. */
export interface ApplyIo {
  /** Create the projection's parent directory; false when it cannot exist. */
  ensureParent(path: string): boolean;
  /** Write the JSON projection; false when the write is refused. */
  writeFile(path: string, contents: string): boolean;
  /** Restart the bar; a failure is reported, never thrown. */
  restartBar(): { ok: true } | { ok: false; error: string };
}

export interface ApplySuccess {
  ok: true;
  path: string;
  mode: ApplyMode;
  /** The plain-language boundary shown after the write. */
  note: string;
  /** Set when the bar restart failed; the file still applies on next start. */
  warning?: string;
}

export interface ApplyRefusal {
  ok: false;
  /** Named validation or write failures; nothing was written. */
  issues: string[];
}

export type ApplyResult = ApplySuccess | ApplyRefusal;

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Re-read the edited YAML with the platform reader and lint it against the
 * corpus. The named issues are exactly what `lintConsumerManifest` reports;
 * a malformed YAML or a mismatched id is refused the same way.
 */
export function validatePreparedManifest(
  consumerId: string,
  prepared: PreparedManifest,
  corpus: Corpus,
  registry?: ConsumerRegistry,
): { ok: true; manifest: ConsumerManifest } | ApplyRefusal {
  let manifest: ConsumerManifest;
  try {
    manifest = readConsumerManifest(manifestDocument(prepared.yaml));
  } catch (error) {
    return { ok: false, issues: [`${consumerId}: ${describe(error)}`] };
  }
  if (manifest.id !== consumerId) {
    return {
      ok: false,
      issues: [
        `${consumerId}: the edit declares consumer ${JSON.stringify(manifest.id)}, so it cannot be applied for this app`,
      ],
    };
  }
  const issues = [...lintConsumerManifest(manifest, iconGroupLookup(corpus))];
  if (registry !== undefined) {
    issues.push(...lintConsumerNames(manifest, registryWithHostOpenFlags(manifest, registry)));
  }
  if (issues.length > 0) {
    return {
      ok: false,
      issues: issues.map((issue) => `${issue.where}: ${issue.message}`),
    };
  }
  return { ok: true, manifest };
}

/**
 * Validate, then write the runtime projection. The caller supplies the
 * platform path (`runtimeConsumerManifestPath(id)`) and the IO; a refusal
 * writes nothing, a restart failure leaves the written file in place.
 */
export function applyPreparedManifest(
  consumerId: string,
  prepared: PreparedManifest,
  corpus: Corpus,
  path: string,
  io: ApplyIo,
  registry?: ConsumerRegistry,
): ApplyResult {
  const validated = validatePreparedManifest(consumerId, prepared, corpus, registry);
  if (!validated.ok) return validated;

  if (!io.ensureParent(path)) {
    return { ok: false, issues: [`could not create the folder for ${path}`] };
  }
  const json = `${JSON.stringify(validated.manifest, null, 2)}\n`;
  if (!io.writeFile(path, json)) {
    return { ok: false, issues: [`could not write ${path}`] };
  }

  const mode = applyMode(consumerId);
  if (mode === "next-launch") {
    return { ok: true, path, mode, note: APPLY_NEXT_LAUNCH_NOTE };
  }

  const restarted = io.restartBar();
  if (!restarted.ok) {
    return {
      ok: true,
      path,
      mode,
      note: APPLY_NOTE,
      warning: `${APPLY_RESTART_FAILED_NOTE} ${restarted.error}`,
    };
  }
  return { ok: true, path, mode, note: APPLY_NOTE };
}
