#!/usr/bin/env node
// The Icon Workbench fixture suite: the executable acceptance contract.
//
// Adapted from dotfiles-v3/openspec/changes/add-icon-workbench/inputs/
// prototype-v2-runner.mjs + wb-v2-audit.py. The mockup was a browser page; the
// real app is an AGS/GTK app, so this harness is the "equivalent headless
// harness" the hand-off allows: it drives the SAME engine the GTK view renders
// (`lib/workbench/*`) and asserts the same eight fixtures.
//
// What changed vs the browser runner, and why:
//   - `syntax`: the app is TSX, so a literal `node --check` on an extracted
//     browser script has no analog. The fixture loads every workbench module
//     through node's type-stripping loader (a real syntax check of the erased
//     JS) and audits every user-facing chrome string for ASCII-only text; the
//     compile gate is `make typecheck` / `make bundle`.
//   - `paint`: GTK widget metrics are not measurable from node. The fixture
//     pins the true-size contract (scene/bar/panel/row/icon constants), that
//     all 13 descriptor slots paint save-truth bytes, and each surface's ink is in
//     those bytes. The pixel audit lives in the GTK view's own rendering.
//   - DOM-to-DOM byte identity becomes engine-to-engine identity through the
//     canonical serializer (`canonicalize`), which is the same document the
//     canvas, tiles and import preview render.
//
// REQ-011: the corpus is the authoring checkout's (a byte snapshot of
// `dotfiles-assets` v1.0.0 `icons/mappings/icons.yaml`: 23 groups, 132 rows),
// so group names, variant names, styles, state keys and art are the real ones.
//
// Usage: node tests/workbench-fixtures.mjs

import { Workbench, buildCorpus, isResolved } from "../lib/workbench/engine.ts";
import { artFromShow } from "../lib/workbench/corpus.ts";
import { FALLBACK_PALETTE } from "../lib/workbench/art.ts";
import { CHROME } from "../lib/workbench/layout.ts";
import {
  MISSING_DESCRIPTOR_NOTICE,
  panelInventory,
  panelSlotSites,
  parseBarLayout,
  triggerNodeBySlot,
} from "../lib/workbench/descriptor.ts";
import {
  addSpotEligibility,
  APP_DRAWN_PANEL,
  buildUsage,
  consumerActions,
  consumerSupportsManifestPanels,
  filterUsageSpots,
  findUsageSlot,
  groupUsageSlots,
  groupsServing,
  isManifestOnlyPanel,
  lintManifests,
  loadConsumerManifests,
  manifestYaml,
  prepareAddPanel,
  prepareAddSpot,
  prepareSlotEdit,
  regenerateConsumerJson,
  spotModeLabel,
} from "../lib/workbench/manifests.ts";
import {
  colorChangeStatus,
  opacityChangeStatus,
  revertedStatus,
  STAGED_TOAST,
  SPOT_STATE_OWNED_WARNING,
  STRUCTURE_BOUNDARY,
  styleColorChangeStatus,
  styleOpacityChangeStatus,
  styleRuleRemovedStatus,
  STYLE_RULE_NO_FALLBACK,
  reviewChangesLabel,
  stagedStyleToast,
} from "../lib/workbench/copy.ts";
import { spotInspectorModel } from "../lib/workbench/spot.ts";
import { parseOpacityDraft } from "../lib/workbench/opacity.ts";
import { canonicalize } from "../lib/workbench/serialize.ts";
import {
  manifestSetSurfaceStyleArgv,
  templateSetPlaceholderArgv,
} from "../lib/workbench/manifest-verbs.ts";
import * as descriptorModule from "../lib/workbench/descriptor.ts";
import {
  BAR_LAYOUT,
  BAR_LAYOUT_PANELS,
  CORPUS,
  LIBRARY_CORPUS,
  LIBRARY_FIXTURES,
  LIBRARY_ROWS,
  MANIFEST_FILES,
  MANIFEST_LOAD,
  MANIFEST_LIBRARY,
  MANIFEST_USAGE,
  PROJECTION_FILES,
  SLOTS,
  SLOTS_PANELS,
  V12_CORPUS,
  V12_ROWS,
  fixtureShow,
  loadCorpus,
} from "./corpus-fixture.mjs";

const results = [];
let failures = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  return true;
}

async function fixture(name, fn) {
  try {
    const detail = (await fn()) ?? "";
    results.push({ name, ok: true, detail });
    console.log(`fixture ${name.padEnd(13)}: PASS  (${detail})`);
  } catch (error) {
    failures += 1;
    results.push({ name, ok: false, detail: String(error) });
    console.log(`fixture ${name.padEnd(13)}: FAIL  (${error instanceof Error ? error.message : error})`);
  }
}

const bench = (palette) =>
  new Workbench({ corpus: CORPUS, layout: SLOTS, ...(palette ? { palette } : {}) });

const slotName = (slot) => `${slot.group}/${slot.stateKey}@${slot.surface}`;

function controlSlots(control) {
  switch (control.kind) {
    case "slider":
    case "icon-toggle":
      return [slotName(control)];
    case "switch":
    case "button":
      return control.slot === undefined ? [] : [slotName(control.slot)];
    default:
      return [];
  }
}

function elementSlots(element) {
  switch (element.kind) {
    case "row":
    case "audio":
    case "footer-row":
    case "slider":
      return [slotName(element)];
    case "icon-toggle":
      return [slotName(element.value ? element : { ...element, stateKey: element.offStateKey })];
    case "switch":
    case "button":
    case "empty":
      return element.slot === undefined ? [] : [slotName(element.slot)];
    case "disclosure":
      return element.elements.flatMap(elementSlots);
    default:
      return [];
  }
}

/** Every icon slot a panel definition declares, in the renderer's order. */
function declaredPanelSlots(panel) {
  const out = [];
  if (panel.header?.slot !== undefined) out.push(slotName(panel.header.slot));
  const controls = [
    ...(panel.header?.control === undefined ? [] : [panel.header.control]),
    ...(panel.header?.controls ?? []),
  ];
  for (const control of controls) out.push(...controlSlots(control));
  for (const section of panel.sections) {
    for (const element of section.elements) out.push(...elementSlots(element));
  }
  for (const element of panel.footer ?? []) out.push(...elementSlots(element));
  return out;
}

const kitIcons = (group, surface, stateKey) => ({
  kind: "name",
  name: `${group}/${stateKey}@${surface}`,
});

// ---- fixture 1: syntax (module load + ASCII-only chrome text) --------------
await fixture("syntax", () => {
  const workbench = bench();
  workbench.open("bar-audio");
  const model = workbench.manager();
  const strings = [model.title, model.ink.sentence, model.note ?? ""];
  for (const tile of model.tiles ?? []) strings.push(tile.inspect.template, tile.inspect.artifact);
  workbench.open("bar-bluetooth");
  const style = workbench.manager();
  strings.push(style.styleAxis?.note ?? "", style.surfaceNote ?? "");
  // a call site on a surface the group does not declare is loud, in ASCII
  workbench.open("panel-display");
  const panel = workbench.manager();
  assert(panel.surfaceNote?.includes("wallpaper"), "an unserved surface must be named");
  strings.push(panel.surfaceNote ?? "");
  workbench.beginImportSearch();
  const search = workbench.manager();
  strings.push(
    search.importStep?.searchLabel ?? "",
    search.importStep?.placeholder ?? "",
    search.importStep?.hint ?? "",
    search.importStep?.dropCurrentLabel ?? "",
    search.importStep?.newGroupLabel ?? "",
    search.importStep?.note ?? "",
  );
  workbench.beginNewGroup();
  const newGroup = workbench.manager().newGroup;
  strings.push(newGroup?.nameLabel ?? "", newGroup?.surfaceLabel ?? "", newGroup?.servesLabel ?? "");
  workbench.beginNewStyle();
  strings.push(workbench.manager().newStyle?.nameLabel ?? "", workbench.manager().newStyle?.note ?? "");
  workbench.stageTokens("volume", "max", { COLOR_FOREGROUND: "error" });
  const drawer = workbench.drawer();
  strings.push(drawer.yaml, drawer.promotionNote);
  for (const op of drawer.sentences) strings.push(op.sentence, op.yaml);
  strings.push(workbench.footer().text);
  for (const text of strings) {
    assert(/^[\x20-\x7e\n]*$/.test(text), `non-ASCII chrome text: ${JSON.stringify(text.slice(0, 60))}`);
  }
  return `modules load under node type-stripping - ${strings.length} chrome strings ASCII-only`;
});

// ---- fixture 2: paint (13 descriptor slots, true sizes, live ink) ----------
await fixture("paint", () => {
  const workbench = bench(FALLBACK_PALETTE);
  assert(workbench.slots.length === 13, `expected 13 slots, found ${workbench.slots.length}`);
  const shape = /<(?:path|rect|circle|line|ellipse|polygon)\b/;
  for (const slot of workbench.slots) {
    const bytes = workbench.slotBytes(slot.id);
    assert(bytes.includes("<svg"), `slot ${slot.id} has no painted glyph`);
    assert(shape.test(bytes), `slot ${slot.id} paints no shape`);
    assert(isResolved(bytes), `slot ${slot.id} still holds a substitution marker`);
  }
  assert(CHROME.barIcon === 28, `bar icon is ${CHROME.barIcon}px, want 28`);
  assert(CHROME.panelIcon === 20, `panel icon is ${CHROME.panelIcon}px, want 20`);
  assert(CHROME.managerWidth === 300, `manager width is ${CHROME.managerWidth}px, want 300`);
  const bar = workbench.slotBytes("bar-audio");
  const panel = workbench.slotBytes("panel-hyprmod");
  assert(bar.includes(FALLBACK_PALETTE.on_backdrop), "bar glyph ink is not the live on_backdrop");
  assert(panel.includes(FALLBACK_PALETTE.on_surface), "panel glyph ink is not the live on_surface");
  return "13 descriptor slots paint - icons 28/20 - manager 300 - live ink drawn as a result";
});

// ---- fixture 3: scope (group-scoped picker only) --------------------------
await fixture("scope", () => {
  const workbench = bench();
  workbench.open("bar-bluetooth");
  const model = workbench.manager();
  assert(model.width === 300, `managerModel is ${model.width}px, want ${CHROME.managerWidth}`);
  assert(model.title.includes("bluetooth"), `managerModel title wrong: ${model.title}`);
  const names = (model.tiles ?? []).map((tile) => tile.variant);
  // the real group: two states x two surface styles (rune for the bar, badge
  // for the panel). The bar renders rune, so the grid is exactly the rune
  // state rows - the style axis selects the set (BUG-003).
  assert(
    names.join(",") === "bluetooth-on,bluetooth-off",
    `bluetooth tiles: ${names.join(",")}`,
  );
  for (const foreign of ["muted", "max", "wifi-full-default", "battery-75", "power-mode-balanced", "mic-on"]) {
    assert(!names.includes(foreign), `group-scoped pick violated: ${foreign} offered in bluetooth`);
  }
  const ringed = (model.tiles ?? []).filter((tile) => tile.ringed).map((tile) => tile.variant);
  assert(ringed.length === 1 && ringed[0] === "bluetooth-on", `live state ring wrong: ${ringed.join(",")}`);
  return `clicking the bluetooth slot offers exactly the rune rows: ${names.join(", ")}`;
});

