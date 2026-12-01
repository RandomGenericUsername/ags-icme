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
  buildInventory,
  findConsumer,
  findInventory,
  inventoryIcons,
  walkInventory,
} from "../lib/workbench/inventory.ts";
import { canonicalize } from "../lib/workbench/serialize.ts";
import { manifestSetSurfaceStyleArgv } from "../lib/workbench/manifest-verbs.ts";
import * as descriptorModule from "../lib/workbench/descriptor.ts";
import {
  BAR_LAYOUT,
  BAR_LAYOUT_PANELS,
  CONSUMER_NOTICES,
  CONSUMERS,
  CORPUS,
  MISSING_GROUP_CONSUMER_LOAD,
  SLOTS,
  SLOTS_PANELS,
  V12_CORPUS,
  V12_ROWS,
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

// ---- fixture 6: import (scope, ladder, placeholders, style, new group) ----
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
  assert(colorField?.family === "color" && colorField.options?.includes("error"), "COLOR tokens must offer a role-pin dropdown");
  const opacityField = (managerModel.tokens?.fields ?? []).find((field) => field.token === "OPACITY_ARC_1");
  assert(opacityField?.family === "opacity", "OPACITY tokens must offer a numeric input");
  assert(
    workbench.stageTokens("volume", "max", { COLOR_FOREGROUND: "error", OPACITY_ARC_1: "0.35" }),
    "placeholder pins did not stage",
  );
  assert(workbench.ops().some((op) => op.kind === "tokens" && op.variant === "max"), "placeholder pins did not stage");
  workbench.open("bar-audio");
  managerModel = workbench.manager();
  const maxTile = (managerModel.tiles ?? []).find((entry) => entry.variant === "max");
  assert(maxTile?.art.includes(FALLBACK_PALETTE.error), "the COLOR_FOREGROUND pin (error) did not reach the tile bytes");
  assert(maxTile?.art.includes('opacity="0.35"'), "the OPACITY pin did not reach the tile bytes");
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
  const blocked = bench().addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: "OPACITY_EXTRA",
    role: "primary",
  });
  assert(blocked.ok === false && blocked.blocked === true, "OPACITY insertion must be a blocking finding");
  return "COLOR_* inserted at shape 1 then pinned to primary: render truth, template -> pin plan, save joins it; OPACITY_* names the itr gap";
});


// ---- inventory helpers (REQ-016) -----------------------------------------
const benchPanels = () => new Workbench({ corpus: loadCorpus().corpus, layout: SLOTS_PANELS });

function buildTree(workbench = benchPanels(), options = {}) {
  return buildInventory({
    descriptor: BAR_LAYOUT_PANELS,
    declarations: options.declarations ?? [],
    corpus: options.corpus ?? workbench.groups,
    resolve: (icon) => workbench.slotBytes(icon.slotId),
    render: (group, variant, surface) => workbench.render(group, variant, surface),
  });
}

function parentIndex(root) {
  const parents = new Map();
  const walk = (node) => {
    for (const child of node.children) {
      parents.set(child, node);
      walk(child);
    }
  };
  walk(root);
  return parents;
}

function chainTo(root, target) {
  const parents = parentIndex(root);
  const out = [];
  let current = target;
  while (current !== undefined) {
    out.unshift(current);
    current = parents.get(current);
  }
  return out;
}

// The structural root/category/group layers are asserted separately; a chain
// here is the consumer-relative path (consumer -> icon -> panel -> section).
const STRUCTURAL = new Set(["root", "category", "group"]);
const chainLabels = (root, target) =>
  chainTo(root, target)
    .filter((node) => !STRUCTURAL.has(node.kind))
    .map((node) => node.label);

function iconBySlot(root, slotId) {
  return inventoryIcons(root).find((node) => node.address?.slotId === slotId);
}

function groupNodes(root, consumerId) {
  const out = [];
  walkInventory(root, (node) => {
    if (node.kind === "group" && node.consumerId === consumerId) out.push(node);
  });
  return out;
}

