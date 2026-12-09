// The consumer-manifest suite (doc 118, REQ-019).
//
// Covers the platform reader path, projection-vs-tag precedence, derived-field
// stripping, registry lint, the categories taxonomy, the library used-by view,
// the consumer -> panels -> slots view and the prepared slot edit. The GTK
// wiring and the 16 acceptance fixtures live in `workbench-fixtures.mjs`.
//
// Run with plain node: `node tests/consumers.mjs` from the repo root.

import fs from "node:fs";
import path from "node:path";
import {
  addSpotEligibility,
  APP_DRAWN_PANEL,
  buildLibrary,
  buildUsage,
  consumerSupportsManifestPanels,
  filterUsageSpots,
  findUsageSlot,
  groupUsageSlots,
  groupsServing,
  iconGroupLookup,
  isManifestOnlyPanel,
  lintManifests,
  loadConsumerManifests,
  manifestId,
  manifestYaml,
  prepareAddPanel,
  prepareAddSpot,
  prepareSlotEdit,
  readCategories,
  readManifestText,
  regenerateConsumerJson,
  regenerateConsumerRegistry,
  spotModeLabel,
  usageByGroup,
} from "../lib/workbench/manifests.ts";
import { parseYaml } from "../lib/workbench/yaml.ts";
import {
  LIBRARY_CORPUS,
  LIBRARY_TAXONOMY,
  MANIFEST_FILES,
  MANIFEST_LIBRARY,
  MANIFEST_LOAD,
  MANIFEST_NOTICES,
  MANIFEST_USAGE,
  MANIFESTS,
  PROJECTION_FILES,
  PROJECTION_LOAD,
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

const byId = (id) => MANIFESTS.find((manifest) => manifest.id === id);
const usageById = (id) => MANIFEST_USAGE.find((consumer) => consumer.id === id);

// ---- the valid fixture manifests ----------------------------------------
check("the fixture directory loads every consumer once", MANIFESTS.map((entry) => entry.id), [
  "bar",
  "capture",
  "clipboard",
  "notifications",
  "wallpaper-selector",
  "wlogout",
]);
check("a clean manifest set has no notices", MANIFEST_NOTICES, []);
check("the bar manifest carries 17 slots", byId("bar").slots.length, 17);
check("the bar manifest carries 10 panels", byId("bar").panels.length, 10);
check("the bar manifest id is the app id", byId("bar").id, "bar");
check("capture keeps its scripts section", byId("capture").scripts.map((entry) => entry.id), [
  "notify-camera",
  "notify-video",
  "notify-warning",
]);
check("a slot has exactly one state or variant", byId("bar").slots[6], {
  id: "bar-audio",
  group: "volume",
  surface: "wallpaper",
  state: "volumeStateKey",
  size: 28,
});

// ---- projection precedence + derived fields -------------------------------
check("the projection fixture loads", PROJECTION_LOAD.manifests.map((entry) => entry.id), ["bar"]);
check("the projection source is recorded as projection", PROJECTION_LOAD.sources.bar.origin, "projection");
check("derived projection fields are ignored", {
  slots: PROJECTION_LOAD.manifests[0].slots.length,
  panels: PROJECTION_LOAD.manifests[0].panels.length,
}, { slots: 17, panels: 10 });
check("the projection reader sees no derived keys", Object.keys(PROJECTION_LOAD.manifests[0]).sort(), [
  "id",
  "panels",
  "slots",
  "surface",
  "version",
]);
{
  const merged = loadConsumerManifests([...PROJECTION_FILES, ...MANIFEST_FILES]);
  check("a projection wins over the tag for the same id", merged.sources.bar.origin, "projection");
  ok("the tag still supplies every app the projection omitted", merged.manifests.some((entry) => entry.id === "notifications"));
}

// ---- malformed + duplicate + fallback edges ------------------------------
{
  const broken = loadConsumerManifests([
    { file: "broken.yaml", text: "version: 1\nid: broken\nslots: nope\npanels: []\n", id: "broken", origin: "tag" },
    { file: "good.yaml", text: MANIFEST_FILES.find((entry) => entry.id === "notifications").text, id: "notifications", origin: "tag" },
  ]);
  check("a malformed manifest is skipped, its neighbour still loads", broken.manifests.map((entry) => entry.id), ["notifications"]);
  ok("the malformed notice names the file", broken.notices.some((notice) => notice.startsWith("broken.yaml:")));
}
{
  const duplicate = loadConsumerManifests([
    MANIFEST_FILES.find((entry) => entry.id === "bar"),
    { ...MANIFEST_FILES.find((entry) => entry.id === "bar"), file: "bar-copy.yaml" },
  ]);
  check("a duplicate id keeps the first", duplicate.manifests.map((entry) => entry.id), ["bar"]);
  ok("the duplicate notice names both files", duplicate.notices.some((notice) => notice.includes("bar-copy.yaml") && notice.includes("bar.yaml")));
}

// ---- registry + corpus lint ----------------------------------------------
check("the fixtures pass the corpus + registry lint", lintManifests(MANIFEST_LOAD, LIBRARY_CORPUS), []);
{
  const bar = byId("bar");
  const brokenRegistry = {
    ...bar,
    slots: bar.slots.map((slot, index) =>
      index === 6 && "state" in slot ? { ...slot, state: "ghostStateKey" } : slot,
    ),
  };
  const issue = lintManifests(
    { manifests: [brokenRegistry], registries: MANIFEST_LOAD.registries, notices: [], sources: {} },
    LIBRARY_CORPUS,
  );
  ok("an unregistered state name is a lint issue", issue.some((entry) => entry.message.includes("ghostStateKey")));
}
{
  const withoutRegistry = loadConsumerManifests([
    { ...MANIFEST_FILES.find((entry) => entry.id === "notifications"), registryText: undefined },
  ]);
  const issues = lintManifests(withoutRegistry, LIBRARY_CORPUS);
  ok("a manifest with code names but no registry is an honest notice", issues.some((entry) => entry.where === "consumer registry"));
}
check("the platform lookup is built from the corpus", Object.keys(iconGroupLookup(LIBRARY_CORPUS)).length, Object.keys(LIBRARY_CORPUS).length);

// ---- categories taxonomy --------------------------------------------------
check("the taxonomy is categories.yaml order", LIBRARY_TAXONOMY.categories.map((entry) => entry.name), [
  "Audio",
  "Connectivity",
  "Power",
  "System",
  "Launchers",
  "Interface",
  "Feedback",
  "Legacy · unassigned",
]);
check("Connectivity is the wifi/bluetooth shelf", LIBRARY_TAXONOMY.categories[1].groups, [
  "bluetooth",
  "bluetooth-signal",
  "ethernet",
  "wifi",
  "wifi-radio",
  "wifi-status",
]);
check("every corpus group is listed exactly once", MANIFEST_LIBRARY.sections.reduce((total, section) => total + section.groups.length, 0), 27);
check("the library has no category notices", MANIFEST_LIBRARY.notices, []);
{
  const withExtra = { ...LIBRARY_CORPUS, "email-unread": { ...LIBRARY_CORPUS.volume, group: "email-unread" } };
  const library = buildLibrary(withExtra, LIBRARY_TAXONOMY, {});
  const uncategorized = library.sections.find((section) => section.name === "Uncategorized");
  check("a group absent from categories.yaml lands under Uncategorized", uncategorized.groups.map((entry) => entry.id), ["email-unread"]);
}
{
  const taxonomy = readCategories("categories:\n  - name: Ghost\n    groups:\n      - no-such-group\n");
  const library = buildLibrary(LIBRARY_CORPUS, taxonomy, {});
  ok("a category naming a missing group is a notice", library.notices.some((notice) => notice.includes("no-such-group")));
}
check("no taxonomy means one Uncategorized shelf", buildLibrary(LIBRARY_CORPUS, null, {}).sections.map((section) => section.name), ["Uncategorized"]);

// ---- the library used-by view --------------------------------------------
{
  const wifi = MANIFEST_LIBRARY.sections
    .flatMap((section) => section.groups)
    .find((group) => group.id === "wifi");
  check("wifi is one group with bare/badge styles", wifi.styles, ["bare", "badge"]);
  ok("wifi is used by manifest slots", wifi.usedBy.length > 0);
  ok("wifi's used-by names the bar slot", wifi.usedBy.some((slot) => slot.id === "bar-network"));
  check("the wifi group has one entry", MANIFEST_LIBRARY.sections.flatMap((section) => section.groups).filter((group) => group.id === "wifi").length, 1);
}

// ---- consumer -> panels -> slots -----------------------------------------
check("the usage view has every consumer", MANIFEST_USAGE.map((entry) => entry.id), [
  "bar",
  "capture",
  "clipboard",
  "notifications",
  "wallpaper-selector",
  "wlogout",
]);
{
  const bar = usageById("bar");
  check("the bar usage has the strip plus 10 panels", bar.panels.length, 11);
  check("the bar strip is the first panel", bar.panels[0].label, "Icon slots");
  check("the bar strip has the 17 top-level slots", bar.panels[0].slots.length, 17);
  ok("a panel element is a slot in its panel", bar.panels.some((panel) => panel.id === "panel-settings" && panel.slots.some((slot) => slot.id === "panel-wifi")));
  const audio = bar.panels.find((panel) => panel.id === "panel-audio");
  ok("an audio panel row resolves its state function", audio.slots.some((slot) => slot.state === "volumeStateKey"));
  const lookup = findUsageSlot(MANIFEST_USAGE, "bar", "panel-audio-output-slider");
  check("a slot lookup names consumer/panel/slot", [lookup.consumer.id, lookup.panel.id, lookup.slot.id], [
    "bar",
    "panel-audio",
    "panel-audio-output-slider",
  ]);
  check("wallpaper-selector is one slot", usageById("wallpaper-selector").panels[1].slots.length, 1);
  check("wlogout has read-only scripts and no slots", [
    usageById("wlogout").scripts.length,
    usageById("wlogout").panels.reduce((total, panel) => total + panel.slots.length, 0),
  ], [3, 0]);
  check("the used-by map keys every slot group", Object.keys(usageByGroup(MANIFEST_USAGE)).sort(), [...new Set(MANIFEST_USAGE.flatMap((consumer) => consumer.panels.flatMap((panel) => panel.slots.map((slot) => slot.group))))].sort());
}

// ---- spots group the runtime modes (REQ-025) -----------------------------
{
  const bar = usageById("bar");
  const strip = bar.panels[0];
  const networkSlot = strip.slots.find((slot) => slot.id === "bar-network");
  check("the platform reader keeps a slot's spot", byId("bar").slots.find((slot) => slot.id === "bar-network").spot, "network");
  check("the usage slot carries the spot", networkSlot.spot, "network");
  const spots = groupUsageSlots(strip.slots);
  const network = spots.find((spot) => spot.key === "network");
  ok("three network slots are one spot", network !== undefined);
  check("the network spot holds every runtime mode", network.slots.map((slot) => slot.id), [
    "bar-network",
    "bar-network-wifi-status",
    "bar-network-ethernet",
  ]);
  check("the grouped spot is named Network", network.label, "Network");
  check("the mode labels come from the groups", network.slots.map((slot) => spotModeLabel(slot)), [
    "Wi-Fi",
    "Wi-Fi status",
    "Ethernet",
  ]);
  check("an unspotted slot is its own spot", spots.find((spot) => spot.key === "bar-audio").slots.map((slot) => slot.id), ["bar-audio"]);
  check("grouping keeps every strip slot", spots.reduce((total, spot) => total + spot.slots.length, 0), strip.slots.length);
  check("searching the place keeps all modes", filterUsageSpots(spots, "network").find((spot) => spot.key === "network").slots.length, 3);
  check("searching a mode filters the spot to it", filterUsageSpots(spots, "ethernet").find((spot) => spot.key === "network").slots.map((slot) => slot.id), [
    "bar-network-ethernet",
  ]);
  check("searching a mode label matches the same family", filterUsageSpots(spots, "wifi").find((spot) => spot.key === "network").slots.map((slot) => slot.group), [
    "wifi",
    "wifi-status",
  ]);
  check("searching an unspotted slot keeps its own spot", filterUsageSpots(spots, "bar-audio").map((spot) => spot.key), ["bar-audio"]);
  const prepared = prepareSlotEdit(byId("bar"), "bar-network", "wifi", LIBRARY_CORPUS);
  ok("an assignment keeps the spot", prepared.ok && prepared.prepared.manifest.slots.find((slot) => slot.id === "bar-network").spot === "network");
  ok("the prepared YAML keeps the spot", prepared.ok && /spot: network/.test(prepared.prepared.yaml));
}

// ---- assignment: only groups serving the slot surface --------------------
{
  check("solid is served by power-menu and ui", groupsServing(LIBRARY_CORPUS, "solid"), ["power-menu", "ui"]);
  const bar = byId("bar");
  const audio = findUsageSlot(MANIFEST_USAGE, "bar", "bar-audio");
  const prepared = prepareSlotEdit(audio.consumer.manifest, audio.slot.id, "microphone", LIBRARY_CORPUS);
  ok("a compatible group prepares", prepared.ok);
  if (prepared.ok) {
    const slot = prepared.prepared.manifest.slots.find((entry) => entry.id === "bar-audio");
    check("assignment changes only the group", [slot.id, slot.group, slot.surface, slot.state, slot.size], [
      "bar-audio",
      "microphone",
      "wallpaper",
      "volumeStateKey",
      28,
    ]);
    check("the prepared manifest keeps the slot count", prepared.prepared.manifest.slots.length, bar.slots.length);
    check("the prepared manifest keeps the panel count", prepared.prepared.manifest.panels.length, bar.panels.length);
    ok("the prepared YAML round-trips", parseYaml(prepared.prepared.yaml.replace(/^#.*$/gm, "")).id === "bar");
  }
  const refused = prepareSlotEdit(bar, "bar-audio", "ui", LIBRARY_CORPUS);
  ok("a group that does not serve the surface is refused", !refused.ok && refused.reason.includes("serves"));
  const inline = prepareSlotEdit(bar, "panel-wifi", "bluetooth", LIBRARY_CORPUS);
  ok("an inline panel element updates its own group", inline.ok && inline.prepared.manifest.panels.find((panel) => panel.id === "panel-settings").elements.find((element) => element.id === "panel-wifi").group === "bluetooth");
  const ghost = prepareSlotEdit(bar, "bar-audio", "no-such-group", LIBRARY_CORPUS);
  ok("an unknown group is refused", !ghost.ok);
  check("prepareSlotEdit adds no slot or panel", (() => {
    const result = prepareSlotEdit(bar, "bar-audio", "microphone", LIBRARY_CORPUS);
    return result.ok && result.prepared.manifest.slots.length === bar.slots.length && result.prepared.manifest.panels.length === bar.panels.length;
  })(), true);
}

// ---- new static spots and manifest-only panels ---------------------------
{
  const bar = byId("bar");
  const panel = bar.panels.find((entry) => entry.id === "panel-wifi-popup");
  const refusal = addSpotEligibility(panel);
  check("a bespoke panel is not addable", [refusal.ok, refusal.bespoke, refusal.reason], [false, true, APP_DRAWN_PANEL]);
  const appDrawn = addSpotEligibility(bar.panels.find((entry) => entry.id === "panel-settings"));
  check("an app-drawn panel is not addable", [appDrawn.ok, appDrawn.bespoke, appDrawn.reason], [false, false, APP_DRAWN_PANEL]);
  ok("capture draws its own panels", !consumerSupportsManifestPanels(usageById("capture")));
  ok("the bar hosts manifest panels", consumerSupportsManifestPanels(usageById("bar")));
  const withPanel = prepareAddPanel(
    bar,
    {
      id: "panel-quick",
      label: "Quick controls",
      trigger: { kind: "new", slot: "bar-quick", group: "settings", surface: "wallpaper", variant: "default" },
      elements: [{ kind: "section-header", text: "Quick controls" }],
    },
    LIBRARY_CORPUS,
    MANIFEST_LOAD.registries.bar,
  );
  ok("a manifest-only panel prepares", withPanel.ok);
  if (withPanel.ok) {
    const created = withPanel.prepared.manifest.panels.find((entry) => entry.id === "panel-quick");
    ok("the new panel is host-managed", isManifestOnlyPanel(created));
    check("the new trigger slot was created", withPanel.prepared.manifest.slots.find((entry) => entry.id === "bar-quick").group, "settings");
    check("the registry gains the derived open flag", JSON.parse(withPanel.prepared.registryJson).states.includes("panel-quickOpen"), true);
    check("the prepared JSON is the reader's regeneration", withPanel.prepared.json, regenerateConsumerJson(withPanel.prepared.yaml));
    const withSpot = prepareAddSpot(
      withPanel.prepared.manifest,
      "panel-quick",
      { kind: "row", group: "wifi", surface: "dark-glass", variant: "high-badge", text: "Wi-Fi" },
      LIBRARY_CORPUS,
    );
    ok("a static spot prepares on the new panel", withSpot.ok);
    if (withSpot.ok) {
      check("the spot adds no slot", withSpot.prepared.manifest.slots.length, withPanel.prepared.manifest.slots.length);
      check("the spot adds no panel", withSpot.prepared.manifest.panels.length, withPanel.prepared.manifest.panels.length);
    }
  }
  check(
    "the registry merge is sorted and deterministic",
    regenerateConsumerRegistry(bar, MANIFEST_LOAD.registries.bar),
    `${JSON.stringify({
      states: [...new Set(MANIFEST_LOAD.registries.bar.states)].sort(),
      values: [...MANIFEST_LOAD.registries.bar.values],
      conditions: [...MANIFEST_LOAD.registries.bar.conditions],
      actions: [...MANIFEST_LOAD.registries.bar.actions],
    }, null, 2)}\n`,
  );
}

// ---- manifest text --------------------------------------------------------
{
  const text = manifestYaml(byId("notifications"));
  ok("the manifest tab starts with the authored file header", text.startsWith("# notifications/icon-consumer.yaml"));
  check("the manifest tab round-trips the manifest", parseYaml(text.replace(/^#.*$/gm, "")), byId("notifications"));
}

// ---- the YAML reader -----------------------------------------------------
check("the reader types version as a number", parseYaml("version: 1"), { version: 1 });
check("the reader reads an inline list", parseYaml("surfaces: [wallpaper, dark-glass]"), {
  surfaces: ["wallpaper", "dark-glass"],
});
check("the reader reads an inline map", parseYaml("trigger: { slot: bar-audio, open: audioOpen }"), {
  trigger: { slot: "bar-audio", open: "audioOpen" },
});
check("the reader reads a mapping sequence", parseYaml("slots:\n  - id: a\n    group: b\n"), {
  slots: [{ id: "a", group: "b" }],
});
check("PyYAML same-indent sequences are read", parseYaml("groups:\n- a\n- b\n"), { groups: ["a", "b"] });
{
  let threw = false;
  try {
    readManifestText("version: 1\nid: broken\nslots: nope\npanels: []\n");
  } catch {
    threw = true;
  }
  ok("the platform reader rejects a scalar slots list", threw);
}
check("the projection id helper reads the raw document", manifestId(fs.readFileSync(path.join("tests", "fixtures", "manifests", "bar.yaml"), "utf8")), "bar");

// ---- the projection fallback source list ---------------------------------
{
  check("the tag fixture count covers all six consumers", MANIFEST_FILES.length, 6);
  check("projection fixtures carry the same bar slot count", PROJECTION_LOAD.manifests[0].slots.length, 17);
}

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nconsumers: PASS");