// ---- fixture 4: swap (tile click inert; style-axis click swaps bytes) ------
await fixture("swap", () => {
  const workbench = bench();
  const volumeBefore = workbench.slotBytes("bar-audio");
  workbench.open("bar-audio");
  const tiles = workbench.manager().tiles ?? [];
  for (const tile of tiles) assert(tile.inert === true, "a variant tile must be inspection-only");
  assert(workbench.tapTile("max").staged === false, "a tile click staged something");
  assert(workbench.stagedCount() === 0, "a tile click staged something - remapping must be impossible");
  assert(workbench.slotBytes("bar-audio") === volumeBefore, "a tile click changed the canvas");
  assert(workbench.variantFor("volume", "volume-medium") === "medium", "the state map moved");

  const liveNetworkState = SLOTS.find((slot) => slot.id === "bar-network").stateKey;
  const before = workbench.slotBytes("bar-network");
  workbench.open("bar-network");
  const axis = workbench.manager().styleAxis?.items ?? [];
  assert(axis.length === 3, `network style axis missing: ${axis.map((i) => i.style).join(",")}`);
  const defaultTiles = (workbench.manager().tiles ?? []).map((tile) => tile.variant);
  assert(
    defaultTiles.every((name) => name.endsWith("-default")),
    `the default grid leaked another style: ${defaultTiles.join(",")}`,
  );
  assert(
    defaultTiles.filter((name) => /^wifi-(?:full|high|medium|low|not-connected)-default$/.test(name)).length === 5,
    `the default grid is not the five signal-level wifi rows: ${defaultTiles.join(",")}`,
  );
  assert(workbench.applyStyle("network", "bold", "wallpaper"), "style switch refused");
  const after = workbench.slotBytes("bar-network");
  assert(before !== after, "style switch did not change the slot");
  assert(
    workbench.variantFor("network", liveNetworkState, "wallpaper") === `${liveNetworkState}-bold`,
    "the style did not re-resolve the descriptor's live state",
  );
  const want = workbench.render("network", `${liveNetworkState}-bold`, "wallpaper");
  assert(after === want, "byte identity broken: canvas bytes != rendered template bytes");
  assert(canonicalize(after) === canonicalize(want), "DOM-to-DOM identity broken");
  const defaultArt = workbench.render("network", `${liveNetworkState}-default`, "wallpaper");
  assert(defaultArt !== want, "the bold row draws the default art - the style axis is inert");
  const ops = workbench.ops();
  assert(ops.length === 1, `style switch did not stage exactly one op (=${ops.length})`);
  assert(
    ops[0].kind === "surfaceStyle" && ops[0].style === "bold" && ops[0].surface === "wallpaper",
    `wrong op recorded: ${JSON.stringify(ops[0])}`,
  );
  const plan = workbench.writeInstructions();
  assert(
    plan.length === 1 && plan[0].kind === "surfaceStyle" && plan[0].group === "network" &&
      plan[0].surface === "wallpaper" && plan[0].style === "bold",
    `the style switch is not exactly one surface_styles write: ${JSON.stringify(plan)}`,
  );
  return "tile clicks inert (remap decree pinned) - network wifi-full default->bold on wallpaper: the state re-resolves to its bold row, bytes swapped, identical, staging +1 surfaceStyle";
});

// ---- fixture 5: surface (same group, two surfaces, two art sets) ----------
await fixture("surface", () => {
  // The real panel's bluetooth row is the settings-panel badge group (the bar
  // descriptor says so), so this ENGINE fixture adds the corpus's own
  // dark-glass bluetooth call site to prove the surface axis still holds.
  const surfaceLayout = [
    ...SLOTS,
    { id: "panel-bluetooth-badge", group: "bluetooth", surface: "dark-glass", stateKey: "bluetooth-on", where: "panel row" },
  ];
  const workbench = new Workbench({ corpus: CORPUS, palette: FALLBACK_PALETTE, layout: surfaceLayout });
  workbench.open("bar-bluetooth");
  const barTile = (workbench.manager().tiles ?? []).find((tile) => tile.ringed);
  workbench.open("panel-bluetooth-badge");
  const panelModel = workbench.manager();
  const panelTile = (panelModel.tiles ?? []).find((tile) => tile.ringed);
  assert(barTile?.variant === "bluetooth-on", `bar live row is ${barTile?.variant}`);
  assert(panelTile?.variant === "bluetooth-on-badge", `panel live row is ${panelTile?.variant}`);
  // surface_styles: the bar takes the rune, the panel takes the badge
  assert(barTile.art.includes("M324 699.5"), "bar bluetooth tile is not the rune drawing");
  assert(!barTile.art.includes("M512 987C774.335 987"), "bar bluetooth tile leaked the badge drawing");
  assert(panelTile.art.includes("M512 987C774.335 987"), "panel bluetooth tile is not the badge drawing");
  assert(workbench.slotBytes("panel-bluetooth-badge").includes("M512 987C774.335 987"), "the panel slot does not paint the badge");
  assert(workbench.slotBytes("bar-bluetooth").includes("M324 699.5"), "the bar slot does not paint the rune");
  assert(panelTile.art.includes(FALLBACK_PALETTE.primary), "the badge row's own tint pin is missing");
  assert(barTile.art.includes(FALLBACK_PALETTE.on_backdrop), "bar bluetooth tile is not on_backdrop ink");
  assert(barTile.art !== panelTile.art, "the two surfaces resolved the same drawing");
  assert(workbench.variantFor("bluetooth", "bluetooth-on", "wallpaper") === "bluetooth-on", "bar style resolution moved");
  assert(workbench.variantFor("bluetooth", "bluetooth-on", "dark-glass") === "bluetooth-on-badge", "panel style resolution moved");
  const other = bench(FALLBACK_PALETTE);
  other.open("panel-display");
  assert(other.manager().surfaceNote?.includes("wallpaper"), "an unserved surface must warn");

  // The flip: selecting the panel's drawing for the bar is one surface_styles
  // write, nothing else (itr v0.5.0 `manifest set-surface-style`).
  const barBefore = workbench.slotBytes("bar-bluetooth");
  assert(
    workbench.applyStyle("bluetooth", "badge", "dark-glass"),
    "the panel should already resolve badge - selecting it must be a no-op, not a refusal",
  );
  assert(workbench.stagedCount() === 0, "selecting the effective style staged a row");
  assert(workbench.applyStyle("bluetooth", "badge", "wallpaper"), "the bar refused the panel drawing");
  const plan = workbench.writeInstructions();
  assert(
    plan.length === 1 &&
      plan[0].kind === "surfaceStyle" &&
      plan[0].group === "bluetooth" &&
      plan[0].surface === "wallpaper" &&
      plan[0].style === "badge",
    `a bluetooth flip must be exactly one surfaceStyle write: ${JSON.stringify(plan)}`,
  );
  const argv = manifestSetSurfaceStyleArgv({
    iconsYaml: "/tmp/icons.yaml",
    group: "bluetooth",
    surface: "wallpaper",
    style: "badge",
  });
  assert(
    argv.join(" ") ===
      "manifest set-surface-style /tmp/icons.yaml --group bluetooth --surface wallpaper --style badge",
    `flip argv wrong: ${argv.join(" ")}`,
  );
  assert(workbench.slotBytes("bar-bluetooth").includes("M512 987C774.335 987"), "the bar did not repaint the badge");
  assert(workbench.slotBytes("panel-bluetooth-badge").includes("M512 987C774.335 987"), "the panel lost its badge");
  // use default: --unset on the same surface only, then the bar's bytes return
  assert(workbench.useDefaultStyle("bluetooth", "wallpaper"), "use default refused");
  const unsets = workbench.writeInstructions();
  assert(
    unsets.length === 1 && unsets[0].kind === "surfaceStyleUnset" &&
      unsets[0].surface === "wallpaper" && unsets[0].group === "bluetooth",
    `use default must be exactly one surfaceStyleUnset: ${JSON.stringify(unsets)}`,
  );
  assert(
    manifestSetSurfaceStyleArgv({
      iconsYaml: "/tmp/icons.yaml",
      group: "bluetooth",
      surface: "wallpaper",
      unset: true,
    }).join(" ") ===
      "manifest set-surface-style /tmp/icons.yaml --group bluetooth --surface wallpaper --unset",
    "unset argv wrong",
  );
  assert(workbench.slotBytes("bar-bluetooth") === barBefore, "falling back to styles[0] did not restore the bar bytes");
  workbench.discard();
  assert(workbench.slotBytes("bar-bluetooth") === barBefore, "discard did not restore the bar bytes");
  return "same group, two surfaces: panel tile = badge, bar tile = rune - both kept - a badge flip on the bar is exactly one set-surface-style write, use default is one --unset and the bytes return";
});

// ---- fixture 6: surface-action (the group inspector's plain style action) --
await fixture("surface-action", () => {
  const workbench = bench();
  const absent = workbench.surfaceStyleAction("bluetooth", "badge", "dark-glass");
  assert(absent?.available === false, "the action must be absent when the surface already draws the style");
  assert(absent?.current === "badge", `the current pick is ${absent?.current}`);

  const action = workbench.surfaceStyleAction("bluetooth", "badge", "wallpaper");
  assert(action?.label === "Use badge on wallpaper", `the action label is ${action?.label}`);
  assert(action?.current === "rune" && action?.defaultStyle === "rune", "the action lost the current/default style");
  assert(action?.available === true && action?.staged === false, "the action did not start available and unstaged");

  assert(workbench.applyStyle("bluetooth", "badge", "wallpaper"), "the action refused a served surface");
  assert(workbench.styleOf("bluetooth", "wallpaper") === "badge", "the preview did not resolve the staged style");
  const plan = workbench.writeInstructions();
  assert(
    plan.length === 1 && plan[0].kind === "surfaceStyle" &&
      plan[0].group === "bluetooth" && plan[0].surface === "wallpaper" && plan[0].style === "badge",
    `the action is not exactly one surfaceStyle write: ${JSON.stringify(plan)}`,
  );
  const staged = workbench.surfaceStyleAction("bluetooth", "badge", "wallpaper");
  assert(staged?.available === false && staged?.staged === true, "the staged pick is not marked/absent");
  assert(!workbench.applyStyle("bluetooth", "badge", "solid"), "an unserved surface was accepted");
  assert(workbench.stagedCount() === 1, "the refusal changed staging");
  return "the group inspector action is absent when selected, stages exactly one surfaceStyle, resolves the preview, and refuses an unserved surface";
});

// ---- fixture: spot-inspector (the one-stop icon edit, REQ-024) ------------
await fixture("spot-inspector", () => {
  const layout = [
    { id: "panel-wifi", group: "wifi-radio", surface: "dark-glass", stateKey: "wifi", where: "panel row" },
    { id: "bar-network", group: "wifi", surface: "wallpaper", stateKey: "full", where: "bar slot" },
  ];
  const workbench = new Workbench({ corpus: structuredClone(LIBRARY_CORPUS), layout });
  const radioSlot = {
    consumer: "bar",
    consumerLabel: "Bar",
    panel: "panel-settings",
    panelLabel: "Settings",
    id: "panel-wifi",
    group: "wifi-radio",
    surface: "dark-glass",
    state: "wifiRadioStateKey",
    kind: "row",
  };
  const wifiSlot = {
    consumer: "bar",
    consumerLabel: "Bar",
    panel: "panel-settings-wifi",
    panelLabel: "Wi-Fi settings",
    id: "bar-network",
    group: "wifi",
    surface: "wallpaper",
    state: "networkWifiStateKey",
    kind: "slot",
  };

  const model = spotInspectorModel(workbench, radioSlot, "badge", workbench.slot("panel-wifi")?.stateKey);
  assert(model.style.styles.join(",") === "badge", `wifi-radio styles moved: ${model.style.styles.join(",")}`);
  assert(model.style.selected === "badge" && model.style.canAddStyle, "the spot's style axis is not selected/addable");
  assert(model.style.action?.available === false, "the use action is offered when the surface already draws the style");
  assert(model.addStyleLabel === "+ style", `the add-style label moved: ${model.addStyleLabel}`);
  assert(model.editLabel === "Edit this icon" && model.loadArtLabel === "Load art into badge", "the spot edit/load labels moved");
  assert(model.state.key === "wifi" && model.state.source === "live", "the spot did not read the live state key");
  const wifi = model.candidates.find((candidate) => candidate.group === "wifi");
  assert(wifi?.guard.ok === false, "the wifi group was not refused for the wifi-radio state");
  assert(wifi?.guard.message === SPOT_STATE_OWNED_WARNING, "the state-vocabulary refusal copy moved");

  const use = spotInspectorModel(workbench, wifiSlot, "badge", workbench.slot("bar-network")?.stateKey);
  assert(use.style.action?.label === "Use badge on wallpaper", `the use action label moved: ${use.style.action?.label}`);
  assert(use.style.action?.available === true && use.style.current === "bare", "the use action is not offered from the spot");
  assert(workbench.applyStyle("wifi", "badge", "wallpaper"), "the spot action refused a served surface");
  assert(workbench.styleOf("wifi", "wallpaper") === "badge", "the spot action did not stage the surface style");

  const edit = workbench.openDrawing("wifi-radio", "wifi", "badge", "dark-glass");
  assert(edit.mode === "tokens" && edit.tokens?.group === "wifi-radio" && edit.tokens?.variant === "wifi", "Edit this icon did not open the spot's row");
  const back = spotInspectorModel(workbench, radioSlot, "badge", "wifi");
  assert(back.group === "wifi-radio" && back.state.key === "wifi" && back.style.selected === "badge", "Back to spot lost the selection");
  return "wifi-radio shows its one style and + style, the use action stages from the spot, Edit opens the spot row, Back keeps it, and wifi is refused for state wifi";
});

