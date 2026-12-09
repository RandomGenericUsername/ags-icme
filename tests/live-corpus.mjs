// The mandatory live-corpus gate (REQ-150 slice 2.2).
//
// The REQ-149 cycle's suite was anchored to a retired v1.2.0 fixture: green
// tests proved nothing about the corpus actually installed. This gate runs on
// the pinned corpus snapshot (`icons-1.5.0.yaml`, a byte copy of the deployed
// dotfiles-assets tag) and fails when the snapshot drifts from its recorded
// source (`corpus-source.json`), so a stale fixture cannot pass silently.
//
// Run: node tests/live-corpus.mjs   (member of `make gates`)

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readManifestRows } from "../lib/workbench/manifest-read.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureRoot = path.join(here, "fixtures", "corpus");
const manifestPath = path.join(fixtureRoot, "icons-1.5.0.yaml");
const sourcePath = path.join(fixtureRoot, "corpus-source.json");

const bytes = fs.readFileSync(manifestPath);
const source = JSON.parse(fs.readFileSync(sourcePath, "utf8"));

const sha256 = createHash("sha256").update(bytes).digest("hex");
assert.equal(
  sha256,
  source.sha256,
  `live-corpus snapshot drift: ${manifestPath} is not the recorded ${source.repo} ${source.tag} ${source.path}. ` +
    "Refresh the snapshot and corpus-source.json together.",
);
console.log(`ok corpus snapshot is ${source.repo} ${source.tag} (sha256 ${sha256.slice(0, 12)}…)`);

const groups = readManifestRows(bytes.toString("utf8"));
const names = Object.keys(groups).sort();

assert.equal(names.length, 27, `expected 27 icon groups in ${source.tag}, found ${names.length}`);
console.log("ok the pinned corpus is the 27-group schema_major 2 map");

assert.ok(!groups.network, "the retired `network` group must not exist (v1.5.0 split it into wifi / wifi-status / ethernet)");
for (const name of ["wifi", "wifi-radio", "wifi-status", "ethernet", "media", "battery", "bluetooth-signal"]) {
  assert.ok(groups[name], `expected group \`${name}\` in the pinned corpus`);
}
console.log("ok the connectivity families are split the v1.5.0 way (wifi / wifi-status / wifi-radio / ethernet)");

const wifi = groups.wifi;
assert.deepEqual(wifi.styles, ["bare", "badge"]);
assert.deepEqual(wifi.surfaceStyles, { wallpaper: "bare", "dark-glass": "badge" });
assert.deepEqual(Object.keys(wifi.states || {}).sort(), ["full", "high", "low", "medium"]);
console.log("ok wifi carries bare/badge styles and the wallpaper→bare, dark-glass→badge surface rule");

assert.deepEqual(groups.media.styles, ["bare", "filled"]);
console.log("ok media carries the bare/filled redraw axis");

const batteryStates = new Set((groups.battery.variants || []).map((v) => v.state));
assert.ok(batteryStates.has("charging-50"), "battery must carry the charging ladder");
assert.ok(batteryStates.has("discharging-50"), "battery must carry the discharging ladder");
console.log("ok battery carries its full charging + discharging state set");

// The canonical row shape every template must satisfy: <group>/<state>/<style>/icon.svg
const canonical = /^[a-z0-9-]+\/[a-z0-9-]+\/(default|[a-z0-9-]+)\/icon\.svg$/;
for (const [name, group] of Object.entries(groups)) {
  for (const variant of group.variants || []) {
    assert.match(
      variant.template,
      canonical,
      `${name}/${variant.name}: template ${variant.template} is not the canonical <group>/<state>/<style>/icon.svg shape`,
    );
  }
}
console.log("ok every row owns its canonical <group>/<state>/<style>/icon.svg path");

console.log("live-corpus: PASS");