function groupNode(root, consumerId, group) {
  return groupNodes(root, consumerId).find((node) => node.group === group) ?? null;
}

// ---- fixture 11: inventory (descriptor consumers -> icons -> panels) ------
await fixture("inventory", () => {
  const workbench = benchPanels();
  const tree = buildTree(workbench);
  assert(tree.kind === "root" && tree.label === "Icon consumers", "the tree root is the consumer list");
  const barTree = findConsumer(tree, "bar");
  assert(barTree !== null && barTree.label === "Bar", "the bar consumer is missing");
  assert(barTree.kind === "consumer", "the bar subtree is not a consumer");

  // The media/tray/recording rows are not icon slots, so they are listed as
  // honest unsupported rows in the live-widgets category.
  const widgets = barTree.children.find((node) => node.label === "Live bar widgets");
  assert(widgets !== undefined, "the live bar widgets category is missing");
  assert(
    widgets.children.map((node) => node.label).join(",") === "media,tray,recording",
    `unsupported bar widgets: ${widgets.children.map((node) => node.label).join(",")}`,
  );
  assert(widgets.children.every((node) => node.kind === "unsupported"), "a live bar widget is not honest");
  const icons = inventoryIcons(tree);
  const barSlotIds = icons
    .filter((icon) => icon.address.where === "bar slot")
    .map((icon) => icon.address.slotId);
  assert(
    barSlotIds.join(",") === "bar-battery,bar-bluetooth,bar-btop,bar-mic,bar-network,bar-power,bar-settings,bar-thunderbird,bar-audio",
    `bar slots in declaration order: ${barSlotIds.join(",")}`,
  );

  // Bluetooth bar icon -> Bluetooth popup -> that panel's icons.
  const btPopup = findInventory(tree, "panel:panel-bluetooth-popup");
  assert(btPopup !== null, "the Bluetooth popup is missing");
  assert(
    chainLabels(tree, btPopup).join(" > ") === "Bar > bluetooth > Bluetooth popup",
    `Bluetooth chain is ${chainLabels(tree, btPopup).join(" > ")}`,
  );
  const btIcons = inventoryIcons(btPopup).map((node) => node.address.slotId);
  assert(btIcons.includes("panel-bluetooth-popup-connected-row"), "the Bluetooth popup lost its connected row icon");
  assert(btIcons.includes("panel-bluetooth-popup-footer"), "the Bluetooth popup lost its footer icon");

  // Settings gear -> Settings -> Wi-Fi tile -> its page -> page icons.
  const settings = findInventory(tree, "panel:panel-settings");
  assert(settings !== null, "the Settings panel is missing");
  assert(
    chainLabels(tree, settings).join(" > ") === "Bar > settings > Settings",
    `Settings chain is ${chainLabels(tree, settings).join(" > ")}`,
  );
  const wifiPage = findInventory(tree, "panel:panel-settings-wifi");
  assert(wifiPage !== null, "the Wi-Fi settings page is missing");
  assert(
    chainLabels(tree, wifiPage).join(" > ") === "Bar > settings > Settings > Wi-Fi > Wi-Fi (settings page)",
    `Wi-Fi page chain is ${chainLabels(tree, wifiPage).join(" > ")}`,
  );
  const bluetoothPage = findInventory(tree, "panel:panel-settings-bluetooth");
  assert(
    chainLabels(tree, bluetoothPage).join(" > ") === "Bar > settings > Settings > Bluetooth > Bluetooth (settings page)",
    `Bluetooth page chain is ${chainLabels(tree, bluetoothPage).join(" > ")}`,
  );

  // Panel-internal triggers nest under the control that opens them.
  const speedtest = findInventory(tree, "panel:panel-wifi-speedtest");
  assert(
    chainLabels(tree, speedtest).join(" > ") === "Bar > network > Wi-Fi popup > settings-panel > Speed test settings",
    `speed-test chain is ${chainLabels(tree, speedtest).join(" > ")}`,
  );
  const audioSettings = findInventory(tree, "panel:panel-audio-settings");
  assert(
    chainLabels(tree, audioSettings).join(" > ") ===
      "Bar > volume > Sound panel > Output > settings-panel > Sound settings",
    `audio-settings chain is ${chainLabels(tree, audioSettings).join(" > ")}`,
  );

  // Every declared panel appears exactly once; no panel id is invented.
  const panelNodes = [];
  walkInventory(tree, (node) => {
    if (node.kind === "panel") panelNodes.push(node);
  });
  const declared = panelInventory(BAR_LAYOUT_PANELS).map((panel) => panel.title);
  assert(panelNodes.length === declared.length, `tree has ${panelNodes.length} panels, descriptor ${declared.length}`);
  assert(
    new Set(panelNodes.map((node) => node.label)).size === panelNodes.length,
    "a panel appears twice in the tree",
  );
  assert(
    panelNodes.every((node) => declared.includes(node.label)),
    `tree invented a panel: ${panelNodes.map((node) => node.label).join(", ")}`,
  );

  // Descriptor-only groups: every tree icon is a descriptor call site.
  const descriptorSlots = new Map(SLOTS_PANELS.map((slot) => [slot.id, slot]));
  for (const icon of icons) {
    const slot = descriptorSlots.get(icon.address.slotId);
    assert(slot !== undefined, `tree icon ${icon.address.slotId} is not a descriptor slot`);
    assert(
      slot.group === icon.address.group && slot.surface === icon.address.surface &&
        slot.stateKey === icon.address.stateKey,
      `tree icon ${icon.address.slotId} moved its address`,
    );
    assert(
      icon.art === workbench.slotBytes(icon.address.slotId),
      `tree icon ${icon.address.slotId} art is not the engine's warm render`,
    );
  }
  for (const slotId of ["bar-bluetooth", "panel-wifi-power", "panel-display-slider"]) {
    assert(iconBySlot(tree, slotId).art.includes("<svg"), `tree preview ${slotId} is not resolved art`);
  }
  const treeGroups = new Set(icons.map((icon) => icon.label));
  for (const absent of ["wlogout", "capture-tool", "email-client", "wallpaper-selector"]) {
    assert(CORPUS[absent] !== undefined, `the corpus fixture lost ${absent}`);
    assert(!treeGroups.has(absent), `the tree listed undeployed corpus group ${absent}`);
  }
  const descriptorGroups = [...new Set(SLOTS_PANELS.map((slot) => slot.group))].sort();
  assert(
    [...treeGroups].sort().join(",") === descriptorGroups.join(","),
    `tree groups ${[...treeGroups].sort().join(",")} != descriptor groups ${descriptorGroups.join(",")}`,
  );

  // Counts: consumer/panel/section = icons nested below; icon = group total.
  assert(tree.count === icons.length, `consumer count ${tree.count} != ${icons.length}`);
  assert(settings.count === inventoryIcons(settings).length, "the Settings count is not its nested icons");
  const settingsGroup = icons.filter((icon) => icon.label === "settings-panel").length;
  assert(settingsGroup > 1, "the settings-panel group is not shared across call sites");
  assert(
    icons.find((icon) => icon.label === "settings-panel")?.groupCount === settingsGroup,
    "the group count does not match the deployed settings-panel call sites",
  );

  return `Bar consumer first; BT icon -> Bluetooth popup -> ${btIcons.length} icons; settings -> Wi-Fi page; ${panelNodes.length} panels once; ${icons.length} descriptor-only icons`;
});