// ---- fixture 7: import (scope, ladder, placeholders, style, new group) ----
await fixture("import", () => {
  const workbench = bench();
  const star =
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">' +
    '<path d="M12 2.5l2.6 6.2 6.7.5-5.1 4.4 1.6 6.6L12 16.7l-5.8 3.5 1.6-6.6L2.7 9.2l6.7-.5z" fill="#e3e1e9"/></svg>';
  assert(
    workbench.importVariant("bluetooth", "star", star, { COLOR_FOREGROUND: "COLOR_FOREGROUND" }, "wallpaper"),
    "importVariant failed",
  );
  let ops = workbench.ops();
  assert(ops.length === 1 && ops[0].kind === "import", "import did not stage exactly one op");
  workbench.open("bar-bluetooth");
  let managerModel = workbench.manager();
  const tile = (managerModel.tiles ?? []).find((entry) => entry.variant === "star");
  assert(tile, "staged import tile missing from the bluetooth grid");
  assert(tile.staged, "import tile not marked staged");
  assert(
    (managerModel.tiles ?? []).length === 3,
    `bluetooth rune grid + the imported row should have 3 tiles, has ${(managerModel.tiles ?? []).length}`,
  );
  assert(tile.art.includes(FALLBACK_PALETTE.on_backdrop), "imported tile not rendered in the slot's computed ink");
  workbench.open("bar-audio");
  assert(!(workbench.manager().tiles ?? []).some((entry) => entry.variant === "star"), "imported bluetooth tile leaked into the volume picker");

  // ladder through the REAL path: geometry-identical files -> one template + OPACITY_*
  const arc =
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">' +
    '<path d="M4 12h6" stroke="#e3e1e9" stroke-width="2" fill-opacity="OPACITY_PLACEHOLDER"/></svg>';
  workbench.open("bar-audio");
  workbench.beginDrop();
  const proposal = workbench.propose([
    arc.replace("OPACITY_PLACEHOLDER", "0.5"),
    arc.replace("OPACITY_PLACEHOLDER", "1"),
  ]);
  assert(proposal.ladder?.count === 2, "ladder not detected for geometry-identical files");
  managerModel = workbench.manager();
  assert(managerModel.nameStep?.ladderNote?.includes("Ladder detected"), "ladder note missing in the import step");
  const opacityFields = (managerModel.nameStep?.fields ?? []).filter((field) => field.token.startsWith("OPACITY_"));
  assert(opacityFields.length >= 2, "OPACITY_* params not proposed for the ladder");
  workbench.close();

  // placeholders: icme's core job, first-class on every variant tile.
  // volume/max draws the canonical strips template: COLOR_FOREGROUND + ARC_1.
  workbench.open("bar-audio");
  managerModel = workbench.manager();
  assert((managerModel.tiles ?? []).some((entry) => entry.variant === "max"), "volume max tile missing");
  workbench.openTokens("max");
  managerModel = workbench.manager();
  assert((managerModel.tokens?.fields ?? []).length === 2, `volume max should list 2 tokens, has ${(managerModel.tokens?.fields ?? []).length}`);
  const colorField = (managerModel.tokens?.fields ?? []).find((field) => field.token === "COLOR_FOREGROUND");
  assert(colorField?.family === "color" && colorField.surfaceOwned === true, "COLOR_FOREGROUND must be surface-owned, not a role pin");
  assert(colorField.options === undefined, "COLOR_FOREGROUND must not offer role options");
  const opacityField = (managerModel.tokens?.fields ?? []).find((field) => field.token === "OPACITY_ARC_1");
  assert(opacityField?.family === "opacity", "OPACITY tokens must offer a numeric input");
  assert(
    workbench.stageTokens("volume", "max", { OPACITY_ARC_1: "0.35" }),
    "placeholder pins did not stage",
  );
  assert(workbench.ops().some((op) => op.kind === "tokens" && op.variant === "max"), "placeholder pins did not stage");
  workbench.open("bar-audio");
  managerModel = workbench.manager();
  const maxTile = (managerModel.tiles ?? []).find((entry) => entry.variant === "max");
  assert(maxTile?.art.includes('opacity="0.35"'), "the OPACITY pin did not reach the tile bytes");
  assert(maxTile?.art.includes(FALLBACK_PALETTE.on_backdrop), "the surface ink did not reach the tile bytes");
  assert(maxTile?.staged, "a pinned variant must be marked staged");

  // style axis on the real styled group (network declares default/bold/rounded):
  // NAME-ONLY creation, then load one SVG per state
  workbench.open("bar-network");
  managerModel = workbench.manager();
  assert(managerModel.styleAxis?.canAddStyle, "the + style entry point is missing");
  workbench.beginNewStyle();
  managerModel = workbench.manager();
  assert(managerModel.newStyle?.nameLabel === "Style name", "style form missing the name field");
  assert(
    managerModel.newStyle !== undefined &&
      Object.keys(managerModel.newStyle).sort().join(",") === "nameLabel,note",
    "style form must offer nothing but the name (owner decree: no stroke/line knobs)",
  );
  const beforeStyle = workbench.ops().length;
  assert(workbench.createStyle("network", "sharp"), "style creation refused");
  assert(workbench.ops().length === beforeStyle + 1, "style creation did not stage exactly one op");
  const drop = workbench.beginStyleDrop("network", "wallpaper", "sharp");
  assert(drop.drop?.target === "network/sharp", `load step must name the group/style target, got ${drop.drop?.target}`);
  assert(drop.drop?.load === true, "load step must be the art-load path");
  workbench.open("bar-network");
  const sharp = (workbench.manager().styleAxis?.items ?? []).find((item) => item.style === "sharp");
  assert(sharp, "staged style missing from the style axis");
  assert(sharp.staged, "staged style not marked on the axis");

  const triangle =
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">' +
    '<path d="M12 3l9 18H3z" fill="#e3e1e9"/></svg>';
  assert(
    workbench.loadStyleArt("network", "sharp", "wifi-medium-default", triangle, { COLOR_FOREGROUND: "COLOR_FOREGROUND" }, "wallpaper"),
    "style art load failed",
  );
  workbench.open("bar-network");
  assert(
    (workbench.manager().styleAxis?.items ?? []).some((item) => item.style === "sharp"),
    "axis lost the staged style after the art load",
  );
  assert(workbench.applyStyle("network", "sharp"), "clicking the staged style did not apply it");
  const medium = workbench.render("network", "wifi-medium-default", "wallpaper", "sharp");
  assert(medium.includes("M12 3l9 18"), "loaded style art did not reach the rendered bytes");
  const networkBytes = workbench.slotBytes("bar-network");
  assert(networkBytes.includes("stroke-dasharray"), "a state without loaded art under a new style must show the empty placeholder");
  const sharpTiles = workbench.manager().tiles ?? [];
  const lowTile = sharpTiles.find((entry) => entry.state === "wifi-low");
  assert(lowTile?.variant === "wifi-low-sharp", `the staged style tile is ${lowTile?.variant}`);
  assert(lowTile?.art.includes("stroke-dasharray"), "an unloaded state under a user style must show the empty placeholder");
  assert(
    sharpTiles.every((entry) => entry.variant.endsWith("-sharp")),
    `the staged style grid kept another style's rows: ${sharpTiles.map((entry) => entry.variant).join(",")}`,
  );
  const mediumTile = sharpTiles.find((entry) => entry.state === "wifi-medium");
  assert(mediumTile?.art.includes("M12 3l9 18"), "the loaded state art is missing from the staged style grid");

  // new category: first-class
  const before = workbench.ops().length;
  assert(workbench.createGroup("email", "wallpaper", ["wallpaper", "dark-glass"]), "createGroup failed");
  assert(workbench.ops().length === before + 1, "new category did not stage");
  const row = workbench.ops().find((op) => op.kind === "newGroup");
  assert(row?.yaml.includes("email:") && row?.yaml.includes("serves"), "new-group yaml row missing");
  workbench.close();
  return "import staged into bluetooth only - ladder = one template + OPACITY_* - pins staged on volume max - style created name-only then art loaded on network - new category staged";
});

// ---- fixture: staged-feedback (BUG-006) ---------------------------------
await fixture("staged-feedback", async () => {
  assert(
    STAGED_TOAST === "Staged — Save & regenerate to apply",
    `the generic staged toast moved: ${STAGED_TOAST}`,
  );
  assert(
    stagedStyleToast("wallpaper", "badge") === "Staged: wallpaper now draws badge — Save & regenerate",
    `the use-style toast does not name the result: ${stagedStyleToast("wallpaper", "badge")}`,
  );
  assert(reviewChangesLabel(0) === "review changes", `empty review label moved: ${reviewChangesLabel(0)}`);
  assert(reviewChangesLabel(2) === "review changes (2)", `review label lost its count: ${reviewChangesLabel(2)}`);

  const workbench = bench();
  assert(workbench.footer().staged === 0 && workbench.footer().saveStaged === false, "the bench starts with staged emphasis");
  const calls = [];
  const writer = {
    async apply(plan) {
      calls.push(plan);
    },
  };
  assert(workbench.applyStyle("bluetooth", "badge", "wallpaper"), "the style pick refused");
  assert(workbench.footer().staged === 1, `the footer did not count the style pick: ${workbench.footer().staged}`);
  assert(workbench.footer().text.includes("1 staged"), `the footer text lost the count: ${workbench.footer().text}`);
  assert(workbench.footer().saveStaged === true, "the save button did not enter its staged state");
  assert(workbench.footer().reviewLabel === "review changes (1)", `review changes lost the count: ${workbench.footer().reviewLabel}`);
  workbench.stageTokens("volume", "max", { COLOR_FOREGROUND: "error" });
  assert(workbench.footer().staged === 2, `the footer did not count the pin edit: ${workbench.footer().staged}`);
  assert(calls.length === 0, "staging called the writer - staging must never write");
  assert(workbench.writeInstructions().length >= 2, "staging did not leave a pending write plan");
  assert(workbench.stagedCount() === 2, "staging did not leave the ops pending");
  const result = await workbench.save(writer);
  assert(result.ok, `save failed: ${result.error}`);
  assert(calls.length === 1, "save is not the first writer call");
  assert(workbench.footer().staged === 0 && workbench.footer().saveStaged === false, "the staged emphasis survived save");
  return "generic + use-style toasts pinned; footer count, staged flag and review count update per staging op; staging left the fake writer untouched and Save made the only call";
});

// ---- fixture 7: save (diff, typed verb plan, staging cleared) ------------
await fixture("save", async () => {
  const workbench = bench();
  const star =
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">' +
    '<path d="M12 2.5l2.6 6.2 6.7.5-5.1 4.4 1.6 6.6L12 16.7l-5.8 3.5 1.6-6.6L2.7 9.2l6.7-.5z" fill="#e3e1e9"/></svg>';
  workbench.importVariant("bluetooth", "star", star, { COLOR_FOREGROUND: "COLOR_FOREGROUND" }, "wallpaper");
  workbench.stageTokens("volume", "max", { COLOR_FOREGROUND: "error" });
  const drawer = workbench.drawer();
  assert(drawer.yaml.includes("icons.yaml"), "drawer diff missing icons.yaml");
  assert(workbench.ops().length > 0, "nothing staged before save");
  assert(workbench.footer().saveEnabled, "save enabled with staging present");
  let written = null;
  const writer = {
    async apply(plan) {
      written = plan;
    },
  };
  const result = await workbench.save(writer);
  assert(result.ok, `save failed: ${result.error}`);
  assert(written !== null && written.ops.length === 2, "the writer did not receive the staged rows");
  assert(
    written.writes.map((write) => write.kind).join(",") === "variant,template,pin",
    `the write plan is not variant -> template -> pin: ${written.writes.map((write) => write.kind).join(",")}`,
  );
  const importRow = written.writes.find((write) => write.kind === "variant");
  assert(importRow.variant === "star" && importRow.group === "bluetooth", "the import row is not the add-variant verb payload");
  // bluetooth declares the rune/badge axis, so a new row must name its style
  assert(importRow.style === "rune", `a styled group's row must carry --style (got ${importRow.style})`);
  assert(workbench.ops().length === 0, "staging not cleared by save");
  assert(result.pipeline.join(",") === "writing,saved,regenerating,refreshed", `pipeline sequence wrong: ${result.pipeline.join(",")}`);
  assert(workbench.footer().text.includes("nothing staged"), "footer did not reset after save");
  assert(workbench.group("bluetooth")?.variants.star !== undefined, "imported variant did not join the model on save");
  assert(workbench.variantFor("bluetooth", "star") === "star", "the imported row does not resolve");
  assert(workbench.drawer().sentences.length === 0, "drawer still lists staged changes after save");
  return "diff shown - plan variant -> template -> pin - pipeline writing->saved->regenerating->refreshed - staging cleared - star became a real row";
});

