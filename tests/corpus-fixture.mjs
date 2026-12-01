// The corpus fixture: a byte snapshot of the authoring checkout's manifest.
//
// `tests/fixtures/corpus/icons.yaml` is `dotfiles-assets` v1.1.0
// `icons/mappings/icons.yaml` verbatim (23 groups / 132 rows), and
// `templates/` holds the template files for the canvas groups the fixtures
// exercise (volume, network, bluetooth, battery, microphone, power-menu).
//
// The engine corpus is built the same way the app builds it: structure from
// `readManifestRows`, art from an `itr mapping show`-shaped payload. Here the
// art is read from the snapshot directory instead of shelling out, so the node
// gates stay hermetic (no Python, no checkout).
//
// Set ICME_CORPUS_MANIFEST to a live `icons.yaml` to also parse that file and
// prove the reader agrees with the snapshot (see `tests/workbench.mjs`).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { artFromShow, buildCorpus } from "../lib/workbench/corpus.ts";
import { collectConsumerDeclarations } from "../lib/workbench/consumers.ts";
import { parseBarLayout, slotsFromBarLayout } from "../lib/workbench/descriptor.ts";
import { readManifestRows } from "../lib/workbench/manifest-read.ts";

export const FIXTURE_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "corpus");
export const SNAPSHOT_MANIFEST = path.join(FIXTURE_ROOT, "icons.yaml");
/** Byte copy of the live v1.2.0 authoring checkout (the REQ-013 regression). */
export const V12_MANIFEST = path.join(FIXTURE_ROOT, "icons-v1.2.0.yaml");

export function readSnapshot(text = fs.readFileSync(SNAPSHOT_MANIFEST, "utf8")) {
  return readManifestRows(text);
}

export function readV12(text = fs.readFileSync(V12_MANIFEST, "utf8")) {
  return readManifestRows(text);
}

/** The `mapping show` payload the fixtures feed the corpus builder. */
export function fixtureShow(rows) {
  const groups = [];
  for (const row of Object.values(rows)) {
    const groupPins = Object.entries(row.mappings);
    const variants = row.variants.map((variant) => {
      let svg = "";
      const file = path.join(FIXTURE_ROOT, "templates", variant.template);
      if (fs.existsSync(file)) svg = fs.readFileSync(file, "utf8");
      const mappings = [
        ...groupPins.map(([placeholder, token]) => ({ placeholder, token, origin: "group" })),
        ...Object.entries(variant.mappings).map(([placeholder, token]) => ({
          placeholder,
          token,
          origin: "variant",
        })),
      ];
      return { variant: variant.name, svg_body: svg, mappings };
    });
    groups.push({ group: row.group, variants });
  }
  return { groups };
}

/** The engine corpus the fixtures and the app both use. */
export function loadCorpus() {
  const rows = readSnapshot();
  return { rows, corpus: buildCorpus(rows, artFromShow(fixtureShow(rows))) };
}

/** The v1.2.0 corpus (the authoring checkout shape) for the regression gate. */
export function loadV12Corpus() {
  const rows = readV12();
  return { rows, corpus: buildCorpus(rows, artFromShow(fixtureShow(rows))) };
}

export const { rows: ROWS, corpus: CORPUS } = loadCorpus();
export const { rows: V12_ROWS, corpus: V12_CORPUS } = loadV12Corpus();

/**
 * The bar's emitted descriptor (REQ-014), a byte copy of the real `ags-bar`
 * v0.6.41 emitter output (see `fixtures/bar-layout.provenance.md`). The canvas
 * fixtures derive their slots from THIS artifact, never from a demo table.
 */
export const BAR_LAYOUT_TEXT = fs.readFileSync(
  path.join(FIXTURE_ROOT, "..", "bar-layout.json"),
  "utf8",
);
const PARSED_BAR_LAYOUT = parseBarLayout(BAR_LAYOUT_TEXT);
if (!PARSED_BAR_LAYOUT.ok) {
  throw new Error(`the bar-layout fixture is invalid: ${PARSED_BAR_LAYOUT.issues.join("; ")}`);
}
export const BAR_LAYOUT = PARSED_BAR_LAYOUT.value;
export const SLOTS = slotsFromBarLayout(BAR_LAYOUT);

/**
 * The v0.6.43 descriptor with the full panel inventory (REQ-015), the real
 * emitter output recorded in `fixtures/bar-layout.provenance.md`.
 */
export const BAR_LAYOUT_PANELS_TEXT = fs.readFileSync(
  path.join(FIXTURE_ROOT, "..", "bar-layout-panels.json"),
  "utf8",
);
const PARSED_BAR_LAYOUT_PANELS = parseBarLayout(BAR_LAYOUT_PANELS_TEXT);
if (!PARSED_BAR_LAYOUT_PANELS.ok) {
  throw new Error(
    `the panel-layout fixture is invalid: ${PARSED_BAR_LAYOUT_PANELS.issues.join("; ")}`,
  );
}
export const BAR_LAYOUT_PANELS = PARSED_BAR_LAYOUT_PANELS.value;
export const SLOTS_PANELS = slotsFromBarLayout(BAR_LAYOUT_PANELS);

/**
 * The consumer declaration fixtures (REQ-018). `icon-consumers/` is a valid
 * provisioned directory (6 consumers); the bad/duplicate/missing-group/list
 * folders pin the loader's honest edges.
 */
export const CONSUMER_FIXTURES = path.join(FIXTURE_ROOT, "..");

/** Read a declaration fixture folder into `{file, text}` entries. */
export function readConsumerEntries(dir) {
  return fs
    .readdirSync(dir)
    .filter((name) => /\.ya?ml$/i.test(name))
    .sort()
    .map((file) => ({ file, text: fs.readFileSync(path.join(dir, file), "utf8") }));
}

export const CONSUMER_LOAD = collectConsumerDeclarations(
  readConsumerEntries(path.join(CONSUMER_FIXTURES, "icon-consumers")),
);
export const CONSUMERS = CONSUMER_LOAD.declarations;
export const CONSUMER_NOTICES = CONSUMER_LOAD.notices;
export const BAD_CONSUMER_LOAD = collectConsumerDeclarations(
  readConsumerEntries(path.join(CONSUMER_FIXTURES, "icon-consumers-bad")),
);
export const DUPLICATE_CONSUMER_LOAD = collectConsumerDeclarations(
  readConsumerEntries(path.join(CONSUMER_FIXTURES, "icon-consumers-duplicate")),
);
export const MISSING_GROUP_CONSUMER_LOAD = collectConsumerDeclarations(
  readConsumerEntries(path.join(CONSUMER_FIXTURES, "icon-consumers-missing-group")),
);
export const LIST_CONSUMER_LOAD = collectConsumerDeclarations(
  readConsumerEntries(path.join(CONSUMER_FIXTURES, "icon-consumers-list")),
);