// ---- fixture 12: inventory-manager (click -> the existing manager) --------
await fixture("inventory-manager", () => {
  const workbench = benchPanels();
  const tree = buildTree(workbench);
  const samples = [
    "bar-bluetooth",
    "panel-wifi-power",
    "panel-display-slider",
    "panel-wifi-popup-known-row",
    "panel-audio-gear",
    "panel-wifi-popup-gear",
  ];
  for (const slotId of samples) {
    const icon = iconBySlot(tree, slotId);
    assert(icon !== undefined, `no tree icon for ${slotId}`);
    const model = workbench.open(slotId);
    assert(model.mode === "tiles" && (model.tiles ?? []).length > 0, `${slotId} opened no manager tiles`);
    assert(model.title.startsWith(icon.address.group), `${slotId} manager title ${model.title} is not ${icon.address.group}`);
  }

  const bluetooth = iconBySlot(tree, "bar-bluetooth");
  workbench.open(bluetooth.address.slotId);
  const bluetoothModel = workbench.manager();
  const names = (bluetoothModel.tiles ?? []).map((tile) => tile.variant);
  assert(names.join(",") === "bluetooth-on,bluetooth-off", `bluetooth manager tiles: ${names.join(",")}`);
  assert(bluetoothModel.styleAxis?.items.length >= 2, "the manager lost its style axis");
  assert(bluetoothModel.tiles.every((tile) => tile.inert === true), "a manager tile became assignable");

  // A descriptor icon whose group the corpus does not have is loud, not blank.
  const missing = iconBySlot(tree, "panel-audio-track");
  assert(missing !== undefined, "the media row is missing from the tree");
  const missingModel = workbench.open(missing.address.slotId);
  assert(missingModel.missing === true, "a missing group opened a fake manager");
  assert(missingModel.note.includes("media"), `the missing group is not named: ${missingModel.note}`);

  return `bar/panel tree icons open the same group-scoped manager (${samples.length} sampled); missing media group is honest`;
});