// ---- fixture 8: byteidentity (deterministic family-typed substitution) ---
await fixture("byteidentity", () => {
  const workbench = bench(FALLBACK_PALETTE);
  const env = workbench.envFull("network", "wifi-medium-default", "wallpaper");
  const bytes = workbench.render("network", "wifi-medium-default", "wallpaper");
  assert(!/\{\{/.test(bytes), "unsubstituted token left in rendered bytes");
  assert(
    (bytes.match(/fill-opacity=/g) ?? []).length === 4,
    "same-strips decree violated: the wifi drawing must paint all four arcs",
  );
  assert(bytes.split('fill-opacity="0.5"').length - 1 === 2, "today's ladder violated: medium must dim exactly the outer two arcs");
  assert(bytes.split('fill-opacity="1"').length - 1 === 2, "the inner two arcs must stay fully painted");
  assert(bytes === workbench.render("network", "wifi-medium-default", "wallpaper"), "substitution is not deterministic");
  assert(canonicalize(canonicalize(bytes)) === canonicalize(bytes), "serialization is not a fixpoint");
  assert(env.COLOR_FOREGROUND === "on_backdrop", `surface ink role wrong: ${env.COLOR_FOREGROUND}`);
  assert(env.OPACITY_ARC_1 === "0.5", "row params did not reach the mapping table");
  const bold = workbench.render("network", "wifi-medium-bold", "wallpaper");
  assert(bold !== bytes, "the bold row is the default drawing");
  assert(!/\{\{/.test(bold), "the bold row is not fully substituted");
  assert(canonicalize(canonicalize(bold)) === canonicalize(bold), "the bold row is not a serialization fixpoint");
  return "substitute() family-typed + deterministic; network = same-strip outside-in dimming ladder on the real corpus art (4 arcs, 2 dimmed)";
});

// ---- fixture 9: corpus (v1.2.0 reader + structure survives no art) --------
await fixture("corpus", () => {
  const workbench = new Workbench({ corpus: V12_CORPUS, palette: FALLBACK_PALETTE, layout: SLOTS });
  assert(workbench.group("network") !== undefined, "the v1.2.0 corpus dropped the network group");
  assert(Object.keys(workbench.groups).length === 23, `v1.2.0 groups: ${Object.keys(workbench.groups).length}`);
  const bytes = workbench.slotBytes("bar-network");
  assert(bytes.includes("<svg"), "the network bar slot did not paint");
  assert(isResolved(bytes), "the network bar slot still holds a substitution marker");
  assert(workbench.variantsOf("network").length === 23, "the v1.2.0 network row count moved");
  assert(workbench.variantFor("network", "wifi-medium") === "wifi-medium-default", "the network state table moved");
  // the old failure mode: the show subprocess had not answered yet. Structure
  // must exist (no "corpus has no group"), art may legitimately be empty.
  const structural = new Workbench({ corpus: buildCorpus(V12_ROWS, {}), layout: SLOTS });
  assert(structural.missing("network") === false, "a structure-only corpus dropped the group");
  assert(Object.keys(structural.groups).length === 23, "a structure-only corpus dropped groups");
  assert(structural.slotBytes("bar-network") === "", "structure-only art should be empty until the show lands");
  return "v1.2.0 fixture: 23 groups, network present, 13 descriptor slots resolve; structure survives a missing art table";
});

// ---- fixture 10: placeholder (insert into existing art + pin) -------------
await fixture("placeholder", async () => {
  const workbench = bench(FALLBACK_PALETTE);
  const before = workbench.render("volume", "lowest", "wallpaper");
  const added = workbench.addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: "COLOR_HIGHLIGHT",
    role: "primary",
  });
  assert(added.ok, `add placeholder refused: ${added.reason}`);
  assert((added.shapeIds ?? []).join(",") === "1", `touched shapes: ${(added.shapeIds ?? []).join(",")}`);
  const inserted = workbench.render("volume", "lowest", "wallpaper");
  assert(inserted.includes(FALLBACK_PALETTE.primary), "the inserted token did not take the pinned role");
  assert(!/\{\{/.test(inserted), "the inserted token is unresolved");
  const plan = workbench.writeInstructions();
  assert(
    plan.map((write) => write.kind).join(",") === "placeholder,pin",
    `placeholder plan order: ${plan.map((write) => write.kind).join(",")}`,
  );
  assert(
    plan[0].kind === "placeholder" &&
      plan[0].templateRel === "volume/lowest/default/icon.svg" &&
      plan[0].shapeIds.join(",") === "1" &&
      plan[0].token === "COLOR_HIGHLIGHT",
    `placeholder write wrong: ${JSON.stringify(plan[0])}`,
  );
  assert(
    plan[1].kind === "pin" && plan[1].token === "COLOR_HIGHLIGHT" && plan[1].value === "primary",
    `pin write wrong: ${JSON.stringify(plan[1])}`,
  );
  let written = null;
  const saved = await workbench.save({
    async apply(next) {
      written = next;
    },
  });
  assert(saved.ok, `save failed: ${saved.error}`);
  assert(written !== null && written.writes.map((write) => write.kind).join(",") === "placeholder,pin", "writer plan wrong");
  assert(workbench.render("volume", "lowest", "wallpaper") !== before, "the saved art did not change");
  assert(
    workbench.tokenFields("volume", "lowest", "wallpaper").some((field) => field.token === "COLOR_HIGHLIGHT"),
    "the saved placeholder is missing from the editor",
  );
  const opacityBench = bench();
  const opacity = opacityBench.addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: "OPACITY_EXTRA",
    attr: "fill-opacity",
    value: "0.4",
  });
  assert(opacity.ok, `OPACITY insertion refused: ${opacity.reason}`);
  assert(
    opacityBench.writeInstructions().map((write) => write.kind).join(",") === "placeholder,pin",
    "an OPACITY insertion must rewrite the template then pin its numeric value",
  );
  return "COLOR_* inserted at shape 1 then pinned to primary: render truth, template -> pin plan, save joins it; OPACITY_* now inserts too (itr v0.6.0)";
});


// ---- fixture 10b: state selection + pin scopes (REQ-026) -----------------
await fixture("state-scope", async () => {
  const workbench = bench(FALLBACK_PALETTE);
  const start = workbench.open("bar-network");
  const stateMap = start.stateMap;
  const full = workbench.openDrawing("network", "wifi-full", "default", "wallpaper", "tiles");
  assert(
    full.library?.group === "network" &&
      full.library?.state === "wifi-full" &&
      full.library?.style === "default" &&
      full.library?.surface === "wallpaper",
    `full navigation moved the spot/style/surface: ${JSON.stringify(full.library)}`,
  );
  assert(full.stateKey === "wifi-full" && full.title === "network - wifi-full", "the header did not name the selected state");
  assert(JSON.stringify(full.stateMap) === JSON.stringify(stateMap), "navigation moved the fixed state map");
  const high = workbench.openDrawing("network", "wifi-high", "default", "wallpaper", "tiles");
  assert(
    high.library?.state === "wifi-high" &&
      high.library?.group === "network" &&
      high.library?.style === "default" &&
      high.library?.surface === "wallpaper",
    "high navigation did not keep the spot/style/surface",
  );
  assert(JSON.stringify(high.stateMap) === JSON.stringify(stateMap), "high navigation moved the state map");
  assert(workbench.stagedCount() === 0, "state navigation staged something");
  const medium = workbench.openDrawing("network", "wifi-medium", "default", "wallpaper", "tiles");
  assert(medium.library?.state === "wifi-medium" && medium.stateKey === "wifi-medium", "medium navigation lost the state");
  assert(JSON.stringify(medium.stateMap) === JSON.stringify(stateMap), "medium navigation moved the state map");
  assert(
    workbench.variantFor("network", "wifi-medium", "wallpaper") === "wifi-medium-default",
    "state navigation re-pointed the state map",
  );

  const token = "OPACITY_ARC_4";
  workbench.stageScopedTokens("network", "wifi-low-default", "default", {
    [token]: { value: "0.25", scope: "drawing" },
  });
  assert(workbench.writeInstructions().length === 1, "drawing scope did not write exactly one variant pin");
  workbench.stageScopedTokens("network", "wifi-low-default", "default", {
    [token]: { value: "0.25", scope: "style" },
  });
  const stylePlan = workbench.writeInstructions();
  assert(
    stylePlan.length === 1 &&
      stylePlan[0].kind === "stylePin" &&
      stylePlan[0].style === "default" &&
      stylePlan[0].token === token &&
      stylePlan[0].value === "0.25",
    `style scope plan wrong: ${JSON.stringify(stylePlan)}`,
  );
  workbench.stageScopedTokens("network", "wifi-low-default", "default", {
    [token]: { value: "0.25", scope: "group" },
  });
  const groupPlan = workbench.writeInstructions();
  assert(
    groupPlan.length === 1 && groupPlan[0].kind === "groupPin" && groupPlan[0].value === "0.25",
    `group scope plan wrong: ${JSON.stringify(groupPlan)}`,
  );
  const field = workbench
    .tokenFields("network", "wifi-low-default", "wallpaper", "default")
    .find((entry) => entry.token === token);
  assert(field?.origin === "group pin (staged)" && field?.scope === "group", "the group pin origin/scope is wrong");
  const preview = workbench.previewTokens(
    "network",
    "wifi-low-default",
    "wallpaper",
    "default",
    { [token]: "0.25" },
    { [token]: "group" },
  );
  assert(preview === workbench.render("network", "wifi-low-default", "wallpaper"), "the group preview is not Save's render");

  const saved = await workbench.save({ async apply() {} });
  assert(saved.ok && workbench.stagedCount() === 0, `group pin save failed: ${saved.error}`);
  assert(JSON.stringify(workbench.manager().stateMap ?? stateMap) === JSON.stringify(stateMap), "saving moved the state map");
  const { rows: rawRows } = loadCorpus();
  const reloadRows = structuredClone(rawRows);
  reloadRows.network.mappings[token] = "0.25";
  workbench.setCorpus(buildCorpus(reloadRows, artFromShow(fixtureShow(reloadRows))));
  assert(workbench.envFor("network", "wallpaper")[token] === "0.25", "the reloaded corpus lost the group pin");
  assert(
    workbench.render("network", "wifi-low-default", "wallpaper").includes('fill-opacity="0.25"'),
    "the reloaded group pin did not reach the bytes",
  );
  return `full -> high -> medium keeps network/default/wallpaper; style scope is one style pin; group pin survives reload; state map fixed`;
});


// ---- fixture 10c: computed - no pin (BUG-007) ---------------------------
await fixture("computed-unpin", async () => {
  const { rows: baseRows } = loadCorpus();
  const rows = structuredClone(baseRows);
  delete rows.battery.mappings.COLOR_ACCENT;
  const charged = rows.battery.variants.find((entry) => entry.name === "battery-0-charging");
  charged.mappings.COLOR_ACCENT = "error";
  const workbench = new Workbench({
    corpus: buildCorpus(rows, artFromShow(fixtureShow(rows))),
    layout: SLOTS,
    palette: FALLBACK_PALETTE,
  });
  const group = "battery";
  const variant = "battery-0-charging";
  const token = "COLOR_ACCENT";
  const pinned = workbench.render(group, variant, "wallpaper");
  const fieldBefore = workbench.tokenFields(group, variant, "wallpaper").find((entry) => entry.token === token);
  assert(fieldBefore?.value === "error" && fieldBefore?.origin === "variant pin", "the disk variant pin is not the field value");
  assert(
    workbench.previewTokens(group, variant, "wallpaper", "default", { [token]: "" }, { [token]: "drawing" }) !== pinned,
    "computed did not change the preview away from the pin",
  );
  workbench.stageScopedTokens(group, variant, "default", { [token]: { value: "", scope: "drawing" } });
  const plan = workbench.writeInstructions();
  assert(plan.length === 1 && plan[0].kind === "pinUnset", `the computed plan is ${JSON.stringify(plan)}`);
  assert(
    workbench.previewTokens(group, variant, "wallpaper", "default", { [token]: "" }, { [token]: "drawing" }) ===
      workbench.render(group, variant, "wallpaper"),
    "the computed preview is not Save's render",
  );
  let captured;
  const saved = await workbench.save({ async apply(next) { captured = next; } });
  assert(saved.ok, `the unset save failed: ${saved.error}`);
  assert(captured?.writes[0]?.kind === "pinUnset", "the writer did not receive the unset");
  const fieldAfter = workbench.tokenFields(group, variant, "wallpaper").find((entry) => entry.token === token);
  assert(fieldAfter?.value === "" && fieldAfter?.origin === "computed", "the field is not computed after Save");
  const reloadRows = structuredClone(baseRows);
  delete reloadRows.battery.mappings.COLOR_ACCENT;
  delete reloadRows.battery.variants.find((entry) => entry.name === variant).mappings.COLOR_ACCENT;
  workbench.setCorpus(buildCorpus(reloadRows, artFromShow(fixtureShow(reloadRows))));
  const reloaded = workbench.tokenFields(group, variant, "wallpaper").find((entry) => entry.token === token);
  assert(reloaded?.value === "" && reloaded?.origin === "computed", "the reloaded fixture still carries a pin");
  return "disk variant pin -> computed stages one unset; preview, Save argv and reload all show no pin";
});

// ---- fixture 10d: immediate apply editor flows (REQ-030) -----------------
await fixture("immediate-apply", async () => {
  const rows = structuredClone(LIBRARY_ROWS);
  const workbench = new Workbench({
    corpus: buildCorpus(rows, artFromShow(fixtureShow(rows, LIBRARY_FIXTURES))),
    layout: SLOTS,
    palette: FALLBACK_PALETTE,
  });
  const clickStyleColor = (color) => {
    const choice = workbench.colorTokenChoice(
      "wifi",
      "full-badge",
      "dark-glass",
      "badge",
      color,
      { scope: "style", shapeId: 1 },
    );
    return workbench.addPlaceholder({
      group: "wifi",
      variant: "full-badge",
      shapeId: 1,
      token: choice.token,
      ...(color === "" ? {} : { role: color }),
      pin: color === "" ? false : choice.pin,
      scope: "style",
      style: "badge",
    });
  };
  assert(clickStyleColor("primary").ok, "the immediate style color click was refused");
  assert(
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
    "the immediate style color did not reach the preview",
  );
  const plan = JSON.stringify(workbench.writeInstructions());
  assert(
    clickStyleColor("primary").ok && JSON.stringify(workbench.writeInstructions()) === plan,
    "clicking the already-current color changed staging",
  );
  const recolor = clickStyleColor("error");
  assert(
    recolor.ok && recolor.svgWrites === 0 &&
      workbench.writeInstructions().filter((write) => write.kind === "stylePin").length === 1,
    "the re-color did not edit just the style rule",
  );
  assert(
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error),
    "the re-colored preview did not update",
  );
  const choice = workbench.opacityTokenChoice(
    "wifi",
    "full-badge",
    "dark-glass",
    "badge",
    2,
    "fill-opacity",
    "0.4",
  );
  assert(
    workbench.stageScopedTokens("wifi", "full-badge", "badge", {
      [choice.token]: { value: "0.4", scope: "drawing" },
    }),
    "the live opacity apply was refused",
  );
  assert(
    workbench.render("wifi", "full-badge", "dark-glass").includes('fill-opacity="0.4"'),
    "the live opacity did not reach the preview",
  );
  assert(
    parseOpacityDraft("0.").ok === false &&
      parseOpacityDraft("").ok === false &&
      parseOpacityDraft("1.5").ok === false,
    "invalid opacity text was accepted",
  );
  return "color clicks apply at style scope immediately (same color is a no-op, recolor edits one rule) and valid opacity applies live; invalid drafts are refused";
});

// ---- fixture 10e: before→after + per-change revert (REQ-031) --------------
await fixture("revert-apply", async () => {
  const rows = structuredClone(LIBRARY_ROWS);
  const workbench = new Workbench({
    corpus: buildCorpus(rows, artFromShow(fixtureShow(rows, LIBRARY_FIXTURES))),
    layout: SLOTS,
    palette: FALLBACK_PALETTE,
  });
  const plan = () => JSON.stringify(workbench.writeInstructions());
  const preRender = workbench.render("wifi", "full-badge", "dark-glass");
  const prePlan = plan();

  // Style color: a new style rule + normalization rewrites revert cleanly.
  const styleSnapshot = workbench.captureStaging();
  const styleChoice = workbench.colorTokenChoice(
    "wifi",
    "low-badge",
    "dark-glass",
    "badge",
    "primary",
    { scope: "style", shapeId: 1 },
  );
  assert(
    workbench.addPlaceholder({
      group: "wifi",
      variant: "low-badge",
      shapeId: 1,
      token: styleChoice.token,
      role: "primary",
      pin: styleChoice.pin,
      scope: "style",
      style: "badge",
    }).ok && plan() !== prePlan,
    "style color apply did not stage a change",
  );
  workbench.restoreStaging(styleSnapshot);
  assert(
    plan() === prePlan && workbench.render("wifi", "full-badge", "dark-glass") === preRender,
    "style color revert left staging or art behind",
  );

  // Drawing color: revert restores the exact pre-apply plan.
  const colorSnapshot = workbench.captureStaging();
  const colorChoice = workbench.colorTokenChoice(
    "wifi",
    "full-badge",
    "dark-glass",
    undefined,
    "error",
  );
  assert(
    workbench.addPlaceholder({
      group: "wifi",
      variant: "full-badge",
      shapeId: 1,
      token: colorChoice.token,
      role: "error",
      pin: colorChoice.pin,
    }).ok && plan() !== prePlan,
    "drawing color apply did not stage a change",
  );
  workbench.restoreStaging(colorSnapshot);
  assert(plan() === prePlan && workbench.stagedCount() === 0, "drawing color revert left staging behind");

  // Drawing opacity: revert removes the live opacity staging.
  const opacitySnapshot = workbench.captureStaging();
  const opacityChoice = workbench.opacityTokenChoice(
    "wifi",
    "full-badge",
    "dark-glass",
    "badge",
    2,
    "fill-opacity",
    "0.4",
  );
  assert(
    workbench.stageScopedTokens("wifi", "full-badge", "badge", {
      [opacityChoice.token]: { value: "0.4", scope: "drawing" },
    }) && plan() !== prePlan,
    "drawing opacity apply did not stage a change",
  );
  workbench.restoreStaging(opacitySnapshot);
  assert(
    plan() === prePlan && workbench.render("wifi", "full-badge", "dark-glass") === preRender,
    "drawing opacity revert left staging or art behind",
  );

  assert(
    colorChangeStatus("Shape 2", "inverse_primary", "accent") ===
      "Shape 2: inverse_primary → accent" &&
      opacityChangeStatus("Shape 2", "fill-opacity", "0.5", "0.25") ===
        "Shape 2: fill-opacity 0.5 → 0.25" &&
      styleColorChangeStatus("badge", 4, "Background", "surface_container_high", "inverse_primary") ===
        "badge style (4 drawings) · Background: surface_container_high → inverse_primary · new drawings in this style follow automatically." &&
      styleOpacityChangeStatus("badge", 4, "fill-opacity", "0.5", "0.25") ===
        "badge style (4 drawings) · fill-opacity: 0.5 → 0.25 · new drawings in this style follow automatically.",
    "before→after status copy is wrong",
  );
  assert(
    revertedStatus("Shape 2", "inverse_primary") === "Reverted: Shape 2 back to inverse_primary",
    "revert status copy is wrong",
  );
  return "before→after copy covers shape/style color + opacity; reverting style color, drawing color and drawing opacity restores the exact pre-apply plan with no leftover pins/rewrites";
});

// ---- fixture 10f: Remove undoes a style apply (BUG-011) ------------------
await fixture("style-remove-undo", async () => {
  const names = ["full-badge", "high-badge", "medium-badge", "low-badge"];
  const badges = () => {
    const rows = structuredClone(LIBRARY_ROWS);
    const workbench = new Workbench({
      corpus: buildCorpus(rows, artFromShow(fixtureShow(rows, LIBRARY_FIXTURES))),
      layout: SLOTS,
      palette: FALLBACK_PALETTE,
    });
    const apply = (color, variant = "low-badge") => {
      const choice = workbench.colorTokenChoice(
        "wifi",
        variant,
        "dark-glass",
        "badge",
        color,
        { scope: "style", shapeId: 1 },
      );
      const result = workbench.addPlaceholder({
        group: "wifi",
        variant,
        shapeId: 1,
        token: choice.token,
        role: color,
        pin: choice.pin,
        scope: "style",
        style: "badge",
      });
      return { choice, result };
    };
    return { workbench, apply };
  };

  // Fresh apply -> Remove: exact pre-apply template bytes, plan and render,
  // and no unresolved/hatched shape.
  {
    const { workbench, apply } = badges();
    const prePlan = JSON.stringify(workbench.writeInstructions());
    const preArts = Object.fromEntries(names.map((name) => [name, workbench.artFor("wifi", name, "dark-glass")]));
    const preRenders = Object.fromEntries(names.map((name) => [name, workbench.render("wifi", name, "dark-glass")]));
    const applied = apply("primary");
    assert(applied.result.ok && applied.result.svgWrites === 4, "the style color apply did not normalize the style");
    assert(workbench.styleMappingsOf("wifi", "badge").length === 1, "the style rule was not staged");
    const removed = workbench.removeStylePinResult("wifi", "badge", applied.choice.token);
    assert(removed.ok && removed.restored === true, `Remove failed to undo the apply: ${JSON.stringify(removed)}`);
    assert(JSON.stringify(workbench.writeInstructions()) === prePlan, "Remove left a different write plan than pre-apply");
    assert(
      names.every((name) => workbench.artFor("wifi", name, "dark-glass") === preArts[name]),
      "Remove did not restore the exact pre-apply template bytes",
    );
    assert(
      names.every((name) => workbench.render("wifi", name, "dark-glass") === preRenders[name]),
      "Remove did not restore the previous rendered colors",
    );
    assert(
      !workbench.render("wifi", "full-badge", "dark-glass").includes("icme-unresolved") &&
        workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.surface_container_high),
      "the restored full-badge drawing is colorless",
    );
    assert(workbench.styleMappingsOf("wifi", "badge").length === 0, "the style rule is still present after Remove");
    assert(
      !workbench.removeStylePinResult("wifi", "badge", applied.choice.token).ok,
      "a repeated Remove was not a no-op",
    );
    assert(
      styleRuleRemovedStatus("badge", "Background · surface_container_high", true) ===
        "Removed Background · surface_container_high from the badge style — the drawing is back to its previous color.",
      "the Remove status copy is wrong",
    );
  }

  // A later unrelated staged edit survives Remove.
  {
    const { workbench, apply } = badges();
    const preArts = Object.fromEntries(names.map((name) => [name, workbench.artFor("wifi", name, "dark-glass")]));
    const applied = apply("primary");
    const later = workbench.addPlaceholder({
      group: "wifi",
      variant: "low-badge",
      shapeId: 2,
      token: "OPACITY_DIM",
      attr: "fill-opacity",
      value: "0.3",
      pin: true,
    });
    assert(later.ok, "the later unrelated drawing edit was refused");
    const removed = workbench.removeStylePinResult("wifi", "badge", applied.choice.token);
    const writes = workbench.writeInstructions();
    assert(removed.ok && removed.restored === true, "Remove failed with a later edit staged");
    assert(
      writes.some((write) => write.kind === "placeholder" && write.variant === "low-badge" && write.token === "OPACITY_DIM") &&
        writes.some((write) => write.kind === "pin" && write.token === "OPACITY_DIM" && write.value === "0.3") &&
        !writes.some((write) => write.kind === "stylePin" || write.kind === "stylePinUnset" || write.token === "COLOR_PRIMARY"),
      "Remove clobbered the later unrelated edit or left the style rule",
    );
    assert(
      workbench.artFor("wifi", "low-badge", "dark-glass").includes('fill="{{COLOR_BACKGROUND}}"') &&
        workbench.artFor("wifi", "low-badge", "dark-glass").includes('fill-opacity="{{OPACITY_DIM}}"') &&
        workbench.artFor("wifi", "full-badge", "dark-glass") === preArts["full-badge"] &&
        workbench.render("wifi", "low-badge", "dark-glass").includes('fill-opacity="0.3"'),
      "the later edit's art did not survive on the restored prior template",
    );
  }

  // Repeated apply-change then Remove restores the original pre-rule state.
  {
    const { workbench, apply } = badges();
    const prePlan = JSON.stringify(workbench.writeInstructions());
    const preArts = Object.fromEntries(names.map((name) => [name, workbench.artFor("wifi", name, "dark-glass")]));
    const first = apply("primary");
    const second = apply("error");
    assert(first.choice.token === second.choice.token && second.result.svgWrites === 0, "re-color did not edit the same rule");
    const removed = workbench.removeStylePinResult("wifi", "badge", first.choice.token);
    assert(removed.ok && removed.restored === true, "Remove after a repeated apply-change failed");
    assert(
      JSON.stringify(workbench.writeInstructions()) === prePlan &&
        names.every((name) => workbench.artFor("wifi", name, "dark-glass") === preArts[name]) &&
        workbench.styleMappingsOf("wifi", "badge").length === 0,
      "Remove after a repeated apply-change did not restore the original pre-rule state",
    );
  }

  // A saved rule has no undo record; an unresolvable generated token refuses.
  {
    const { workbench, apply } = badges();
    const applied = apply("primary");
    const saved = await workbench.save({ async apply() {} });
    assert(saved.ok, `the style color save failed: ${saved.error}`);
    const before = workbench.render("wifi", "full-badge", "dark-glass");
    const refused = workbench.removeStylePinResult("wifi", "badge", applied.choice.token);
    assert(
      !refused.ok &&
        refused.reason === STYLE_RULE_NO_FALLBACK &&
        workbench.writeInstructions().length === 0 &&
        workbench.styleMappingsOf("wifi", "badge").length === 1 &&
        workbench.render("wifi", "full-badge", "dark-glass") === before &&
        before.includes(FALLBACK_PALETTE.primary) &&
        !before.includes("icme-unresolved"),
      `a saved rule with no fallback was not refused safely: ${JSON.stringify(refused)}`,
    );
  }

  return "style apply -> Remove restores exact prior template bytes, variant pins, style state and plan; later unrelated edits survive; repeated apply-change removes to pre-rule colors; saved no-fallback rules refuse safely";
});

