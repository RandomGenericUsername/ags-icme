// The consumer-declaration suite (REQ-018).
//
// Covers the pure loader edges (single declaration, list document, absent dir,
// malformed file, duplicate id, a group the corpus does not declare), the
// platform lint against the loaded corpus, and the wiring-hint content. The
// declaration-rooted tree itself is exercised by `workbench-fixtures.mjs`.
//
// Run with plain node: `node tests/consumers.mjs` from the repo root.

import fs from "node:fs";
import path from "node:path";
import { iconConsumerCategorySurface } from "ags-platform/ports/icon-consumers";
import {
  collectConsumerDeclarations,
  consumerIdForGroup,
  declaredGroups,
  iconGroupLookup,
  lintDeclarations,
  parseConsumerDocument,
  parseConsumerYaml,
  suggestedContext,
  wiringHint,
} from "../lib/workbench/consumers.ts";
import {
  BAD_CONSUMER_LOAD,
  CONSUMER_FIXTURES,
  CONSUMER_LOAD,
  CONSUMERS,
  CONSUMER_NOTICES,
  DUPLICATE_CONSUMER_LOAD,
  LIST_CONSUMER_LOAD,
  MISSING_GROUP_CONSUMER_LOAD,
  V12_CORPUS,
} from "./corpus-fixture.mjs";

let failures = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures += 1;
    console.error(`FAIL ${name}\n  expected: ${e}\n  actual:   ${a}`);
  } else {
    console.log(`ok ${name}`);
  }
}
function ok(name, condition) {
  check(name, Boolean(condition), true);
}

const byId = (id) => CONSUMERS.find((declaration) => declaration.id === id);

// ---- the valid provisioned directory -------------------------------------
check("the fixture directory loads every consumer once", CONSUMERS.map((entry) => entry.id), [
  "bar",
  "capture",
  "clipboard",
  "notifications",
  "wallpaper-selector",
  "wlogout",
]);
check("a clean directory has no notices", CONSUMER_NOTICES, []);
check("the bar declaration keeps its generated 17 groups", byId("bar").groups.length, 17);
check("the bar categories are in declaration order", byId("bar").categories.map((entry) => entry.label), [
  "Bar",
  "Panels",
]);
check("the bar opens its panels from the emitted slot ids", byId("bar").categories[1].opens_from, [
  "bar-settings",
  "bar-network",
  "bar-bluetooth",
  "bar-battery",
  "bar-audio",
  "bar-media",
]);
check("notifications owns wallpaper-progress on dark-glass", [
  byId("notifications").groups,
  iconConsumerCategorySurface(byId("notifications").categories[0]),
], [["wallpaper-progress"], "dark-glass"]);
check("capture owns capture-tool on dark-glass", [
  byId("capture").groups,
  iconConsumerCategorySurface(byId("capture").categories[0]),
], [["capture-tool"], "dark-glass"]);
check("clipboard's window category resolves solid by override", [
  byId("clipboard").categories[0].context,
  byId("clipboard").categories[0].surface,
  iconConsumerCategorySurface(byId("clipboard").categories[0]),
], ["window", "solid", "solid"]);
check("wallpaper-selector owns the shared ui group", byId("wallpaper-selector").groups, ["ui"]);
check("wlogout is a non-AGS consumer on wallpaper", [
  byId("wlogout").groups,
  iconConsumerCategorySurface(byId("wlogout").categories[0]),
], [["wlogout"], "wallpaper"]);

// ---- a list document ------------------------------------------------------
check("a list document yields every consumer", LIST_CONSUMER_LOAD.declarations.map((entry) => entry.id), [
  "notifications",
  "wlogout",
]);
check("a list document has no notices", LIST_CONSUMER_LOAD.notices, []);

// ---- an absent directory --------------------------------------------------
{
  const absent = path.join(CONSUMER_FIXTURES, "icon-consumers-absent");
  check("the absent-directory fixture really is absent", fs.existsSync(absent), false);
  const empty = collectConsumerDeclarations([]);
  check("an absent directory loads no declarations", empty.declarations, []);
  check("an absent directory is not an error", empty.notices, []);
}

// ---- a malformed file -----------------------------------------------------
check("a malformed file is skipped, its neighbour still loads", BAD_CONSUMER_LOAD.declarations.map((entry) => entry.id), [
  "good",
]);
ok(
  "the malformed notice names the file",
  BAD_CONSUMER_LOAD.notices.some((notice) => notice.startsWith("broken.yaml:")),
);

// ---- a duplicate consumer id ---------------------------------------------
check("a duplicate id keeps the first declaration", DUPLICATE_CONSUMER_LOAD.declarations.map((entry) => entry.id), [
  "duplicate",
]);
ok(
  "the duplicate notice names the consumer and both files",
  DUPLICATE_CONSUMER_LOAD.notices.some(
    (notice) => notice.includes('"duplicate"') && notice.includes("a.yaml") && notice.includes("b.yaml"),
  ),
);