// ---- fixture 13: inventory-panels (expanders, order, nested counts) ------
await fixture("inventory-panels", () => {
  const workbench = benchPanels();
  const tree = buildTree(workbench);
  const settings = findInventory(tree, "panel:panel-settings");
  assert(
    settings.children.map((node) => node.label).join(",") === "Wi-Fi,Bluetooth,Hyprmod,Display,Sound",
    `Settings sections: ${settings.children.map((node) => node.label).join(",")}`,
  );
  const wifiTile = settings.children.find((node) => node.label === "Wi-Fi");
  assert(wifiTile !== null, "the Wi-Fi tile is missing");
  assert(wifiTile.kind === "section", "a settings tile is not a section");
  assert(wifiTile.children.length === 2, "the Wi-Fi tile does not hold its icon + page");
  assert(wifiTile.children[1].kind === "panel", "the Wi-Fi page is not nested under its tile");

  const bluetooth = findInventory(tree, "panel:panel-bluetooth-popup");
  const kinds = bluetooth.children.map((node) => node.kind);
  assert(kinds[0] === "icon", "the panel header icon is not first");
  assert(kinds.filter((kind) => kind === "section").length === 2, "the Bluetooth popup lost a section");
  assert(bluetooth.children[bluetooth.children.length - 1].kind === "icon", "the panel footer icon is not last");
  assert(bluetooth.count === inventoryIcons(bluetooth).length, "the Bluetooth panel count is not its icons");
  assert(bluetooth.children.filter((node) => node.kind === "section").every((node) => node.count >= 0), "a section count is invalid");

  const speedtest = findInventory(tree, "panel:panel-wifi-speedtest");
  assert(speedtest.children.length === 1, "the speed-test panel lost its section");
  assert(speedtest.count === 0, `the speed-test panel has ${speedtest.count} icons, want 0 (switch-only)`);
  assert(speedtest.children[0].count === 0, "the speed-test section invented an icon");
  assert(speedtest.children[0].children.length === 0, "the speed-test section invented a child");

  const pages = [
    "panel:panel-settings-wifi",
    "panel:panel-settings-bluetooth",
    "panel:panel-audio-settings",
    "panel:panel-wifi-speedtest",
  ];
  for (const id of pages) {
    const page = findInventory(tree, id);
    assert(page !== null && page.children.length > 0, `${id} is not expandable`);
    assert(page.supported === true, `${id} should be placeable`);
  }
  return "Settings tiles/pages expand in declared order; BT header -> sections -> footer; icon counts per panel/section";
});