// ---- fixture 10g: drawing-scope staging keeps style pins (BUG-014) ------
await fixture("drawing-scope-style-pins", async () => {
  const names = ["full-badge", "high-badge", "medium-badge", "low-badge"];
  const badgeBench = (rows = structuredClone(LIBRARY_ROWS)) =>
    new Workbench({
      corpus: buildCorpus(rows, artFromShow(fixtureShow(rows, LIBRARY_FIXTURES))),
      layout: SLOTS,
      palette: FALLBACK_PALETTE,
    });
  const applyStyle = (workbench, color, variant = "low-badge", shapeId = 1) => {
    const choice = workbench.colorTokenChoice("wifi", variant, "dark-glass", "badge", color, {
      scope: "style",
      shapeId,
    });
    const result = workbench.addPlaceholder({
      group: "wifi",
      variant,
      shapeId,
      token: choice.token,
      role: color,
      pin: choice.pin,
      scope: "style",
      style: "badge",
    });
    return { choice, result };
  };

  // Staged style color rule + single-shape, whole-drawing and opacity
  // drawing-scope overrides all keep the rule, the card entry and stylePin op;
  // the override wins only for that drawing (3-layer precedence).
  {
    const workbench = badgeBench();
    const applied = applyStyle(workbench, "primary");
    const token = applied.choice.token;
    assert(applied.result.ok && workbench.styleMappingsOf("wifi", "badge").length === 1, "style rule not staged");
    const single = workbench.addPlaceholder({
      group: "wifi",
      variant: "full-badge",
      shapeId: 1,
      token,
      role: "error",
      pin: true,
    });
    assert(single.ok, "single-shape drawing override refused");
    assert(
      workbench.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]).join(",") ===
        `${token},primary`,
      "single-shape drawing override wiped the staged style rule",
    );
    const writes = workbench.writeInstructions();
    assert(
      writes.some((write) => write.kind === "pin" && write.variant === "full-badge" && write.token === token && write.value === "error") &&
        writes.some((write) => write.kind === "stylePin" && write.style === "badge" && write.token === token && write.value === "primary"),
      "save plan lost the variant pin or the stylePin",
    );
    assert(
      workbench.envFull("wifi", "full-badge", "dark-glass")[token] === "error" &&
        workbench.envFull("wifi", "high-badge", "dark-glass")[token] === "primary" &&
        workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error) &&
        workbench.render("wifi", "high-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
      "variant override did not win only for that drawing",
    );

    const whole = workbench.addPlaceholder({
      group: "wifi",
      variant: "medium-badge",
      shapeId: null,
      token,
      role: "surface_container_high",
      pin: true,
    });
    assert(whole.ok, "whole-drawing override refused");
    assert(
      workbench.styleMappingsOf("wifi", "badge").length === 1 &&
        workbench.writeInstructions().some((write) => write.kind === "stylePin" && write.token === token) &&
        workbench.render("wifi", "medium-badge", "dark-glass").includes(FALLBACK_PALETTE.surface_container_high) &&
        workbench.render("wifi", "low-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
      "whole-drawing override dropped the style rule or precedence",
    );

    assert(
      workbench.stageScopedTokens("wifi", "low-badge", "badge", {
        OPACITY_ARC_4: { value: "0.75", scope: "style" },
      }),
      "opacity style rule refused",
    );
    assert(
      workbench.stageScopedTokens("wifi", "full-badge", "badge", {
        OPACITY_ARC_4: { value: "0.4", scope: "drawing" },
      }),
      "opacity drawing override refused",
    );
    assert(
      workbench.styleMappingsOf("wifi", "badge").some((rule) => rule.token === "OPACITY_ARC_4" && rule.value === "0.75") &&
        workbench.writeInstructions().some((write) => write.kind === "stylePin" && write.token === "OPACITY_ARC_4") &&
        workbench.writeInstructions().some((write) => write.kind === "pin" && write.token === "OPACITY_ARC_4" && write.value === "0.4") &&
        workbench.render("wifi", "full-badge", "dark-glass").includes('fill-opacity="0.4"') &&
        workbench.render("wifi", "high-badge", "dark-glass").includes('fill-opacity="0.75"'),
      "opacity drawing override wiped the style layer or precedence",
    );
  }

  // Staged style unset stays staged over a drawing override on the same token.
  {
    const rows = structuredClone(LIBRARY_ROWS);
    rows.wifi.styleMappings = { badge: { COLOR_BACKGROUND: "primary" } };
    const workbench = badgeBench(rows);
    assert(
      workbench.stageScopedTokens("wifi", "low-badge", "badge", {
        COLOR_BACKGROUND: { value: "", scope: "style" },
      }),
      "style unset refused",
    );
    workbench.addPlaceholder({
      group: "wifi",
      variant: "full-badge",
      shapeId: 1,
      token: "COLOR_BACKGROUND",
      role: "error",
      pin: true,
    });
    const writes = workbench.writeInstructions();
    assert(
      workbench.styleMappingsOf("wifi", "badge").length === 0 &&
        writes.some((write) => write.kind === "stylePinUnset" && write.token === "COLOR_BACKGROUND") &&
        writes.some((write) => write.kind === "pin" && write.token === "COLOR_BACKGROUND" && write.value === "error"),
      "drawing override wiped the staged style unset",
    );
  }

  // Save/reload keeps both layers; Remove undo keeps a later variant override.
  {
    const workbench = badgeBench();
    const applied = applyStyle(workbench, "primary");
    const token = applied.choice.token;
    workbench.addPlaceholder({
      group: "wifi",
      variant: "full-badge",
      shapeId: 1,
      token,
      role: "error",
      pin: true,
    });
    const saved = await workbench.save({ async apply() {} });
    assert(saved.ok, `save failed: ${saved.error}`);
    assert(
      workbench.group("wifi")?.styleMappings?.badge?.[token] === "primary" &&
        workbench.envFull("wifi", "full-badge", "dark-glass")[token] === "error" &&
        workbench.envFull("wifi", "high-badge", "dark-glass")[token] === "primary" &&
        workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error) &&
        workbench.render("wifi", "high-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
      "save round trip lost the style rule or the drawing override",
    );

    const undoBench = badgeBench();
    const undoPreHigh = undoBench.render("wifi", "high-badge", "dark-glass");
    const undoApplied = applyStyle(undoBench, "primary");
    undoBench.addPlaceholder({
      group: "wifi",
      variant: "full-badge",
      shapeId: 1,
      token: undoApplied.choice.token,
      role: "error",
      pin: true,
    });
    const removed = undoBench.removeStylePinResult("wifi", "badge", undoApplied.choice.token);
    assert(
      removed.ok && removed.restored === true &&
        undoBench.styleMappingsOf("wifi", "badge").length === 0 &&
        undoBench.writeInstructions().some((write) => write.kind === "pin" && write.variant === "full-badge" && write.token === undoApplied.choice.token && write.value === "error") &&
        undoBench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error) &&
        undoBench.render("wifi", "high-badge", "dark-glass") === undoPreHigh,
      "Remove undo clobbered the later variant override or failed to restore other drawings",
    );
  }

  return "drawing-scope color/opacity overrides keep staged/on-disk style and group layers; stylePin stays in the plan; variant wins that drawing only; save/reload and Remove undo preserve both layers";
});

