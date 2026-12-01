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
// `dotfiles-assets` v1.0.0 `icons/mappings/icons.yaml`: 23 groups, 130 rows),
// so group names, variant names, styles, state keys and art are the real ones.
//
// Usage: node tests/workbench-fixtures.mjs

import { Workbench, buildCorpus, isResolved } from "../lib/workbench/engine.ts";
import { FALLBACK_PALETTE } from "../lib/workbench/art.ts";
import { CHROME, SCENE, deriveSlots, zoomScale } from "../lib/workbench/layout.ts";
import {
  MISSING_DESCRIPTOR_NOTICE,
  NODE_MARKER_PREFIX,
  desktopFromBarLayout,
  markNodeIds,
  nodeKinds,
  panelInventory,
  panelSlotSites,
  parseBarLayout,
  scaleDesktopDescriptor,
  triggerNodeBySlot,
} from "../lib/workbench/descriptor.ts";
import { parseDesktopDescriptor } from "ags-platform/kit/desktop/descriptor";
import { readDesktopValue, renderDesktopBar } from "ags-platform/kit/desktop/views";
import { renderDesktopPanels } from "ags-platform/kit/desktop/panels";
import {
  back,
  canOpenPanel,
  closeAll,
  indexPanels,
  openPanel,
  openTriggerIds,
  visiblePanels,
} from "../lib/workbench/panels.ts";
import { canonicalize } from "../lib/workbench/serialize.ts";
import { manifestSetSurfaceStyleArgv } from "../lib/workbench/manifest-verbs.ts";
import {
  BAR_LAYOUT,
  BAR_LAYOUT_PANELS,
  CORPUS,
  DESKTOP_DESCRIPTOR,
  DESKTOP_DESCRIPTOR_PANELS,
  SLOTS,
  SLOTS_PANELS,
  V12_CORPUS,
  V12_ROWS,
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

/** Every child node of a kit node (centerbox/box/button/scroll). */
function childrenOf(node) {
  switch (node.kind) {
    case "centerbox":
      return [...node.start, ...node.center, ...node.end];
    case "box":
    case "button":
      return node.children;
    case "scroll":
      return [node.child];
    default:
      return [];
  }
}

function walkNodes(root, visit) {
  visit(root);
  for (const child of childrenOf(root)) walkNodes(child, visit);
}

/** Every icon image source in a rendered tree, in render order. */
function imageSources(root) {
  const out = [];
  walkNodes(root, (node) => {
    if (node.kind !== "image") return;
    const source = readDesktopValue(node.props.source);
    if (source === null) return;
    out.push(source.kind === "name" ? source.name : source.path);
  });
  return out;
}

/** The handler count of a rendered tree (the inert proof). */
function handlerCount(root) {
  let count = 0;
  walkNodes(root, (node) => {
    if (node.kind === "button" && node.props.onClicked) count += 1;
    if (node.kind === "switch" && node.props.onToggled) count += 1;
    if (node.kind === "slider" && node.props.onChange) count += 1;
  });
  return count;
}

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
  const model = workbench.popover();
  const strings = [model.title, model.ink.sentence, model.note ?? ""];
  for (const tile of model.tiles ?? []) strings.push(tile.inspect.template, tile.inspect.artifact);
  workbench.open("bar-bluetooth");
  const style = workbench.popover();
  strings.push(style.styleAxis?.note ?? "", style.surfaceNote ?? "");
  // a call site on a surface the group does not declare is loud, in ASCII
  workbench.open("panel-display");
  const panel = workbench.popover();
  assert(panel.surfaceNote?.includes("wallpaper"), "an unserved surface must be named");
  strings.push(panel.surfaceNote ?? "");
  workbench.beginImportSearch();
  const search = workbench.popover();
  strings.push(
    search.importStep?.searchLabel ?? "",
    search.importStep?.placeholder ?? "",
    search.importStep?.hint ?? "",
    search.importStep?.dropCurrentLabel ?? "",
    search.importStep?.newGroupLabel ?? "",
    search.importStep?.note ?? "",
  );
  workbench.beginNewGroup();
  const newGroup = workbench.popover().newGroup;
  strings.push(newGroup?.nameLabel ?? "", newGroup?.surfaceLabel ?? "", newGroup?.servesLabel ?? "");
  workbench.beginNewStyle();
  strings.push(workbench.popover().newStyle?.nameLabel ?? "", workbench.popover().newStyle?.note ?? "");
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
  assert(SCENE.width === 1920 && SCENE.height === 1080, "scene is not 1920x1080");
  assert(CHROME.barHeight === 48, `bar is ${CHROME.barHeight}px, want 48`);
  assert(CHROME.barIcon === 28, `bar icon is ${CHROME.barIcon}px, want 28`);
  assert(CHROME.panelWidth === 340, `panel is ${CHROME.panelWidth}px, want 340`);
  assert(CHROME.rowHeight === 44, `panel row is ${CHROME.rowHeight}px, want 44`);
  assert(CHROME.panelIcon === 20, `panel icon is ${CHROME.panelIcon}px, want 20`);
  assert(CHROME.rowChevron === 10, `panel chevron is ${CHROME.rowChevron}px, want 10`);
  assert(workbench.panelVisible() === false, "the settings panel must start closed");
  assert(nodeKinds(BAR_LAYOUT).get("bar-settings"), "panel-opener");
  assert(workbench.slot("bar-settings")?.group, "settings");
  assert(workbench.togglePanel() === true, "the panel opener must open the panel");
  assert(workbench.panelVisible() === true, "the panel did not open");
  assert(workbench.setPanelOpen(false) === false, "the panel did not close");
  assert(workbench.slots.length === 13, "the panel toggle changed the slot layout");
  assert(zoomScale("fit", 960, 540) === 0.5, "fit zoom is not computed from the viewport");
  assert(zoomScale("1", 960, 540) === 1 && zoomScale("2", 960, 540) === 2, "1:1 / 2x are fixed scales");
  const bar = workbench.slotBytes("bar-audio");
  const panel = workbench.slotBytes("panel-hyprmod");
  assert(bar.includes(FALLBACK_PALETTE.on_backdrop), "bar glyph ink is not the live on_backdrop");
  assert(panel.includes(FALLBACK_PALETTE.on_surface), "panel glyph ink is not the live on_surface");
  return "13 slots painted - bar 48 - icons 28/20 - panel 340x44 - live ink drawn as a result";
});