// ---- fixture 14: inventory-honest (unsupported + missing + v1) -----------
await fixture("inventory-honest", () => {
  const workbench = benchPanels();
  const tree = buildTree(workbench);
  const barTree = findConsumer(tree, "bar");
  const widgets = barTree.children.find((node) => node.label === "Live bar widgets");
  const unsupported = widgets.children;
  assert(
    unsupported.map((node) => node.label).join(",") === "media,tray,recording",
    `unsupported bar rows: ${unsupported.map((node) => node.label).join(",")}`,
  );
  const media = unsupported.find((node) => node.label === "media");
  assert(media.reason.includes("media"), `media reason: ${media.reason}`);
  const tray = findInventory(tree, "panel:panel-tray");
  assert(tray !== null, "the tray panel is missing");
  assert(tray.supported === false, "the tray panel pretends its media-strip trigger resolves");
  assert(tray.reason.includes("media"), `tray reason: ${tray.reason}`);
  assert(parentIndex(tree).get(tray) === media, "the tray panel is not nested under the media strip");

  // An unresolved trigger is listed under the bar, never guessed onto a panel.
  const broken = {
    ...BAR_LAYOUT_PANELS,
    panels: BAR_LAYOUT_PANELS.panels.map((panel) =>
      panel.id === "panel-wifi-speedtest"
        ? { ...panel, trigger: { ...panel.trigger, nodeId: "missing-control" } }
        : panel,
    ),
  };
  const brokenTree = buildInventory({
    descriptor: broken,
    declarations: [],
    corpus: CORPUS,
    resolve: () => "",
  });
  const brokenPage = findInventory(brokenTree, "panel:panel-wifi-speedtest");
  assert(brokenPage !== null, "the unresolved panel disappeared");
  assert(brokenPage.supported === false, "an unresolved trigger was guessed");
  assert(brokenPage.reason.includes("missing-control"), `unresolved reason: ${brokenPage.reason}`);
  const brokenChain = chainTo(brokenTree, brokenPage);
  assert(
    brokenChain.some((node) => node.kind === "consumer" && node.label === "Bar"),
    "an unresolved panel is not listed under the bar consumer",
  );

  // Missing/invalid artifacts are visible facts, not a fallback layout.
  assert(
    MISSING_DESCRIPTOR_NOTICE === "bar layout descriptor not found - start the bar",
    `wrong missing notice: ${MISSING_DESCRIPTOR_NOTICE}`,
  );
  assert(parseBarLayout("not json").ok === false, "invalid JSON parsed as a descriptor");
  assert(parseBarLayout('{"version":2,"bar":[],"panel":{"id":"p","rows":[]}}').ok === false, "wrong version parsed");

  // A v1 descriptor (no inventory) still nests its legacy connectivity panel
  // under the settings opener, and does not duplicate the v0.6.44 inventory.
  const legacyTree = buildInventory({
    descriptor: BAR_LAYOUT,
    declarations: [],
    corpus: CORPUS,
    resolve: (icon) => benchPanels().slotBytes(icon.slotId),
  });
  const legacyPanel = findInventory(legacyTree, "panel:settings-panel");
  assert(legacyPanel !== null, "the v1 connectivity panel is missing");
  assert(chainLabels(legacyTree, legacyPanel).join(" > ") === "Bar > settings > settings-panel", "v1 panel chain moved");
  assert(inventoryIcons(legacyPanel).length === BAR_LAYOUT.panel.rows.length, "the v1 panel lost rows");
  assert(
    inventoryIcons(legacyTree).every((icon) => icon.address.where === "bar slot" || icon.address.where === "panel row"),
    "a v1 tree icon has no address kind",
  );
  const v044Icons = inventoryIcons(tree);
  assert(
    v044Icons.every((icon) => !icon.address.slotId.startsWith("connectivity-")),
    "the tree listed the retired connectivity duplicates",
  );
  return "media/tray/recording + tray panel honest; unresolved trigger named; missing/invalid pinned; v1 panel nests under settings";
});