// ---- manifest/library helpers (REQ-019) ---------------------------------
const manifestBench = (palette) =>
  new Workbench({ corpus: LIBRARY_CORPUS, ...(palette ? { palette } : {}) });

const allLibraryGroups = () => MANIFEST_LIBRARY.sections.flatMap((section) => section.groups);
const libraryGroup = (id) => allLibraryGroups().find((group) => group.id === id);
const usageConsumer = (id) => MANIFEST_USAGE.find((consumer) => consumer.id === id);

// ---- fixture 11: library (categories -> groups -> states, used by) -------
await fixture("library", () => {
  assert(MANIFEST_LIBRARY.notices.length === 0, `library notices: ${MANIFEST_LIBRARY.notices.join("; ")}`);
  assert(
    MANIFEST_LIBRARY.sections.map((section) => section.name).join(",") ===
      "Audio,Connectivity,Power,System,Launchers,Interface,Feedback,Legacy · unassigned",
    `categories: ${MANIFEST_LIBRARY.sections.map((section) => section.name).join(",")}`,
  );
  const groups = allLibraryGroups();
  assert(groups.length === 27, `library groups: ${groups.length}`);
  assert(new Set(groups.map((group) => group.id)).size === groups.length, "a group appears twice in the library");
  const wifi = libraryGroup("wifi");
  assert(wifi !== null, "wifi is missing from Connectivity");
  assert(wifi.styles.join(",") === "bare,badge", `wifi styles: ${wifi.styles.join(",")}`);
  assert(wifi.states.join(",") === "full,high,medium,low", `wifi states: ${wifi.states.join(",")}`);
  assert(wifi.usedBy.some((slot) => slot.id === "bar-network"), "wifi lost its bar slot reference");
  assert(wifi.usedBy.some((slot) => slot.id === "panel-wifi-popup-known-row"), "wifi lost its panel reference");
  assert(libraryGroup("email-client").usedBy.length === 0, "a legacy group pretends to be used");
  // every group entry carries the manifest "used by", never a copy of the art
  for (const group of groups) {
    assert(Array.isArray(group.usedBy), `${group.id} has no used-by list`);
    for (const slot of group.usedBy) assert(slot.consumer.length > 0 && slot.panel.length > 0, `${group.id} has a nameless reference`);
  }
  const bench = manifestBench(FALLBACK_PALETTE);
  assert(bench.groups.wifi !== undefined, "the family corpus has no wifi group");
  assert(bench.stylesOf("wifi").join(",") === "bare,badge", "the engine lost the wifi style axis");
  return `${MANIFEST_LIBRARY.sections.length} categories; ${groups.length} groups once; wifi bare/badge with used-by ${wifi.usedBy.length}`;
});

// ---- fixture 12: library-drawing (styles, placeholders, origin) ----------
await fixture("library-drawing", () => {
  const bench = manifestBench(FALLBACK_PALETTE);
  bench.openDrawing("wifi", "high", "badge", "dark-glass");
  const model = bench.manager();
  assert(model.mode === "tokens", `drawing mode is ${model.mode}`);
  assert(model.library?.group === "wifi" && model.library?.state === "high", "the drawing target moved");
  assert(model.styleAxis?.items.map((item) => item.style).join(",") === "bare,badge", "style tabs missing");
  assert(model.tokens !== undefined, "the drawing manager has no placeholder table");
  const foreground = model.tokens.fields.find((field) => field.token === "COLOR_FOREGROUND");
  assert(foreground?.surfaceOwned === true, "COLOR_FOREGROUND is offered as a role pin");
  assert(foreground.options === undefined, "COLOR_FOREGROUND has role options");
  const background = model.tokens.fields.find((field) => field.token === "COLOR_BACKGROUND");
  assert(background?.origin === "group default", `COLOR_BACKGROUND origin: ${background?.origin}`);
  assert(model.tokens.preview.includes("<svg"), "the drawing has no preview");
  // A style tab switch in the library reopens the same state on another style.
  bench.openDrawing("wifi", "high", "bare", "wallpaper");
  assert(bench.manager().library?.style === "bare", "the style tab did not re-open the drawing");
  // Save-truth staging still goes through the engine.
  assert(bench.stageTokens("wifi", "high-badge", { COLOR_BACKGROUND: "primary_container" }), "staging a placeholder refused");
  assert(bench.stagedCount() === 1, "placeholder staging did not stage one op");
  const staged = bench.manager();
  assert(staged.mode === "tiles", "staging left the manager in a stale mode");
  bench.openDrawing("wifi", "high", "badge", "dark-glass");
  const restaged = bench.manager().tokens.fields.find((field) => field.token === "COLOR_BACKGROUND");
  assert(restaged?.origin === "staged", `staged origin: ${restaged?.origin}`);
  return "wifi/high badge: style tabs + group/staged origin; COLOR_FOREGROUND surface-owned; style switch reopens the same state";
});