// ---- a group the corpus does not declare ---------------------------------
check("the missing-group declaration still loads", MISSING_GROUP_CONSUMER_LOAD.declarations.map((entry) => entry.id), [
  "ghost",
]);
{
  const issues = lintDeclarations(MISSING_GROUP_CONSUMER_LOAD.declarations, V12_CORPUS);
  check("the platform lint names the missing group", issues.map((issue) => issue.group), ["ghost-group"]);
  ok("the missing-group message says the manifest does not declare it", issues[0].message.includes("does not declare"));
}
check("the valid declarations pass the platform surface lint", lintDeclarations(CONSUMERS, V12_CORPUS), []);

// ---- ownership + wiring hint ---------------------------------------------
{
  check("declaredGroups is the union", [...declaredGroups(CONSUMERS)].length, 21);
  check("clipboard owns ui", consumerIdForGroup(CONSUMERS, "ui"), "clipboard");
  check("the first declaration that owns ui wins deterministically", consumerIdForGroup(CONSUMERS, "ui"), "clipboard");
  check("an unassigned group has no consumer", consumerIdForGroup(CONSUMERS, "email-client"), null);
}
{
  const wallpaper = wiringHint("email-client", "wallpaper", ["mail", "mail-unread"]);
  ok("the wallpaper hint suggests the bar context", wallpaper.context === "bar");
  ok("the declaration snippet names the group", wallpaper.declaration.includes("      - email-client"));
  ok("the declaration snippet names the surface", wallpaper.declaration.includes("  - wallpaper"));
  ok("the declaration snippet is a versioned declaration", wallpaper.declaration.includes("version: 1"));
  ok("the state-key call site names group/surface", wallpaper.stateCall === 'iconByStateKey("email-client", "wallpaper", (state) => state.stateKey)');
  ok("the variant call site is copyable", wallpaper.variantCall === 'iconByVariant("email-client", "wallpaper", (state) => "mail")');
  ok("the steps forbid writing an app repo", wallpaper.steps.some((step) => step.includes("never writes into an app repo")));

  const solid = wiringHint("ui", "solid");
  check("solid suggests the overlay context", [solid.context, suggestedContext("solid")], ["overlay", "overlay"]);
  const glass = wiringHint("capture-tool", "dark-glass");
  check("dark-glass suggests the window context", [glass.context, suggestedContext("dark-glass")], ["window", "window"]);
}

// ---- the narrow YAML reader ----------------------------------------------
check("the reader types version as a number", parseConsumerYaml("version: 1"), { version: 1 });
check("the reader reads an inline list", parseConsumerYaml("surfaces: [wallpaper, dark-glass]"), {
  surfaces: ["wallpaper", "dark-glass"],
});
check("the reader reads a mapping sequence", parseConsumerYaml("categories:\n  - label: Bar\n    context: bar\n"), {
  categories: [{ label: "Bar", context: "bar" }],
});
{
  let threw = false;
  try {
    parseConsumerDocument("version: 1\nid: broken\nsurfaces:\n  - wallpaper\ngroups:\n  - ui\ncategories: nope\n");
  } catch {
    threw = true;
  }
  ok("the platform reader rejects a scalar categories list", threw);
}

// ---- provisioning's PyYAML block style -----------------------------------
// The engine composes the files with PyYAML, which emits a block sequence at
// the SAME indentation as its key. This is valid YAML and the reader must take
// it; the fixtures above use the indented style the apps hand-author.
{
  const dir = path.join(import.meta.dirname, "fixtures", "icon-consumers-engine");
  const read = (name) => fs.readFileSync(path.join(dir, name), "utf8");
  const clipboard = parseConsumerDocument(read("clipboard.yaml"));
  check("PyYAML style: single declaration id", clipboard.map((entry) => entry.id), ["clipboard"]);
  check("PyYAML style: surfaces sequence at the key indent", clipboard[0].surfaces, ["solid"]);
  check("PyYAML style: category surface", clipboard[0].categories[0].surface, "solid");
  const bar = parseConsumerDocument(read("bar.yaml"));
  check("PyYAML style: opens_from sequence at the child indent", bar[0].categories[1].opens_from, [
    "bar-settings",
    "bar-network",
  ]);
  check("PyYAML style: groups sequence at the child indent", bar[0].categories[0].groups, ["battery", "tray"]);
  const list = parseConsumerDocument(read("list.yaml"));
  check("PyYAML style: list document consumers", list.map((entry) => entry.id), ["capture", "wlogout"]);
}

// ---- the platform lint is the one surface check --------------------------
check("the lint lookup keeps every corpus group", Object.keys(iconGroupLookup(V12_CORPUS)).length, 23);

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nconsumers: PASS");