// ---- fixture 15: consumers (declaration-rooted tree, unassigned, missing) --
await fixture("consumers", () => {
  const workbench = new Workbench({ corpus: V12_CORPUS, palette: FALLBACK_PALETTE, layout: SLOTS_PANELS });
  const tree = buildTree(workbench, { declarations: CONSUMERS, corpus: V12_CORPUS });
  assert(CONSUMER_NOTICES.length === 0, `declaration fixture notices: ${CONSUMER_NOTICES.join("; ")}`);
  assert(tree.kind === "root", "the consumers tree is not rooted at the declaration list");

  // Every declared consumer appears exactly once, deterministically sorted.
  const consumerIds = tree.children
    .filter((node) => node.kind === "consumer")
    .map((node) => node.consumerId);
  assert(
    consumerIds.join(",") === "bar,capture,clipboard,notifications,wallpaper-selector,wlogout",
    `consumers: ${consumerIds.join(",")}`,
  );
  assert(new Set(consumerIds).size === consumerIds.length, "a declared consumer appears twice");

  // Categories are in declaration order and every declared bar group resolves.
  const bar = findConsumer(tree, "bar");
  const categories = bar.children.filter((node) => node.kind === "category");
  assert(categories[0].label === "Bar" && categories[1].label === "Panels", `bar categories: ${categories.map((node) => node.label).join(",")}`);
  for (const group of ["app-icons", "battery", "bluetooth", "brightness", "btop", "media-controls", "media-transport", "media-transport-panel", "microphone", "network", "power-menu", "power-mode", "settings", "settings-panel", "thunderbird", "tray", "volume"]) {
    const node = groupNode(tree, "bar", group);
    assert(node !== null, `bar group ${group} is missing`);
    assert(node.declared === true, `bar group ${group} is not declared`);
    assert(node.surface !== undefined && node.styles.length > 0, `bar group ${group} has no surface/styles`);
  }
  // The live descriptor models the bar band; the rest is declared-not-modeled.
  const network = groupNode(tree, "bar", "network");
  assert(network.modeled === true, "the network group is not modeled by the live descriptor");
  assert(network.children.some((node) => node.kind === "icon" && node.address.stateKey === "wifi-full"), "the live network state is not shown");
  for (const group of ["media-controls", "media-transport", "media-transport-panel", "tray", "app-icons", "power-mode", "brightness"]) {
    const node = groupNode(tree, "bar", group);
    assert(node !== null, `declared-but-not-modeled group ${group} is missing`);
    assert(node.modeled === false, `${group} pretends the descriptor models it`);
    assert(node.children.every((child) => child.kind === "variant"), `${group} did not fall back to its corpus rows`);
  }

  // Clipboard's solid override: window context, explicit solid surface.
  const clipboard = findConsumer(tree, "clipboard");
  const clipboardCategory = clipboard.children[0];
  assert(clipboardCategory.surface === "solid", `clipboard category surface: ${clipboardCategory.surface}`);
  assert(clipboardCategory.children[0].surface === "solid", "the ui group resolved off solid");
  assert(clipboardCategory.children[0].variantCount > 0, "the solid ui group has no corpus rows");

  // wlogout is a non-AGS consumer and still owns its group.
  const wlogout = findConsumer(tree, "wlogout");
  assert(wlogout !== null && wlogout.children[0].children[0].group === "wlogout", "wlogout lost its group");

  // Unassigned: every corpus group no declaration and no descriptor references,
  // exactly once; the count is visible on the row.
  const unassigned = tree.children.find((node) => node.kind === "unassigned");
  assert(unassigned !== undefined, "the Unassigned root is missing");
  const unassignedGroups = unassigned.children.map((node) => node.group);
  assert(unassignedGroups.join(",") === "email-client,wallpaper-selector", `unassigned groups: ${unassignedGroups.join(",")}`);
  assert(unassigned.groupCount === unassignedGroups.length, "the Unassigned count is not visible");
  const allGroupNodes = [];
  walkInventory(tree, (node) => {
    if (node.kind === "group") allGroupNodes.push(node);
  });
  for (const group of unassignedGroups) {
    assert(
      allGroupNodes.filter((node) => node.unassigned === true && node.group === group).length === 1,
      `${group} is not under Unassigned exactly once`,
    );
  }

  // A declaration naming a missing corpus group is an error node, not a hidden consumer.
  const ghostTree = buildInventory({
    descriptor: BAR_LAYOUT_PANELS,
    declarations: MISSING_GROUP_CONSUMER_LOAD.declarations,
    corpus: V12_CORPUS,
    resolve: () => "",
    render: () => "",
  });
  const ghost = findConsumer(ghostTree, "ghost");
  assert(ghost !== null, "the consumer with a missing group was hidden");
  const error = ghost.children[0].children[0];
  assert(error.kind === "unsupported", "the missing group is not an error node");
  assert(error.reason.includes("ghost-group"), `missing group reason: ${error.reason}`);

  return `${consumerIds.length} consumers once; bar categories ${categories.map((node) => node.label).join("/")}; 17 bar groups resolved; ${unassignedGroups.length} unassigned (${unassignedGroups.join(", ")}); missing group is a named error node`;
});