// ---- fixture 13: consumers (consumer -> panels -> spots/modes) -----------
await fixture("consumers", () => {
  assert(MANIFEST_USAGE.map((entry) => entry.id).join(",") === "bar,capture,clipboard,notifications,wallpaper-selector,wlogout", "consumer order moved");
  const bar = usageConsumer("bar");
  assert(bar.panels.length === 11, `bar panels: ${bar.panels.length}`);
  assert(bar.panels[0].label === "Icon slots" && bar.panels[0].slots.length === 17, "the bar strip is not 17 slots");
  const spots = groupUsageSlots(bar.panels[0].slots);
  const network = spots.find((spot) => spot.key === "network");
  assert(network !== undefined, "the network spot is missing");
  assert(network.slots.map((slot) => slot.id).join(",") === "bar-network,bar-network-wifi-status,bar-network-ethernet", "the network modes moved");
  assert(network.label === "Network", `the network spot label is ${network.label}`);
  assert(network.slots.map(spotModeLabel).join(",") === "Wi-Fi,Wi-Fi status,Ethernet", "the mode labels moved");
  assert(spots.find((spot) => spot.key === "bar-audio")?.slots.length === 1, "an unspotted slot is not its own spot");
  assert(filterUsageSpots(spots, "network")[0]?.slots.length === 3, "searching the spot does not keep all modes");
  assert(filterUsageSpots(spots, "ethernet")[0]?.slots.map((slot) => slot.id).join(",") === "bar-network-ethernet", "searching a mode does not filter the spot");
  const bench = manifestBench();
  const models = network.slots.map((slot) => spotInspectorModel(bench, slot, bench.styleOf(slot.group, slot.surface)));
  assert(models.map((model) => model.group).join(",") === "wifi,wifi-status,ethernet", "the selected mode does not drive the spot inspector");
  const settings = bar.panels.find((panel) => panel.id === "panel-settings");
  assert(settings !== undefined && settings.slots.length === 5, "the settings panel lost a slot");
  assert(settings.slots.map((slot) => slot.id).join(",") === "panel-wifi,panel-bluetooth,panel-hyprmod,panel-display,panel-sound", "settings slot order moved");
  const audio = bar.panels.find((panel) => panel.id === "panel-audio");
  assert(audio.slots.some((slot) => slot.state === "volumeStateKey" && slot.surface === "dark-glass"), "audio lost its state/surface");
  const capture = usageConsumer("capture");
  assert(capture.scripts.length === 3, "capture scripts are not read-only references");
  const clipboard = usageConsumer("clipboard");
  assert(clipboard.panels[1].slots.every((slot) => slot.surface === "solid"), "clipboard slots moved off solid");
  return `${MANIFEST_USAGE.length} consumers; bar strip 17 slots -> ${spots.length} spots; network 3 modes; search filters spots/modes`;
});

// ---- fixture 14: slot-assign (group-only prepared edit) ------------------
await fixture("slot-assign", () => {
  const lookup = findUsageSlot(MANIFEST_USAGE, "bar", "bar-audio");
  assert(lookup !== null, "bar-audio is missing");
  assert(lookup.slot.state === "volumeStateKey" && lookup.slot.surface === "wallpaper", "the slot's fixed identity moved");
  const prepared = prepareSlotEdit(lookup.consumer.manifest, lookup.slot.id, "microphone", LIBRARY_CORPUS);
  assert(prepared.ok, "a compatible assignment was refused");
  const slot = prepared.prepared.manifest.slots.find((entry) => entry.id === "bar-audio");
  assert(slot.group === "microphone", "the group did not change");
  assert(slot.state === "volumeStateKey" && slot.surface === "wallpaper" && slot.size === 28, "assignment changed more than the group");
  assert(prepared.prepared.manifest.slots.length === lookup.consumer.manifest.slots.length, "assignment added/removed a slot");
  assert(prepared.prepared.manifest.panels.length === lookup.consumer.manifest.panels.length, "assignment added/removed a panel");
  assert(prepared.prepared.yaml.includes("icon-consumer.yaml"), "the prepared text is not a manifest edit");
  const incompatible = prepareSlotEdit(lookup.consumer.manifest, lookup.slot.id, "ui", LIBRARY_CORPUS);
  assert(!incompatible.ok && incompatible.reason.includes("serves"), "an incompatible group was accepted");
  assert(groupsServing(LIBRARY_CORPUS, "solid").join(",") === "power-menu,ui", "the compatible set for solid moved");
  const inline = prepareSlotEdit(lookup.consumer.manifest, "panel-wifi", "bluetooth", LIBRARY_CORPUS);
  assert(inline.ok, "an inline panel element could not be edited");
  return "bar-audio keeps id/state/surface/size while the group becomes microphone; ui refused on wallpaper; inline panel edit works";
});

// ---- fixture 15: manifest-honest (registry, no creation, fallback) -------
await fixture("manifest-honest", () => {
  const issues = lintManifests(MANIFEST_LOAD, LIBRARY_CORPUS);
  assert(issues.length === 0, `fixture lint issues: ${issues.map((issue) => issue.where).join("; ")}`);
  const withoutRegistry = loadConsumerManifests([
    { ...MANIFEST_FILES.find((entry) => entry.id === "notifications"), registryText: undefined },
  ]);
  const notices = lintManifests(withoutRegistry, LIBRARY_CORPUS);
  assert(notices.some((issue) => issue.where === "consumer registry"), "a manifest without a registry is silent");
  // There is deliberately no slot/panel creation API.
  const api = Object.getOwnPropertyNames(Object.getPrototypeOf(manifestBench()));
  assert(!api.some((name) => /createSlot|createPanel|addSlot|addPanel/.test(name)), "the engine grew a slot/panel creation API");
  assert(!api.some((name) => /applyStyle/.test(name) && false), "placeholder");
  // A projection is ignored when it is not a valid manifest; the tag fallback
  // still supplies the consumer.
  const brokenProjection = loadConsumerManifests([
    { file: "bar.yaml", text: "version: 1\nid: bar\nslots: nope\npanels: []\n", id: "bar", origin: "projection" },
    MANIFEST_FILES.find((entry) => entry.id === "bar"),
  ]);
  assert(brokenProjection.manifests.some((entry) => entry.id === "bar"), "a broken projection hid the tag fallback");
  assert(brokenProjection.notices.some((notice) => notice.startsWith("bar.yaml:")), "the broken projection is not named");
  assert(
    STRUCTURE_BOUNDARY.includes("you can also add a spot or a new panel") &&
      STRUCTURE_BOUNDARY.includes("Other panels are drawn by the app"),
    "the assignment/creation boundary is missing",
  );
  return "registry lint is notice-only; no engine slot/panel creation API; malformed projection falls back to the app tag";
});

// ---- fixture 16: projection-fallback (precedence + derived fields) -------
await fixture("projection-fallback", () => {
  const projection = loadConsumerManifests(PROJECTION_FILES);
  assert(projection.manifests.length === 1 && projection.manifests[0].id === "bar", "the projection did not load");
  assert(projection.sources.bar.origin === "projection", "the projection is not preferred");
  assert(projection.manifests[0].slots.length === 17, "the projection lost slots");
  assert(Object.keys(projection.manifests[0]).sort().join(",") === "id,panels,slots,surface,version", "derived fields leaked into the manifest");
  const merged = loadConsumerManifests([...PROJECTION_FILES, ...MANIFEST_FILES]);
  assert(merged.sources.bar.origin === "projection", "a tag overrode the projection");
  assert(merged.manifests.some((entry) => entry.id === "notifications"), "the tag fallback did not supply an unprojected app");
  const tagOnly = loadConsumerManifests(MANIFEST_FILES);
  assert(tagOnly.manifests.length === 6, `tag fallback loaded ${tagOnly.manifests.length}`);
  assert(tagOnly.sources.bar.origin === "tag", "the tag source is not recorded");
  // The projection's derived groups/surfaces are exactly the manifest references.
  const usage = buildUsage(projection.manifests);
  const groups = new Set(usage.flatMap((consumer) => consumer.panels.flatMap((panel) => panel.slots.map((slot) => slot.group))));
  assert(groups.size === 19, `projection usage groups: ${groups.size}`);
  return "projection preferred (derived fields ignored); tag fallback per app; 17 slots / 19 referenced groups";
});

// ---- fixture 17: new-panel (manifest-only panel + new trigger slot) -----
await fixture("new-panel", () => {
  const bar = MANIFEST_LOAD.manifests.find((entry) => entry.id === "bar");
  assert(bar !== undefined, "the bar manifest is missing");
  const prepared = prepareAddPanel(
    bar,
    {
      id: "panel-quick",
      label: "Quick controls",
      trigger: {
        kind: "new",
        slot: "bar-quick",
        group: "settings",
        surface: "wallpaper",
        variant: "default",
        size: 28,
      },
      elements: [
        { kind: "section-header", text: "Quick controls" },
        { kind: "icon", group: "volume", surface: "dark-glass", variant: "muted" },
      ],
    },
    LIBRARY_CORPUS,
    MANIFEST_LOAD.registries.bar,
  );
  assert(prepared.ok, `new panel refused: ${prepared.ok ? "" : prepared.reason}`);
  const manifest = prepared.prepared.manifest;
  assert(manifest.slots.length === 18, `new trigger slot missing: ${manifest.slots.length}`);
  assert(manifest.panels.length === 11, `new panel missing: ${manifest.panels.length}`);
  const slot = manifest.slots.find((entry) => entry.id === "bar-quick");
  assert(slot?.group === "settings" && slot.surface === "wallpaper", "the trigger slot fields moved");
  const panel = manifest.panels.find((entry) => entry.id === "panel-quick");
  assert(panel !== undefined, "the new panel is missing");
  assert(panel.trigger.open === "panel-quickOpen", `derived open flag: ${panel.trigger.open}`);
  assert(isManifestOnlyPanel(panel), "the new panel is not manifest-only");
  assert(panel.elements.map((entry) => entry.kind).join(",") === "section-header,icon", "panel elements moved");
  assert(prepared.prepared.yaml.includes("panel-quickOpen"), "the prepared YAML has no derived open flag");
  const json = JSON.parse(prepared.prepared.json);
  assert(json.slots.length === 18 && json.panels.length === 11, "the regenerated JSON is stale");
  assert(json.panels.some((entry) => entry.id === "panel-quick"), "the JSON lost the new panel");
  const registry = JSON.parse(prepared.prepared.registryJson);
  assert(registry.states.includes("panel-quickOpen"), "the registry lost the host-managed open flag");
  assert(
    registry.states.join(",") === [...registry.states].sort().join(","),
    "the merged registry is not sorted",
  );
  const existing = prepareAddPanel(
    bar,
    {
      id: "panel-extra",
      label: "Extra",
      trigger: { kind: "existing", slot: "bar-btop" },
      elements: [{ kind: "icon", group: "volume", surface: "dark-glass", variant: "muted" }],
    },
    LIBRARY_CORPUS,
  );
  assert(existing.ok, `existing-trigger panel refused: ${existing.ok ? "" : existing.reason}`);
  assert(existing.prepared.manifest.slots.length === 17, "an existing trigger must not add a bar slot");
  assert(
    existing.prepared.manifest.panels.find((entry) => entry.id === "panel-extra")?.trigger.open ===
      "panel-extraOpen",
    "an existing-trigger panel is not host-managed",
  );
  const used = prepareAddPanel(
    bar,
    {
      id: "panel-clash",
      label: "Clash",
      trigger: { kind: "existing", slot: "bar-settings" },
      elements: [{ kind: "icon", group: "volume", surface: "dark-glass", variant: "muted" }],
    },
    LIBRARY_CORPUS,
  );
  assert(!used.ok && used.reason.includes("already opens another panel"), "a used trigger slot was accepted");
  const duplicate = prepareAddPanel(
    bar,
    {
      id: "panel-settings",
      label: "Duplicate",
      trigger: { kind: "existing", slot: "bar-btop" },
      elements: [{ kind: "icon", group: "volume", surface: "dark-glass", variant: "muted" }],
    },
    LIBRARY_CORPUS,
  );
  assert(!duplicate.ok && duplicate.reason.includes("already exists"), "a duplicate panel id was accepted");
  return "new manifest-only panel + new bar trigger slot: derived panel-quickOpen, YAML + JSON + merged registry; an existing free slot adds no slot and a used slot is refused";
});