// ---- fixture 3: scope (group-scoped picker only) --------------------------
await fixture("scope", () => {
  const workbench = bench();
  workbench.open("bar-bluetooth");
  const model = workbench.popover();
  assert(model.width === 300, `popover is ${model.width}px, want ${CHROME.popoverWidth}`);
  assert(model.title.includes("bluetooth"), `popover title wrong: ${model.title}`);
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
  const tiles = workbench.popover().tiles ?? [];
  for (const tile of tiles) assert(tile.inert === true, "a variant tile must be inspection-only");
  assert(workbench.tapTile("max").staged === false, "a tile click staged something");
  assert(workbench.stagedCount() === 0, "a tile click staged something - remapping must be impossible");
  assert(workbench.slotBytes("bar-audio") === volumeBefore, "a tile click changed the canvas");
  assert(workbench.variantFor("volume", "volume-medium") === "medium", "the state map moved");

  const liveNetworkState = SLOTS.find((slot) => slot.id === "bar-network").stateKey;
  const before = workbench.slotBytes("bar-network");
  workbench.open("bar-network");
  const axis = workbench.popover().styleAxis?.items ?? [];
  assert(axis.length === 3, `network style axis missing: ${axis.map((i) => i.style).join(",")}`);
  const defaultTiles = (workbench.popover().tiles ?? []).map((tile) => tile.variant);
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
  const barTile = (workbench.popover().tiles ?? []).find((tile) => tile.ringed);
  workbench.open("panel-bluetooth-badge");
  const panelModel = workbench.popover();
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
  assert(other.popover().surfaceNote?.includes("wallpaper"), "an unserved surface must warn");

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
  let popover = workbench.popover();
  const tile = (popover.tiles ?? []).find((entry) => entry.variant === "star");
  assert(tile, "staged import tile missing from the bluetooth grid");
  assert(tile.staged, "import tile not marked staged");
  assert(
    (popover.tiles ?? []).length === 3,
    `bluetooth rune grid + the imported row should have 3 tiles, has ${(popover.tiles ?? []).length}`,
  );
  assert(tile.art.includes(FALLBACK_PALETTE.on_backdrop), "imported tile not rendered in the slot's computed ink");
  workbench.open("bar-audio");
  assert(!(workbench.popover().tiles ?? []).some((entry) => entry.variant === "star"), "imported bluetooth tile leaked into the volume picker");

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
  popover = workbench.popover();
  assert(popover.nameStep?.ladderNote?.includes("Ladder detected"), "ladder note missing in the import step");
  const opacityFields = (popover.nameStep?.fields ?? []).filter((field) => field.token.startsWith("OPACITY_"));
  assert(opacityFields.length >= 2, "OPACITY_* params not proposed for the ladder");
  workbench.close();

  // placeholders: icme's core job, first-class on every variant tile.
  // volume/max draws the canonical strips template: COLOR_FOREGROUND + ARC_1.
  workbench.open("bar-audio");
  popover = workbench.popover();
  assert((popover.tiles ?? []).some((entry) => entry.variant === "max"), "volume max tile missing");
  workbench.openTokens("max");
  popover = workbench.popover();
  assert((popover.tokens?.fields ?? []).length === 2, `volume max should list 2 tokens, has ${(popover.tokens?.fields ?? []).length}`);
  const colorField = (popover.tokens?.fields ?? []).find((field) => field.token === "COLOR_FOREGROUND");
  assert(colorField?.family === "color" && colorField.options?.includes("error"), "COLOR tokens must offer a role-pin dropdown");
  const opacityField = (popover.tokens?.fields ?? []).find((field) => field.token === "OPACITY_ARC_1");
  assert(opacityField?.family === "opacity", "OPACITY tokens must offer a numeric input");
  assert(
    workbench.stageTokens("volume", "max", { COLOR_FOREGROUND: "error", OPACITY_ARC_1: "0.35" }),
    "placeholder pins did not stage",
  );
  assert(workbench.ops().some((op) => op.kind === "tokens" && op.variant === "max"), "placeholder pins did not stage");
  workbench.open("bar-audio");
  popover = workbench.popover();
  const maxTile = (popover.tiles ?? []).find((entry) => entry.variant === "max");
  assert(maxTile?.art.includes(FALLBACK_PALETTE.error), "the COLOR_FOREGROUND pin (error) did not reach the tile bytes");
  assert(maxTile?.art.includes('opacity="0.35"'), "the OPACITY pin did not reach the tile bytes");
  assert(maxTile?.staged, "a pinned variant must be marked staged");

  // style axis on the real styled group (network declares default/bold/rounded):
  // NAME-ONLY creation, then load one SVG per state
  workbench.open("bar-network");
  popover = workbench.popover();
  assert(popover.styleAxis?.canAddStyle, "the + style entry point is missing");
  workbench.beginNewStyle();
  popover = workbench.popover();
  assert(popover.newStyle?.nameLabel === "Style name", "style form missing the name field");
  assert(
    popover.newStyle !== undefined &&
      Object.keys(popover.newStyle).sort().join(",") === "nameLabel,note",
    "style form must offer nothing but the name (owner decree: no stroke/line knobs)",
  );
  const beforeStyle = workbench.ops().length;
  assert(workbench.createStyle("network", "sharp"), "style creation refused");
  assert(workbench.ops().length === beforeStyle + 1, "style creation did not stage exactly one op");
  const drop = workbench.beginStyleDrop("network", "wallpaper", "sharp");
  assert(drop.drop?.target === "network/sharp", `load step must name the group/style target, got ${drop.drop?.target}`);
  assert(drop.drop?.load === true, "load step must be the art-load path");
  workbench.open("bar-network");
  const sharp = (workbench.popover().styleAxis?.items ?? []).find((item) => item.style === "sharp");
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
    (workbench.popover().styleAxis?.items ?? []).some((item) => item.style === "sharp"),
    "axis lost the staged style after the art load",
  );
  assert(workbench.applyStyle("network", "sharp"), "clicking the staged style did not apply it");
  const medium = workbench.render("network", "wifi-medium-default", "wallpaper", "sharp");
  assert(medium.includes("M12 3l9 18"), "loaded style art did not reach the rendered bytes");
  const networkBytes = workbench.slotBytes("bar-network");
  assert(networkBytes.includes("stroke-dasharray"), "a state without loaded art under a new style must show the empty placeholder");
  const sharpTiles = workbench.popover().tiles ?? [];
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
    written.writes.map((write) => write.kind).join(",") === "template,variant,pin",
    `the write plan is not template -> variant -> pin: ${written.writes.map((write) => write.kind).join(",")}`,
  );
  assert(written.writes[1].variant === "star" && written.writes[1].group === "bluetooth", "the import row is not the add-variant verb payload");
  // bluetooth declares the rune/badge axis, so a new row must name its style
  assert(written.writes[1].style === "rune", `a styled group's row must carry --style (got ${written.writes[1].style})`);
  assert(workbench.ops().length === 0, "staging not cleared by save");
  assert(result.pipeline.join(",") === "writing,saved,regenerating,refreshed", `pipeline sequence wrong: ${result.pipeline.join(",")}`);
  assert(workbench.footer().text.includes("nothing staged"), "footer did not reset after save");
  assert(workbench.group("bluetooth")?.variants.star !== undefined, "imported variant did not join the model on save");
  assert(workbench.variantFor("bluetooth", "star") === "star", "the imported row does not resolve");
  assert(workbench.drawer().sentences.length === 0, "drawer still lists staged changes after save");
  return "diff shown - plan template -> variant -> pin - pipeline writing->saved->regenerating->refreshed - staging cleared - star became a real row";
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
  const before = workbench.render("volume", "max", "wallpaper");
  const added = workbench.addPlaceholder({
    group: "volume",
    variant: "max",
    shapeId: 1,
    token: "COLOR_HIGHLIGHT",
    role: "primary",
  });
  assert(added.ok, `add placeholder refused: ${added.reason}`);
  assert((added.shapeIds ?? []).join(",") === "1", `touched shapes: ${(added.shapeIds ?? []).join(",")}`);
  const inserted = workbench.render("volume", "max", "wallpaper");
  assert(inserted.includes(FALLBACK_PALETTE.primary), "the inserted token did not take the pinned role");
  assert(!/\{\{/.test(inserted), "the inserted token is unresolved");
  const plan = workbench.writeInstructions();
  assert(
    plan.map((write) => write.kind).join(",") === "placeholder,pin",
    `placeholder plan order: ${plan.map((write) => write.kind).join(",")}`,
  );
  assert(
    plan[0].kind === "placeholder" &&
      plan[0].templateRel === "volume/default/icon.svg" &&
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
  assert(workbench.render("volume", "max", "wallpaper") !== before, "the saved art did not change");
  assert(
    workbench.tokenFields("volume", "max", "wallpaper").some((field) => field.token === "COLOR_HIGHLIGHT"),
    "the saved placeholder is missing from the editor",
  );
  const blocked = bench().addPlaceholder({
    group: "volume",
    variant: "max",
    shapeId: 1,
    token: "OPACITY_EXTRA",
    role: "primary",
  });
  assert(blocked.ok === false && blocked.blocked === true, "OPACITY insertion must be a blocking finding");
  return "COLOR_* inserted at shape 1 then pinned to primary: render truth, template -> pin plan, save joins it; OPACITY_* names the itr gap";
});


// ---- fixture 11: canvas (the emitted descriptor through the platform kit) --
await fixture("canvas", () => {
  // The fixture artifact validates as a platform descriptor (one schema, one
  // renderer). `JSON.parse` proves it is serialisable data, not live objects.
  const roundTripped = parseDesktopDescriptor(JSON.parse(JSON.stringify(DESKTOP_DESCRIPTOR)));
  assert(JSON.stringify(roundTripped) === JSON.stringify(DESKTOP_DESCRIPTOR), "descriptor round-trip moved");
  assert(roundTripped.sections.start.length === 1, "start section is not the workspaces node");
  assert(roundTripped.sections.center.length === 1, "center section is not the clock node");
  assert(roundTripped.sections.end.length === 8, `end section has ${roundTripped.sections.end.length} nodes`);

  // Render the ONE kit tree with inert chrome; collect every node id.
  const view = renderDesktopBar(roundTripped, {
    icons: (group, surface, stateKey) => ({ kind: "name", name: `${group}/${stateKey}@${surface}` }),
    inert: true,
  });
  const nodeIds = [];
  const collect = (node) => {
    if (node.nodeId !== undefined) nodeIds.push(node.nodeId);
    const children =
      node.kind === "centerbox"
        ? [...node.start, ...node.center, ...node.end]
        : node.kind === "box" || node.kind === "button"
          ? node.children
          : [];
    for (const child of children) collect(child);
  };
  collect(view.bar);
  collect(view.panel);
  const declared = [
    "workspaces",
    "clock",
    ...BAR_LAYOUT.bar.filter((entry) => entry.slot !== undefined).map((entry) => entry.slot),
    ...BAR_LAYOUT.panel.rows.map((row) => row.slot),
  ];
  for (const id of declared) {
    const count = nodeIds.filter((value) => value === id).length;
    assert(count === 1, `declared node ${id} rendered ${count} times`);
  }
  assert(new Set(nodeIds).size === nodeIds.length, `duplicate rendered node ids: ${nodeIds.join(",")}`);

  // The GTK side finds each node by the `wb-node-<id>` class `markNodeIds`
  // adds, so the controller never depends on container child order.
  const markers = [];
  const walkMarkers = (node) => {
    const raw = node.props.class;
    const value = typeof raw === "function" ? raw() : raw;
    for (const token of String(value ?? "").split(/\s+/)) {
      if (token.startsWith(NODE_MARKER_PREFIX)) markers.push(token.slice(NODE_MARKER_PREFIX.length));
    }
    const children =
      node.kind === "centerbox"
        ? [...node.start, ...node.center, ...node.end]
        : node.kind === "box" || node.kind === "button"
          ? node.children
          : [];
    for (const child of children) walkMarkers(child);
  };
  walkMarkers(markNodeIds(view.bar));
  walkMarkers(markNodeIds(view.panel));
  for (const id of declared) {
    assert(markers.filter((value) => value === id).length === 1, `node marker ${id} is not unique`);
  }

  // Every address-bearing node is an engine slot with the SAME address, and
  // every slot is one of those nodes (no extra demo call site).
  const addresses = BAR_LAYOUT.bar
    .filter((entry) => entry.group !== undefined)
    .map((entry) => [entry.slot, entry.group, entry.surface, entry.stateKey])
    .concat(
      BAR_LAYOUT.panel.rows.map((row) => [row.slot, row.group, row.surface, row.stateKey]),
    );
  assert(addresses.length === 13, `descriptor has ${addresses.length} icon addresses`);
  assert(SLOTS.length === 13, `engine slots: ${SLOTS.length}`);
  for (const [id, group, surface, stateKey] of addresses) {
    const slot = SLOTS.find((entry) => entry.id === id);
    assert(slot !== undefined, `no engine slot for descriptor node ${id}`);
    assert(
      slot.group === group && slot.surface === surface && slot.stateKey === stateKey,
      `slot ${id} maps ${slot.group}/${slot.surface}/${slot.stateKey}, descriptor says ${group}/${surface}/${stateKey}`,
    );
    const node = view.nodes?.[id];
    assert(node === undefined || node.nodeId === id, `kit node ${id} lost its nodeId`);
  }

  // Every slot paints the engine's save-truth bytes, and the kit node id is
  // the address the controller attaches to.
  const workbench = bench(FALLBACK_PALETTE);
  for (const slot of SLOTS) {
    const bytes = workbench.slotBytes(slot.id);
    assert(bytes.includes("<svg") && isResolved(bytes), `slot ${slot.id} did not paint resolved bytes`);
  }

  // The panel is closed by default and the descriptor's panel-opener is the
  // node that opens it (the workbench never special-cases a slot id).
  assert(workbench.panelVisible() === false, "the panel must start closed");
  assert(nodeKinds(BAR_LAYOUT).get("bar-settings"), "panel-opener");
  assert(workbench.togglePanel() === true, "the offered panel opener action did not open the panel");
  assert(workbench.panelVisible() === true, "the panel did not open");
  assert(workbench.setPanelOpen(false) === false, "the panel did not close");

  // Kinds the shared kit does not implement are REPORTED, never re-created.
  const withMedia = {
    ...BAR_LAYOUT,
    bar: [...BAR_LAYOUT.bar, { kind: "media", slot: "bar-media", inert: true }],
  };
  const adapted = desktopFromBarLayout(withMedia);
  assert(adapted.unsupported.includes("bar-media"), "unsupported chrome was silently dropped");
  assert(
    !JSON.stringify(adapted.descriptor).includes("bar-media"),
    "unsupported chrome leaked into the kit descriptor",
  );

  // Missing/invalid artifacts are visible facts, not a fallback layout.
  assert(
    MISSING_DESCRIPTOR_NOTICE === "bar layout descriptor not found - start the bar",
    `wrong missing notice: ${MISSING_DESCRIPTOR_NOTICE}`,
  );
  assert(parseBarLayout("not json").ok === false, "invalid JSON parsed as a descriptor");
  assert(parseBarLayout('{"version":2,"bar":[],"panel":{"id":"p","rows":[]}}').ok === false, "wrong version parsed");

  // Zoom is a metric scale of the SAME descriptor (no second widget path).
  const doubled = scaleDesktopDescriptor(roundTripped, 2);
  assert(doubled.metrics.barHeight === 96, `2x bar is ${doubled.metrics.barHeight}`);
  assert(doubled.metrics.panelWidth === 680, `2x panel is ${doubled.metrics.panelWidth}`);
  const battery = doubled.sections.end.find((item) => item.id === "bar-battery");
  assert(battery?.iconSize === 72, `2x battery icon is ${battery?.iconSize}`);

  return "13 descriptor slots paint - 15 declared nodes exactly once - panel closed, opener toggles - media reported, not faked - missing notice pinned";
});

// ---- fixture 12: panels (the inventory renders once through the kit) -------
await fixture("panels", () => {
  // The artifact's inventory is the platform's own data: parse it, round-trip
  // it, and render every panel through the ONE kit entry point.
  const descriptor = parseDesktopDescriptor(JSON.parse(JSON.stringify(DESKTOP_DESCRIPTOR_PANELS)));
  assert(
    JSON.stringify(descriptor) === JSON.stringify(DESKTOP_DESCRIPTOR_PANELS),
    "panel descriptor round-trip moved",
  );
  const panels = panelInventory(BAR_LAYOUT_PANELS);
  assert(panels.length === 10, `inventory has ${panels.length} panels`);
  const expected = [
    "panel-settings",
    "panel-settings-wifi",
    "panel-settings-bluetooth",
    "panel-wifi-popup",
    "panel-bluetooth-popup",
    "panel-battery-popup",
    "panel-audio",
    "panel-tray",
    "panel-audio-settings",
    "panel-wifi-speedtest",
  ];
  assert(
    JSON.stringify(descriptor.panels?.map((panel) => panel.id)) === JSON.stringify(expected),
    "the inventory order is not the emitted order",
  );

  const views = renderDesktopPanels(descriptor, { icons: kitIcons, inert: true });
  assert(views.length === panels.length, `rendered ${views.length} panels for ${panels.length} definitions`);
  const seen = new Set();
  const panelNodeIds = [];
  for (let index = 0; index < views.length; index += 1) {
    const view = views[index];
    const definition = panels[index];
    assert(view.id === definition.id, `panel ${definition.id} rendered as ${view.id}`);
    assert(view.node.nodeId === definition.id, `panel ${definition.id} lost its node id`);
    assert(!seen.has(view.id), `panel ${view.id} rendered twice`);
    seen.add(view.id);
    assert(
      view.triggerNodeId === (definition.trigger?.nodeId ?? null),
      `panel ${view.id} trigger drifted`,
    );
    const rendered = imageSources(view.node);
    const declared = declaredPanelSlots(definition);
    assert(
      JSON.stringify(rendered) === JSON.stringify(declared),
      `panel ${view.id} slots ${JSON.stringify(rendered)} != declared ${JSON.stringify(declared)}`,
    );
    walkNodes(view.node, (node) => {
      if (node.nodeId !== undefined) panelNodeIds.push(node.nodeId);
    });
  }
  assert(
    new Set(panelNodeIds).size === panelNodeIds.length,
    "a panel node id is not unique across the inventory",
  );

  // Every declared icon slot is one engine slot with the same address, and the
  // marker is the rendered node the GTK side attaches to.
  const sites = panelSlotSites(panels);
  assert(sites.length === 24, `inventory declares ${sites.length} icon slots`);
  for (const site of sites) {
    const slot = SLOTS_PANELS.find((entry) => entry.id === site.id);
    assert(slot !== undefined, `no engine slot for panel icon ${site.id}`);
    assert(
      slot.group === site.group && slot.surface === site.surface && slot.stateKey === site.stateKey,
      `panel slot ${site.id} maps ${slot.group}/${slot.surface}/${slot.stateKey}, definition says ${site.group}/${site.surface}/${site.stateKey}`,
    );
    assert(slot.marker === site.marker, `panel slot ${site.id} marker ${slot.marker} != ${site.marker}`);
  }

  // The bar nodes a panel trigger names are the descriptor's own bar ids.
  const barIds = new Set(
    ["start", "center", "end"].flatMap((section) =>
      descriptor.sections[section].map((item) => item.id),
    ),
  );
  for (const trigger of ["settings", "network", "bluetooth", "battery", "audio-output"]) {
    assert(barIds.has(trigger), `bar id ${trigger} is missing`);
  }
  const bridged = triggerNodeBySlot(BAR_LAYOUT_PANELS);
  assert(bridged.get("bar-network") === "network", "the network trigger bridge is wrong");
  assert(bridged.get("bar-settings") === "settings", "the settings trigger bridge is wrong");
  assert(bridged.get("bar-audio") === "audio-output", "the audio trigger bridge is wrong");

  return "10 inventory panels render once by id, slots in declared order, 24 panel icon slots mapped - bar trigger ids bridged";
});

// ---- fixture 13: panels-trigger (open / toggle / sub-panel / close) --------
await fixture("panels-trigger", () => {
  const descriptor = DESKTOP_DESCRIPTOR_PANELS;
  const index = indexPanels(descriptor);
  assert(index.panels.length === 10, "the trigger index lost a panel");

  // Nine triggers name a rendered control; the tray's media strip is app
  // content the kit does not model, so it is honestly reported.
  assert(
    index.unresolved.length === 1 &&
      index.unresolved[0].panelId === "panel-tray" &&
      index.unresolved[0].triggerNodeId === "media-strip",
    `unexpected unresolved triggers: ${JSON.stringify(index.unresolved)}`,
  );
  assert(index.byTrigger.get("settings") === "panel-settings", "settings trigger does not open settings");
  assert(index.byTrigger.get("network") === "panel-wifi-popup", "network trigger does not open Wi-Fi");
  assert(index.byTrigger.get("audio-output") === "panel-audio", "audio trigger does not open the sound panel");

  // Bar trigger -> panel -> slots, then the same trigger closes it.
  let stack = openPanel(index, closeAll(), index.byTrigger.get("settings"));
  assert(JSON.stringify(stack) === JSON.stringify(["panel-settings"]), `settings stack ${stack}`);
  assert(JSON.stringify(visiblePanels(index, stack)) === JSON.stringify(["panel-settings"]));
  assert([...openTriggerIds(index, stack)].join() === "settings", "the opener does not report open");
  stack = openPanel(index, stack, "panel-settings");
  assert(stack.length === 0, "a second click on the same trigger did not close the panel");

  // Settings tile -> sub-page; the page replaces its owner; back returns.
  stack = openPanel(index, stack, "panel-settings");
  stack = openPanel(index, stack, index.byTrigger.get("panel-wifi"));
  assert(
    JSON.stringify(stack) === JSON.stringify(["panel-settings", "panel-settings-wifi"]),
    `sub-page stack ${stack}`,
  );
  assert(
    JSON.stringify(visiblePanels(index, stack)) === JSON.stringify(["panel-settings-wifi"]),
    "a page did not replace its owner",
  );
  stack = back(index, stack);
  assert(JSON.stringify(stack) === JSON.stringify(["panel-settings"]), "back did not return to the owner");

  // Wi-Fi popup -> gear -> speed-test popover; a popover stacks over its owner.
  stack = openPanel(index, closeAll(), index.byTrigger.get("network"));
  stack = openPanel(index, stack, index.byTrigger.get("panel-wifi-popup-gear"));
  assert(
    JSON.stringify(stack) === JSON.stringify(["panel-wifi-popup", "panel-wifi-speedtest"]),
    `popover stack ${stack}`,
  );
  assert(
    JSON.stringify(visiblePanels(index, stack)) ===
      JSON.stringify(["panel-wifi-popup", "panel-wifi-speedtest"]),
    "a popover did not stack over its owner",
  );
  stack = back(index, stack);
  assert(JSON.stringify(stack) === JSON.stringify(["panel-wifi-popup"]), "popover back did not close the child");

  // A different root trigger replaces the open root; click-away closes all.
  stack = openPanel(index, stack, index.byTrigger.get("battery"));
  assert(JSON.stringify(stack) === JSON.stringify(["panel-battery-popup"]), "a root did not replace the previous root");
  stack = closeAll();
  assert(stack.length === 0 && visiblePanels(index, stack).length === 0, "click-away did not close the stack");

  // A panel the descriptor's own condition hides cannot open.
  const noBattery = { ...descriptor, state: { ...descriptor.state, batteryPresent: false } };
  assert(!canOpenPanel(indexPanels(noBattery), noBattery, "panel-battery-popup"), "a hidden battery popup opened");
  assert(canOpenPanel(index, descriptor, "panel-audio-settings"), "the sound-settings popover refused to open");

  return "settings/network/audio triggers open+close - tile -> page, gear -> popover, back, click-away and state refusal pinned";
});

// ---- fixture 14: panels-slot (the slot manager opens from a panel icon) ---
await fixture("panels-slot", () => {
  const workbench = new Workbench({ corpus: CORPUS, layout: SLOTS_PANELS });
  const samples = [
    "panel-wifi-power",
    "panel-display-slider",
    "panel-wifi-popup-known-row",
    "panel-audio-gear",
  ];
  for (const id of samples) {
    const slot = workbench.slot(id);
    assert(slot !== undefined, `no engine slot for panel icon ${id}`);
    assert(slot.where === "panel row", `panel icon ${id} is not a panel call site`);
    const bytes = workbench.slotBytes(id);
    assert(bytes.includes("<svg") && isResolved(bytes), `panel icon ${id} did not paint resolved bytes`);
    const model = workbench.open(id);
    assert(model.title.startsWith(slot.group), `slot manager title ${model.title} is not ${slot.group}`);
    assert(model.mode === "tiles" && model.tiles.length > 0, `panel icon ${id} opened no manager tiles`);
  }
  return "panel icons panel-wifi-power/display-slider/known-row/audio-gear each paint and open their own category manager";
});

// ---- fixture 15: panels-inert (0 handlers; kit only) ----------------------
await fixture("panels-inert", () => {
  const descriptor = DESKTOP_DESCRIPTOR_PANELS;
  const inertViews = renderDesktopPanels(descriptor, { icons: kitIcons, inert: true });
  let handlers = 0;
  for (const view of inertViews) handlers += handlerCount(view.node);
  assert(handlers === 0, `inert panels carry ${handlers} handlers`);

  // Omitting handlers is the same contract: the kit never invents one.
  const bareViews = renderDesktopPanels(descriptor, { icons: kitIcons });
  let bareHandlers = 0;
  for (const view of bareViews) bareHandlers += handlerCount(view.node);
  assert(bareHandlers === 0, `hander-less panels carry ${bareHandlers} handlers`);

  // Every class the panel tree carries is the kit's (no workbench markup).
  const classes = [];
  for (const view of inertViews) {
    walkNodes(view.node, (node) => {
      const raw = node.props.class;
      const value = typeof raw === "function" ? raw() : raw;
      for (const token of String(value ?? "").split(/\s+/)) if (token !== "") classes.push(token);
    });
  }
  assert(classes.length > 0, "the panel tree carries no chrome classes");
  assert(!classes.some((token) => token.startsWith("wb-")), "the panel tree carries workbench markup");

  return `${inertViews.length} panels render with 0 handlers (inert and bare), kit classes only`;
});

const passed = results.filter((entry) => entry.ok).length;
const all = passed === results.length;
console.log(`\n${passed} / ${results.length}${all ? " PASS" : " - FAIL"}`);
if (!all) process.exit(1);