// ---- fixture 16: triggers (identity nesting, no alias seam) --------------
await fixture("triggers", () => {
  assert(
    !("BAR_TRIGGER_SLOT_ALIASES" in descriptorModule),
    "the bar-trigger alias table still exists",
  );
  const tree = buildTree();
  const parents = parentIndex(tree);
  const pairs = [
    ["panel:panel-settings", "bar-settings"],
    ["panel:panel-wifi-popup", "bar-network"],
    ["panel:panel-bluetooth-popup", "bar-bluetooth"],
    ["panel:panel-battery-popup", "bar-battery"],
    ["panel:panel-audio", "bar-audio"],
    ["panel:panel-tray", "bar-media"],
  ];
  for (const [panelId, slotId] of pairs) {
    const panel = findInventory(tree, panelId);
    assert(panel !== null, `${panelId} is missing`);
    const parent = parents.get(panel);
    assert(parent !== undefined, `${panelId} has no parent`);
    if (slotId === "bar-media") {
      assert(parent.id === "bar:bar-media", `the tray is not under the media widget: ${parent.id}`);
    } else {
      assert(parent.address?.slotId === slotId, `${panelId} nests under ${parent.address?.slotId}, want ${slotId}`);
    }
  }

  // A trigger with no matching slot is an honest unsupported node, never guessed.
  const broken = {
    ...BAR_LAYOUT_PANELS,
    panels: BAR_LAYOUT_PANELS.panels.map((panel) =>
      panel.id === "panel-wifi-popup"
        ? { ...panel, trigger: { ...panel.trigger, nodeId: "no-such-slot" } }
        : panel,
    ),
  };
  const brokenTree = buildInventory({
    descriptor: broken,
    declarations: [],
    corpus: CORPUS,
    resolve: () => "",
  });
  const brokenPanel = findInventory(brokenTree, "panel:panel-wifi-popup");
  assert(brokenPanel !== null, "the unresolved panel disappeared");
  assert(brokenPanel.supported === false, "an unmatched trigger was guessed");
  assert(brokenPanel.reason.includes("no-such-slot"), `unmatched reason: ${brokenPanel.reason}`);

  return "six bar triggers nest under their emitted slot ids directly; no alias table; unmatched trigger is unsupported";
});

const passed = results.filter((entry) => entry.ok).length;
const all = passed === results.length;
console.log(`\n${passed} / ${results.length}${all ? " PASS" : " - FAIL"}`);
if (!all) process.exit(1);