// ---- fixture 18: add-spot (static slot on a manifest-only panel) --------
await fixture("add-spot", () => {
  const bar = MANIFEST_LOAD.manifests.find((entry) => entry.id === "bar");
  const withPanel = prepareAddPanel(
    bar,
    {
      id: "panel-quick",
      label: "Quick controls",
      trigger: {
        kind: "new",
        slot: "bar-quick",
        group: "settings",
        surface: "wallpaper",
        variant: "default",
      },
      elements: [
        { kind: "section-header", text: "Quick controls" },
        { kind: "icon", group: "volume", surface: "dark-glass", variant: "muted" },
      ],
    },
    LIBRARY_CORPUS,
  );
  assert(withPanel.ok, `panel fixture refused: ${withPanel.ok ? "" : withPanel.reason}`);
  const prepared = prepareAddSpot(
    withPanel.prepared.manifest,
    "panel-quick",
    {
      kind: "row",
      group: "wifi",
      surface: "dark-glass",
      variant: "high-badge",
      text: "Wi-Fi",
      position: 1,
    },
    LIBRARY_CORPUS,
  );
  assert(prepared.ok, `new spot refused: ${prepared.ok ? "" : prepared.reason}`);
  const panel = prepared.prepared.manifest.panels.find((entry) => entry.id === "panel-quick");
  assert(panel.elements.map((entry) => entry.id).join(",") === "panel-quick-header,panel-quick-row,panel-quick-icon", "the spot was not inserted at the position");
  const row = panel.elements[1];
  assert(row.kind === "row" && row.group === "wifi" && row.variant === "high-badge" && row.surface === "dark-glass", "the static slot fields moved");
  assert(prepared.prepared.manifest.slots.length === withPanel.prepared.manifest.slots.length, "a spot added a top-level slot");
  assert(prepared.prepared.manifest.panels.length === withPanel.prepared.manifest.panels.length, "a spot added a panel");
  assert(prepared.prepared.yaml.includes("panel-quick-row"), "the prepared YAML has no new spot");
  assert(JSON.parse(prepared.prepared.json).panels.some((entry) => entry.id === "panel-quick"), "the regenerated JSON lost the panel");
  assert(
    regenerateConsumerJson(prepared.prepared.yaml) === prepared.prepared.json,
    "the prepared JSON is not the platform reader's regeneration",
  );
  const appended = prepareAddSpot(
    prepared.prepared.manifest,
    "panel-quick",
    {
      kind: "button",
      group: "settings",
      surface: "dark-glass",
      variant: "default",
      text: "Done",
      action: "devLaunch",
    },
    LIBRARY_CORPUS,
    MANIFEST_LOAD.registries.bar,
  );
  assert(appended.ok, `append refused: ${appended.ok ? "" : appended.reason}`);
  const appendedPanel = appended.prepared.manifest.panels.find((entry) => entry.id === "panel-quick");
  const appendedButton = appendedPanel.elements.at(-1);
  assert(appendedButton.id === "panel-quick-button", "a spot did not append at the end");
  assert(appendedButton.text === "Done" && appendedButton.action === "devLaunch", "the button lost its label/action");
  const incompatible = prepareAddSpot(
    withPanel.prepared.manifest,
    "panel-quick",
    { kind: "icon", group: "ui", surface: "dark-glass", variant: "search" },
    LIBRARY_CORPUS,
  );
  assert(!incompatible.ok && incompatible.reason.includes("serves"), "an incompatible surface was accepted");
  return "static row spot inserted before the panel's icon; no slot/panel added; YAML + regenerated JSON; another spot appends; an unserved group is refused";
});

// ---- fixture 19: regenerate-json (YAML 1.1 safety + platform reader) ----
await fixture("regenerate-json", () => {
  const bar = MANIFEST_LOAD.manifests.find((entry) => entry.id === "bar");
  const yaml = manifestYaml(bar);
  assert(yaml.includes('text: "Off"'), "the YAML 1.1 word Off must be quoted for PyYAML");
  const json = regenerateConsumerJson(yaml);
  assert(regenerateConsumerJson(yaml) === json, "JSON regeneration is not deterministic");
  assert(json.endsWith("\n"), "the generated JSON has no trailing newline");
  const reloaded = loadConsumerManifests([{ file: "bar.yaml", text: json, id: "bar" }]);
  assert(reloaded.manifests.length === 1, "the platform reader rejected the generated JSON");
  const interval = reloaded.manifests[0].panels
    .find((entry) => entry.id === "panel-wifi-speedtest")
    .elements.find((entry) => entry.id === "panel-wifi-speedtest-interval");
  assert(interval.options.at(-1).text === "Off", `Off became ${interval.options.at(-1).text}`);
  const again = regenerateConsumerJson(manifestYaml(reloaded.manifests[0]));
  assert(again === json, "a YAML -> JSON -> YAML round-trip is not byte-stable");
  return "manifest YAML -> icon-consumer.json is deterministic, reader-valid and preserves the literal Off (the PyYAML 1.1 trap)";
});

// ---- fixture 20: opacity-placeholder (itr v0.6.0 argv + fake writer) ----
await fixture("opacity-placeholder", async () => {
  const workbench = bench(FALLBACK_PALETTE);
  const added = workbench.addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: "OPACITY_DIM",
    attr: "stroke-opacity",
    value: "0.35",
  });
  assert(added.ok, `opacity add refused: ${added.reason}`);
  assert((added.shapeIds ?? []).join(",") === "1", "the opacity add touched the wrong shape");
  const plan = workbench.writeInstructions();
  assert(
    plan.map((write) => write.kind).join(",") === "placeholder,pin",
    `opacity plan order: ${plan.map((write) => write.kind).join(",")}`,
  );
  assert(
    plan[0].kind === "placeholder" && plan[0].attr === "stroke-opacity" && plan[0].token === "OPACITY_DIM",
    `opacity write wrong: ${JSON.stringify(plan[0])}`,
  );
  const argv = templateSetPlaceholderArgv({
    path: "/tmp/volume.svg",
    shapeId: 1,
    name: "OPACITY_DIM",
    attr: "stroke-opacity",
  });
  assert(
    argv.join(" ") ===
      "template set-placeholder /tmp/volume.svg --shape 1 --name OPACITY_DIM --attr stroke-opacity",
    `opacity argv wrong: ${argv.join(" ")}`,
  );
  const rendered = workbench.render("volume", "lowest", "wallpaper");
  assert(rendered.includes('stroke-opacity="0.35"'), "the opacity pin did not reach the rendered bytes");
  let written = null;
  const saved = await workbench.save({
    async apply(next) {
      written = next;
    },
  });
  assert(saved.ok, `opacity save failed: ${saved.error}`);
  assert(
    written !== null &&
      written.writes[0].kind === "placeholder" &&
      written.writes[0].attr === "stroke-opacity",
    "the fake writer did not receive the opacity attribute",
  );
  return "OPACITY_DIM -> stroke-opacity via the itr v0.6.0 argv; preview, plan and fake-writer payload agree";
});

// ---- fixture 21: bespoke-refusal (no dead add flow) ---------------------
await fixture("bespoke-refusal", () => {
  const bar = MANIFEST_LOAD.manifests.find((entry) => entry.id === "bar");
  const bespoke = bar.panels.find((entry) => entry.id === "panel-wifi-popup");
  const be = addSpotEligibility(bespoke);
  assert(be.ok === false && be.bespoke === true, "a bespoke panel is offered as addable");
  assert(be.reason === APP_DRAWN_PANEL, `bespoke reason: ${be.reason}`);
  const refused = prepareAddSpot(
    bar,
    "panel-wifi-popup",
    { kind: "icon", group: "volume", surface: "dark-glass", variant: "muted" },
    LIBRARY_CORPUS,
  );
  assert(!refused.ok && refused.reason === APP_DRAWN_PANEL, "prepareAddSpot accepted a bespoke panel");
  const appDrawn = bar.panels.find((entry) => entry.id === "panel-settings");
  const ae = addSpotEligibility(appDrawn);
  assert(ae.ok === false && ae.bespoke === false, "an app-drawn panel is offered as addable");
  assert(ae.reason === APP_DRAWN_PANEL, `app-drawn reason: ${ae.reason}`);
  const capture = MANIFEST_USAGE.find((entry) => entry.id === "capture");
  assert(!consumerSupportsManifestPanels(capture), "capture is offered a new manifest panel");
  assert(consumerSupportsManifestPanels(MANIFEST_USAGE.find((entry) => entry.id === "bar")), "the bar lost its manifest host");
  return "bespoke and app-drawn panels say the app draws them; capture has no panel host; no add flow silently does nothing";
});

// ---- fixture 22: button-action (a button chooses a registered action) ----
await fixture("button-action", () => {
  const bar = MANIFEST_LOAD.manifests.find((entry) => entry.id === "bar");
  const registry = MANIFEST_LOAD.registries.bar;
  assert(registry !== undefined, "the bar registry is missing");
  assert(
    consumerActions(registry).join(",") === "devLaunch",
    `the action dropdown source moved: ${consumerActions(registry).join(",")}`,
  );
  assert(consumerActions(undefined).length === 0, "an absent registry offers phantom actions");

  const withPanel = prepareAddPanel(
    bar,
    {
      id: "panel-actions",
      label: "Actions",
      trigger: { kind: "existing", slot: "bar-btop" },
      elements: [
        { kind: "section-header", text: "Actions" },
        {
          kind: "button",
          group: "settings",
          surface: "dark-glass",
          variant: "default",
          text: "Launch dev",
          action: "devLaunch",
        },
      ],
    },
    LIBRARY_CORPUS,
    registry,
  );
  assert(withPanel.ok, `button panel refused: ${withPanel.ok ? "" : withPanel.reason}`);
  const panel = withPanel.prepared.manifest.panels.find((entry) => entry.id === "panel-actions");
  const panelButton = panel.elements.find((entry) => entry.id === "panel-actions-button");
  assert(
    panelButton.kind === "button" && panelButton.text === "Launch dev" && panelButton.action === "devLaunch",
    "the prepared panel button lost its text/action",
  );
  assert(
    withPanel.prepared.yaml.includes("action: devLaunch") && withPanel.prepared.yaml.includes("Launch dev"),
    "the prepared YAML omits the button text/action",
  );
  const panelJson = JSON.parse(withPanel.prepared.json);
  const jsonButton = panelJson.panels
    .find((entry) => entry.id === "panel-actions")
    .elements.find((entry) => entry.id === "panel-actions-button");
  assert(jsonButton.text === "Launch dev" && jsonButton.action === "devLaunch", "the regenerated JSON lost the button action");
  const panelRegistry = JSON.parse(withPanel.prepared.registryJson);
  assert(panelRegistry.actions.includes("devLaunch"), "the merged registry lost the app action");

  const withSpot = prepareAddSpot(
    withPanel.prepared.manifest,
    "panel-actions",
    {
      kind: "button",
      group: "settings",
      surface: "dark-glass",
      variant: "default",
      text: "Run now",
      action: "devLaunch",
    },
    LIBRARY_CORPUS,
    registry,
  );
  assert(withSpot.ok, `button spot refused: ${withSpot.ok ? "" : withSpot.reason}`);
  const spot = withSpot.prepared.manifest.panels
    .find((entry) => entry.id === "panel-actions")
    .elements.at(-1);
  assert(spot.kind === "button" && spot.text === "Run now" && spot.action === "devLaunch", "the prepared spot button moved");
  assert(withSpot.prepared.json.includes('"action": "devLaunch"'), "the spot JSON lost the button action");

  const noAction = prepareAddSpot(
    withPanel.prepared.manifest,
    "panel-actions",
    { kind: "button", group: "settings", surface: "dark-glass", variant: "default", text: "No action" },
    LIBRARY_CORPUS,
    registry,
  );
  assert(!noAction.ok && noAction.reason.includes("needs an action"), "a button without an action was accepted");

  const unregistered = prepareAddSpot(
    withPanel.prepared.manifest,
    "panel-actions",
    {
      kind: "button",
      group: "settings",
      surface: "dark-glass",
      variant: "default",
      text: "Missing",
      action: "notRegistered",
    },
    LIBRARY_CORPUS,
    registry,
  );
  assert(
    !unregistered.ok &&
      unregistered.reason.includes("names action") &&
      unregistered.reason.includes("notRegistered"),
    `an unregistered action was accepted: ${unregistered.ok ? "ok" : unregistered.reason}`,
  );

  const noActions = { ...registry, actions: [] };
  const emptyRegistry = prepareAddSpot(
    withPanel.prepared.manifest,
    "panel-actions",
    {
      kind: "button",
      group: "settings",
      surface: "dark-glass",
      variant: "default",
      text: "No actions",
      action: "devLaunch",
    },
    LIBRARY_CORPUS,
    noActions,
  );
  assert(
    !emptyRegistry.ok && emptyRegistry.reason.includes("names action") && emptyRegistry.reason.includes("devLaunch"),
    "an app with no actions accepted a button action",
  );

  return "actions come from the registry; a new panel/spot button keeps text+action in YAML/JSON; missing, unregistered and empty-registry actions are refused";
});

const passed = results.filter((entry) => entry.ok).length;
const all = passed === results.length;
console.log(`\n${passed} / ${results.length}${all ? " PASS" : " - FAIL"}`);
if (!all) process.exit(1);
