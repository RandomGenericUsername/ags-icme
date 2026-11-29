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
//     all nine slots paint save-truth bytes, and that each surface's ink is in
//     those bytes. The pixel audit lives in the GTK view's own rendering.
//   - DOM-to-DOM byte identity becomes engine-to-engine identity through the
//     canonical serializer (`canonicalize`), which is the same document the
//     canvas, tiles and import preview render.
//
// Usage: node tests/workbench-fixtures.mjs

import { Workbench, isResolved } from "../lib/workbench/engine.ts";
import { FALLBACK_PALETTE } from "../lib/workbench/art.ts";
import { CHROME, SCENE, zoomScale } from "../lib/workbench/layout.ts";
import { canonicalize } from "../lib/workbench/serialize.ts";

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

// ---- fixture 1: syntax (module load + ASCII-only chrome text) --------------
await fixture("syntax", () => {
  const workbench = new Workbench();
  workbench.open("bar-volume");
  const model = workbench.popover();
  const strings = [model.title, model.ink.sentence, model.note ?? ""];
  for (const tile of model.tiles ?? []) strings.push(tile.inspect.template, tile.inspect.artifact);
  workbench.open("bar-bluetooth");
  const style = workbench.popover();
  strings.push(style.styleAxis?.note ?? "", style.styleAxis?.surfaceNote ?? "");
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

// ---- fixture 2: paint (9 slots, true sizes, live ink, resolved) ------------
await fixture("paint", () => {
  const workbench = new Workbench({ palette: FALLBACK_PALETTE });
  assert(workbench.slots.length === 9, `expected 9 slots, found ${workbench.slots.length}`);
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
  assert(zoomScale("fit", 960, 540) === 0.5, "fit zoom is not computed from the viewport");
  assert(zoomScale("1", 960, 540) === 1 && zoomScale("2", 960, 540) === 2, "1:1 / 2x are fixed scales");
  const bar = workbench.slotBytes("bar-volume");
  // the badge style carries its own declared tint (COLOR_BADGE_BG), so the
  // surface-ink assertion uses the row that draws foreground ink: the network
  // arcs. Every panel icon that paints {{COLOR_FOREGROUND}} gets on_surface.
  const panel = workbench.slotBytes("panel-network");
  assert(bar.includes(FALLBACK_PALETTE.on_backdrop), "bar glyph ink is not the live on_backdrop");
  assert(panel.includes(FALLBACK_PALETTE.on_surface), "panel glyph ink is not the live on_surface");
  return "9 slots painted - bar 48 - icons 28/20 - panel 340x44 - live ink drawn as a result";
});

// ---- fixture 3: scope (group-scoped picker only) --------------------------
await fixture("scope", () => {
  const workbench = new Workbench();
  workbench.open("bar-bluetooth");
  const model = workbench.popover();
  assert(model.width === 300, `popover is ${model.width}px, want ${CHROME.popoverWidth}`);
  assert(model.title.includes("bluetooth"), `popover title wrong: ${model.title}`);
  const names = (model.tiles ?? []).map((tile) => tile.variant);
  assert(names.length === 2, `bluetooth tiles: ${names.join(",")}`);
  for (const foreign of ["muted", "max", "full", "87", "default", "mic-on", "on-badge"]) {
    assert(!names.includes(foreign), `group-scoped pick violated: ${foreign} offered in bluetooth`);
  }
  const ringed = (model.tiles ?? []).filter((tile) => tile.ringed).map((tile) => tile.variant);
  assert(ringed.length === 1 && ringed[0] === "on", `live state ring wrong: ${ringed.join(",")}`);
  return `clicking the bluetooth slot offers exactly bluetooth: ${names.join(", ")}`;
});

// ---- fixture 4: swap (tile click inert; style-axis click swaps bytes) ------
await fixture("swap", () => {
  const workbench = new Workbench();
  const volumeBefore = workbench.slotBytes("bar-volume");
  workbench.open("bar-volume");
  const tiles = workbench.popover().tiles ?? [];
  for (const tile of tiles) assert(tile.inert === true, "a variant tile must be inspection-only");
  assert(workbench.tapTile("max").staged === false, "a tile click staged something");
  assert(workbench.stagedCount() === 0, "a tile click staged something - remapping must be impossible");
  assert(workbench.slotBytes("bar-volume") === volumeBefore, "a tile click changed the canvas");
  assert(workbench.variantFor("volume", "volume-medium") === "medium", "the state map moved");

  const before = workbench.slotBytes("bar-network");
  workbench.open("bar-network");
  const axis = workbench.popover().styleAxis?.items ?? [];
  assert(axis.length === 3, `network style axis missing: ${axis.map((i) => i.style).join(",")}`);
  assert(workbench.applyStyle("network", "bold"), "style switch refused");
  const after = workbench.slotBytes("bar-network");
  assert(before !== after, "style switch did not change the slot");
  assert(before.includes('stroke-width="2"'), "default style signature missing");
  assert(after.includes('stroke-width="3.4"'), "bold style did not reach the bytes");
  const want = workbench.render("network", "full", "wallpaper");
  assert(after === want, "byte identity broken: canvas bytes != rendered template bytes");
  assert(canonicalize(after) === canonicalize(want), "DOM-to-DOM identity broken");
  const ops = workbench.ops();
  assert(ops.length === 1, `style switch did not stage exactly one op (=${ops.length})`);
  assert(ops[0].kind === "style" && ops[0].style === "bold", `wrong op recorded: ${JSON.stringify(ops[0])}`);
  return "tile clicks inert (remap decree pinned) - network default->bold via the style axis: bytes swapped, identical, staging +1";
});

// ---- fixture 5: surface (same group, per-surface art) ---------------------
await fixture("surface", () => {
  const workbench = new Workbench();
  workbench.open("panel-bluetooth");
  const panelArt = (workbench.popover().tiles ?? []).find((tile) => tile.variant === "on")?.art ?? "";
  assert(panelArt.includes("<circle") && panelArt.includes(FALLBACK_PALETTE.primary_container), "panel bluetooth tile is not the badge");
  workbench.open("bar-bluetooth");
  const barArt = (workbench.popover().tiles ?? []).find((tile) => tile.variant === "on")?.art ?? "";
  assert(!barArt.includes("<circle"), "bar bluetooth tile should be the rune (no badge circle)");
  assert(barArt.includes(FALLBACK_PALETTE.on_backdrop), "bar bluetooth tile is not on_backdrop ink");
  return "same group, two surfaces: panel tile = badge, bar tile = rune - both kept";
});

// ---- fixture 6: import (scope, ladder, placeholders, style, new group) ----
await fixture("import", () => {
  const workbench = new Workbench();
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
  assert((popover.tiles ?? []).length === 3, `bluetooth grid should have 3 tiles, has ${(popover.tiles ?? []).length}`);
  assert(tile.art.includes(FALLBACK_PALETTE.on_backdrop), "imported tile not rendered in the slot's computed ink");
  workbench.open("bar-volume");
  assert(!(workbench.popover().tiles ?? []).some((entry) => entry.variant === "star"), "imported bluetooth tile leaked into the volume picker");

  // ladder through the REAL path: geometry-identical files -> one template + OPACITY_*
  const arc =
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">' +
    '<path d="M4 12h6" stroke="#e3e1e9" stroke-width="2" fill-opacity="OPACITY_PLACEHOLDER"/></svg>';
  workbench.open("bar-volume");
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

  // placeholders: icme's core job, first-class on every variant tile
  workbench.open("bar-volume");
  popover = workbench.popover();
  assert((popover.tiles ?? []).some((entry) => entry.variant === "max"), "volume max tile missing");
  workbench.openTokens("max");
  popover = workbench.popover();
  assert((popover.tokens?.fields ?? []).length === 4, `volume max should list 4 tokens, has ${(popover.tokens?.fields ?? []).length}`);
  const colorField = (popover.tokens?.fields ?? []).find((field) => field.token === "COLOR_FOREGROUND");
  assert(colorField?.family === "color" && colorField.options?.includes("error"), "COLOR tokens must offer a role-pin dropdown");
  const opacityField = (popover.tokens?.fields ?? []).find((field) => field.token === "OPACITY_ARC_3");
  assert(opacityField?.family === "opacity", "OPACITY tokens must offer a numeric input");
  assert(
    workbench.stageTokens("volume", "max", { COLOR_FOREGROUND: "error", OPACITY_ARC_3: "0.35" }),
    "placeholder pins did not stage",
  );
  assert(workbench.ops().some((op) => op.kind === "tokens" && op.variant === "max"), "placeholder pins did not stage");
  workbench.open("bar-volume");
  popover = workbench.popover();
  const maxTile = (popover.tiles ?? []).find((entry) => entry.variant === "max");
  assert(maxTile?.art.includes(FALLBACK_PALETTE.error), "the COLOR_FOREGROUND pin (error) did not reach the tile bytes");
  assert(maxTile?.art.includes('opacity="0.35"'), "the OPACITY pin did not reach the tile bytes");
  assert(maxTile?.staged, "a pinned variant must be marked staged");

  // style axis: NAME-ONLY creation, then load one SVG per state
  workbench.open("bar-volume");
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
  assert(workbench.createStyle("volume", "sharp"), "style creation refused");
  assert(workbench.ops().length === beforeStyle + 1, "style creation did not stage exactly one op");
  const drop = workbench.beginStyleDrop("volume", "wallpaper", "sharp");
  assert(drop.drop?.target === "volume/sharp", `load step must name the group/style target, got ${drop.drop?.target}`);
  assert(drop.drop?.load === true, "load step must be the art-load path");
  workbench.open("bar-volume");
  const sharp = (workbench.popover().styleAxis?.items ?? []).find((item) => item.style === "sharp");
  assert(sharp, "staged style missing from the style axis");
  assert(sharp.staged, "staged style not marked on the axis");

  const triangle =
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">' +
    '<path d="M12 3l9 18H3z" fill="#e3e1e9"/></svg>';
  assert(
    workbench.loadStyleArt("volume", "sharp", "medium", triangle, { COLOR_FOREGROUND: "COLOR_FOREGROUND" }, "wallpaper"),
    "style art load failed",
  );
  workbench.open("bar-volume");
  assert(
    (workbench.popover().styleAxis?.items ?? []).some((item) => item.style === "sharp"),
    "axis lost the staged style after the art load",
  );
  assert(workbench.applyStyle("volume", "sharp"), "clicking the staged style did not apply it");
  const volumeBytes = workbench.slotBytes("bar-volume");
  assert(volumeBytes.includes("M12 3l9 18"), "loaded style art did not reach the canvas bytes");
  const lowTile = (workbench.popover().tiles ?? []).find((entry) => entry.variant === "low");
  assert(lowTile?.art.includes("stroke-dasharray"), "an unloaded state under a user style must show the empty placeholder");

  // new category: first-class
  const before = workbench.ops().length;
  assert(workbench.createGroup("email", "wallpaper", ["wallpaper", "dark-glass"]), "createGroup failed");
  assert(workbench.ops().length === before + 1, "new category did not stage");
  const row = workbench.ops().find((op) => op.kind === "newGroup");
  assert(row?.yaml.includes("email:") && row?.yaml.includes("serves"), "new-group yaml row missing");
  workbench.close();
  return "import staged into bluetooth only - ladder = one template + OPACITY_* - pins staged on volume max - style created name-only then art loaded - new category staged";
});

// ---- fixture 7: save (diff, pipeline, staging cleared) -------------------
await fixture("save", async () => {
  const workbench = new Workbench();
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
  assert(workbench.ops().length === 0, "staging not cleared by save");
  assert(result.pipeline.join(",") === "writing,saved,regenerating,refreshed", `pipeline sequence wrong: ${result.pipeline.join(",")}`);
  assert(workbench.footer().text.includes("nothing staged"), "footer did not reset after save");
  assert(workbench.group("bluetooth")?.states["imported-star"] === "star", "imported variant did not join the model on save");
  assert(workbench.drawer().sentences.length === 0, "drawer still lists staged changes after save");
  return "diff shown - pipeline writing->saved->regenerating->refreshed - staging cleared - star became a real variant";
});

// ---- fixture 8: byteidentity (deterministic family-typed substitution) ---
await fixture("byteidentity", () => {
  const workbench = new Workbench();
  const env = workbench.envFull("network", "medium", "wallpaper");
  const bytes = workbench.render("network", "medium", "wallpaper", "bold");
  assert(!/\{\{/.test(bytes), "unsubstituted token left in rendered bytes");
  assert(bytes.includes('stroke-width="3.4"'), "bold style param did not reach the bytes");
  assert(
    bytes.includes("a 3 3 0 0 1") && bytes.includes("a 6 6 0 0 1") && bytes.includes("a 9 9 0 0 1"),
    "same-strips decree violated: network medium must draw all three arcs",
  );
  assert(bytes.split('opacity="0.5"').length - 1 === 2, "today's ladder violated: medium must dim exactly the outer two arcs");
  assert(bytes === workbench.render("network", "medium", "wallpaper", "bold"), "substitution is not deterministic");
  assert(canonicalize(bytes) === bytes, "serialization is not a fixpoint");
  assert(env.COLOR_FOREGROUND === "on_backdrop", `surface ink role wrong: ${env.COLOR_FOREGROUND}`);
  assert(env.OPACITY_ARC_3 === "0.5", "variant params did not reach the mapping table");
  return "substitute() family-typed + deterministic; network = same-strip outside-in dimming ladder (fixture-pinned)";
});

const passed = results.filter((entry) => entry.ok).length;
const all = passed === results.length;
console.log(`\n${passed} / ${results.length}${all ? " PASS" : " - FAIL"}`);
if (!all) process.exit(1);
