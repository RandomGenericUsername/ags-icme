// The workbench engine's unit suite: layout derivation, the manifest row
// reader, corpus resolution, parsing, the placeholder merge order,
// staging/discard, the typed write plan and the save guard.
// Run with plain node: `node tests/workbench.mjs` from the repo root.

import fs from "node:fs";

import {
  Workbench,
  buildCorpus,
  colorTokenForRole,
  isResolved,
  opacityTokenForAttr,
  rowMappings,
  tokenList,
} from "../lib/workbench/engine.ts";
import { FALLBACK_PALETTE } from "../lib/workbench/art.ts";
import { CHROME, deriveSlots } from "../lib/workbench/layout.ts";
import { panelInventory, panelSlotSites } from "../lib/workbench/descriptor.ts";
import { categoryForSurface, rowForState, styleForCategory, styleForSurface, stylesOf, substituteFor, variantsOf, artFromShow } from "../lib/workbench/corpus.ts";
import { ManifestReadError, readManifestRows } from "../lib/workbench/manifest-read.ts";
import { analyzeFiles, EMPTY_PROPOSAL } from "../lib/workbench/import.ts";
import { manifestSetCategoryStyleArgv, manifestSetDefaultStyleArgv, manifestSubstitutionSetArgv, manifestSubstitutionUnsetArgv } from "../lib/workbench/manifest-verbs.ts";
import { normalizeSvgText, parseArt, canonicalize } from "../lib/workbench/serialize.ts";
import {
  colorChangeStatus,
  opacityChangeStatus,
  revertedStatus,
  SPOT_STATE_OWNED_WARNING,
  SPOT_STATE_UNKNOWN_WARNING,
  STYLE_RULE_NO_FALLBACK,
  styleColorChangeStatus,
  styleOpacityChangeStatus,
  styleRuleRemovedStatus,
  surfaceStyleActionLabel,
  surfaceStyleSummary,
} from "../lib/workbench/copy.ts";
import { spotInspectorModel } from "../lib/workbench/spot.ts";
import {
  spotStateVocabulary,
  stateVocabularyGuard,
} from "../lib/workbench/manifests.ts";
import {
  manifestAddGroupArgv,
  manifestAddStyleArgv,
  manifestAddVariantArgv,
  manifestDeleteVariantArgv,
  manifestSetSurfaceStyleArgv,
  mappingSetArgv,
  mappingUnsetArgv,
} from "../lib/workbench/manifest-verbs.ts";
import {
  BAR_LAYOUT,
  BAR_LAYOUT_PANELS,
  CORPUS,
  LIBRARY_CORPUS,
  LIBRARY_FIXTURES,
  LIBRARY_ROWS,
  ROWS,
  SLOTS,
  SLOTS_PANELS,
  SNAPSHOT_MANIFEST,
  V12_MANIFEST,
  V12_ROWS,
  CURRENT_MANIFEST,
  fixtureShow,
} from "./corpus-fixture.mjs";
import {
  consumerProjectionYamlPath,
  manifestPersistenceWrites,
} from "../lib/workbench/persist.ts";
import {
  iconIdFromName,
  prepareSvgImport,
  representativeVariantForState,
  styleNameError,
  validateNewIcon,
} from "../lib/workbench/create.ts";
import { loadV12Corpus } from "./corpus-fixture.mjs";
import { parseOpacityDraft } from "../lib/workbench/opacity.ts";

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
const bench = (options = {}) => new Workbench({ corpus: CORPUS, layout: SLOTS, ...options });

// ---- the manifest reader (the real 132-row corpus) -----------------------
const groupNames = Object.keys(ROWS);
check("snapshot is the whole group map", groupNames.length, 23);
check(
  "snapshot is 132 variant rows",
  groupNames.reduce((total, name) => total + ROWS[name].variants.length, 0),
  132,
);
check("network styles axis", ROWS.network.styles, ["default", "bold", "rounded"]);
check("network state table is the fixed 9", Object.keys(ROWS.network.states).length, 9);
check("battery serves both surfaces", ROWS.battery.serves, ["wallpaper", "dark-glass"]);
check("bluetooth serves both surfaces", ROWS.bluetooth.serves, ["wallpaper", "dark-glass"]);
check("bluetooth surface_styles", ROWS.bluetooth.surfaceStyles, { wallpaper: "rune", "dark-glass": "badge" });
check("volume rows in manifest order", ROWS.volume.variants.map((row) => row.name), [
  "muted",
  "lowest",
  "low",
  "medium",
  "max",
]);
check("a row's state defaults to its name", ROWS.volume.variants[0].state, "muted");
{
  const row = ROWS.network.variants[1];
  check("a row's declared style is read", [row.name, row.state, row.style], ["wifi-full-bold", "wifi-full", "bold"]);
  check("a row's template and output are read", [row.template, row.output], [
    "status-bar/network/wifi-full/bold/icon.svg",
    "wifi-full-bold.svg",
  ]);
}
check("a variant surface override is read", ROWS["power-menu"].variants[2].surface, "solid");
check("group pins are read", ROWS.network.mappings.COLOR_CROSS, "error");
check("row params are read", ROWS.network.variants[3].mappings, { OPACITY_ARC_1: "0.5" });
{
  // The live gate (REQ-150 2.2): the pinned corpus snapshot, never skipped.
  // `tests/live-corpus.mjs` owns the deep assertions and the drift check
  // against corpus-source.json; here the reader must agree on the shape.
  const livePath = process.env.ICME_CORPUS_MANIFEST || CURRENT_MANIFEST;
  const liveRows = readManifestRows(fs.readFileSync(livePath, "utf8"));
  check("the live corpus is the 27-group schema_major 2 map", Object.keys(liveRows).length, 27);
  check("the live corpus has no retired network group", Boolean(liveRows.network), false);
  check("the live corpus keeps the wifi family", Boolean(liveRows.wifi), true);
}

// ---- the v1.2.0 corpus (styles + surface_styles + per-row state/style + serves)
check("v1.2.0 is the whole group map", Object.keys(V12_ROWS).length, 23);
check("v1.2.0 keeps the reported group", Boolean(V12_ROWS.network), true);
check("v1.2.0 network styles axis", V12_ROWS.network.styles, ["default", "bold", "rounded"]);
check("v1.2.0 network state table is the fixed 9", Object.keys(V12_ROWS.network.states).length, 9);
check(
  "v1.2.0 rows carry state + style",
  [V12_ROWS.network.variants[1].state, V12_ROWS.network.variants[1].style],
  ["wifi-full", "bold"],
);
check("v1.2.0 bluetooth surface_styles", V12_ROWS.bluetooth.surfaceStyles, {
  wallpaper: "rune",
  "dark-glass": "badge",
});
check("v1.2.0 serves is read", V12_ROWS.battery.serves, ["wallpaper", "dark-glass"]);
{
  const structural = buildCorpus(V12_ROWS, {});
  check("structure survives a missing art table", Boolean(structural.network), true);
  check("every v1.2.0 group survives a missing art table", Object.keys(structural).length, 23);
  const workbench = new Workbench({ corpus: structural, layout: SLOTS });
  check("a structure-only corpus is not 'missing'", workbench.missing("network"), false);
  check("a structure-only corpus has no art yet", workbench.slotBytes("bar-network"), "");
}
{
  const { corpus } = loadV12Corpus();
  const workbench = new Workbench({ corpus, palette: FALLBACK_PALETTE, layout: SLOTS });
  check("the v1.2.0 corpus resolves the network slot", isResolved(workbench.slotBytes("bar-network")), true);
  check("the v1.2.0 network picker lists its 23 rows", workbench.variantsOf("network").length, 23);
}
{
  let threw = null;
  try {
    readManifestRows("group-one:\n  surface: wallpaper\n  variants:\n    - name: only\n");
  } catch (error) {
    threw = error;
  }
  check("a row without a template is loud", threw instanceof ManifestReadError, true);
  let duplicate = null;
  try {
    readManifestRows(
      "g:\n  surface: wallpaper\n  variants:\n    - name: a\n      template: a.svg\n      output: a.svg\n" +
        "    - name: a\n      template: a.svg\n      output: a.svg\n",
    );
  } catch (error) {
    duplicate = error;
  }
  check("a duplicate row is loud", duplicate instanceof ManifestReadError, true);
}

// ---- layout (the bar's emitted descriptor, REQ-014) ----------------------
const slots = SLOTS;
check("descriptor slots", slots.length, 13);
check("slot ids unique", new Set(slots.map((slot) => slot.id)).size, 13);
check("bar icon size", slots.filter((slot) => slot.where === "bar slot").every((slot) => slot.size === CHROME.barIcon), true);
check("panel icon size", slots.filter((slot) => slot.where === "panel row").every((slot) => slot.size === CHROME.panelIcon), true);
check(
  "every descriptor call site resolves in the real corpus",
  slots.every((slot) => rowForState(CORPUS[slot.group], slot.stateKey) !== undefined),
  true,
);
check(
  "the panel opener is a call site, not a special slot id",
  [BAR_LAYOUT.bar.find((entry) => entry.slot === "bar-settings")?.kind, slots.find((slot) => slot.id === "bar-settings")?.group],
  ["panel-opener", "settings"],
);

// ---- panel inventory (the bar's v0.6.43 descriptor, REQ-015) -------------
{
  const panels = panelInventory(BAR_LAYOUT_PANELS);
  const panelSites = panelSlotSites(panels);
  check("the emitted inventory has ten panels", panels.length, 10);
  check("panel icon call sites are distinct", new Set(panelSites.map((site) => site.id)).size, panelSites.length);
  check("panel icon call sites", panelSites.length, 24);
  // Two transport rows name the bar's `media` group; the v1.2.0 corpus calls
  // that group `media-controls`, so they are HONESTLY reported as missing art
  // rather than remapped by the workbench (the manager shows the missing group).
  check(
    "panel icon groups missing from the corpus snapshot are reported",
    [...new Set(panelSites.filter((site) => CORPUS[site.group] === undefined).map((site) => site.group))],
    ["media"],
  );
  check(
    "every other panel icon resolves in the real corpus",
    panelSites
      .filter((site) => CORPUS[site.group] !== undefined)
      .every((site) => rowForState(CORPUS[site.group], site.stateKey) !== undefined),
    true,
  );
  check("the inventory adds its icons to the layout", SLOTS_PANELS.length, 38);
  check(
    "the inventory keeps the bar's emitted slot ids",
    SLOTS_PANELS.filter((slot) => slot.where === "bar slot").map((slot) => slot.id),
    ["bar-audio", "bar-mic", "bar-battery", "bar-bluetooth", "bar-network", "bar-btop", "bar-thunderbird", "bar-settings", "bar-power"],
  );
  check(
    "a trigger-named bar control is marked by the trigger id",
    SLOTS_PANELS.find((slot) => slot.id === "bar-network")?.marker,
    "bar-network",
  );
  check(
    "the legacy panel rows take the bar's connectivity ids once the inventory exists",
    SLOTS_PANELS.some((slot) => slot.id === "panel-wifi"),
    false,
  );
  check(
    "the legacy panel rows are call sites",
    SLOTS_PANELS.filter((slot) => slot.id.startsWith("connectivity-")).length,
    5,
  );

  const panelBench = new Workbench({ corpus: CORPUS, layout: SLOTS_PANELS });
  check("a panel icon opens its category manager", panelBench.open("panel-wifi-power").title, "settings-panel - panel row");
}

// a derived slot: the engine still accepts one extra call site, no registry
const extended = deriveSlots([...SLOTS, { id: "bar-extra", group: "volume", surface: "wallpaper", stateKey: "volume-low", where: "bar slot" }]);
check("derives from the descriptor", extended.length, 14);
check("derived slot is keyed by group/surface/state", [extended[13].group, extended[13].surface, extended[13].stateKey], ["volume", "wallpaper", "volume-low"]);

// ---- model helpers -------------------------------------------------------
check("rows in manifest order", variantsOf(CORPUS.volume), ["muted", "lowest", "low", "medium", "max"]);
check("every network state x style row is listed once", variantsOf(CORPUS.network).length, 23);
check("an unstyled group offers the implicit style", stylesOf(CORPUS.volume), ["default"]);
check("token list dedupes", tokenList('<a fill="{{COLOR_X}}"/><b stroke="{{COLOR_X}}"/><c opacity="{{OPACITY_Y}}"/>'), ["COLOR_X", "OPACITY_Y"]);
check(
  "manifest mapping values are family- and role-typed",
  rowMappings({ COLOR_FOREGROUND: "error", COLOR_ACCENT: "COLOR_ACCENT", OPACITY_ARC_1: "0.35", OPACITY_X: "2" }),
  { COLOR_FOREGROUND: "error", OPACITY_ARC_1: "0.35" },
);

// ---- serialization -------------------------------------------------------
const messy = '<svg width="48" height="48" class="x" style="y" xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><path d="M1 1h2" fill="#fff"/></svg>';
const normalized = normalizeSvgText(messy);
check("script dropped", normalized.includes("<script"), false);
check("presentation attrs dropped", /width|height|class|style/.test(normalized), false);
check("viewBox kept", normalized.includes('viewBox="0 0 24 24"'), true);
check("junk is not svg", normalizeSvgText("hello"), null);
check("canonicalize is a fixpoint", canonicalize(canonicalize(messy)), canonicalize(messy));

const parsed = parseArt('<svg viewBox="0 0 24 24"><path d="M1 1h2" fill="#aabbcc"/><rect x="1" fill="none" stroke="#112233"/></svg>');
check("shape count", parsed.shapes, 2);
check("literal colors", parsed.colors.sort(), ["#112233", "#aabbcc"]);
const parsedTokens = parseArt('<svg viewBox="0 0 24 24"><path d="M1 1h2" fill="{{COLOR_FOREGROUND}}"/></svg>');
check("existing tokens", parsedTokens.tokens, ["COLOR_FOREGROUND"]);

const sigA = parseArt('<svg viewBox="0 0 24 24"><path d="M1 1h2" fill="#fff"/></svg>').signature;
const sigB = parseArt('<svg viewBox="0 0 24 24"><path d="M1 1h2" fill="#000" fill-opacity="0.5"/></svg>').signature;
check("signature ignores paint/opacity", sigA, sigB);

// ---- import proposal -----------------------------------------------------
const plain = analyzeFiles(['<svg viewBox="0 0 24 24"><path d="M1 1h2" fill="#e3e1e9"/></svg>']);
check("literal ink proposed as COLOR_FOREGROUND", plain.tokens.COLOR_FOREGROUND, "COLOR_FOREGROUND");
check("no ladder for one file", plain.ladder, null);
const ladder = analyzeFiles([
  '<svg viewBox="0 0 24 24"><path d="M4 12h6" stroke="#fff"/></svg>',
  '<svg viewBox="0 0 24 24"><path d="M4 12h6" stroke="#fff" fill-opacity="0.5"/></svg>',
]);
check("ladder count", ladder.ladder?.count, 2);
check("ladder proposes OPACITY params", Object.keys(ladder.ladder?.steps ?? {}), ["OPACITY_STEP_1", "OPACITY_STEP_2"]);
const notLadder = analyzeFiles([
  '<svg viewBox="0 0 24 24"><path d="M4 12h6"/></svg>',
  '<svg viewBox="0 0 24 24"><circle cx="4" cy="4" r="2"/></svg>',
]);
check("different geometry is not a ladder", notLadder.ladder, null);
check("unparseable input is empty", analyzeFiles(["nope"]).files.length, 0);
check("EMPTY_PROPOSAL is inert", EMPTY_PROPOSAL.files.length, 0);

// ---- real corpus resolution ----------------------------------------------
{
  const workbench = bench();
  check("state table resolves to the default-style row", workbench.variantFor("network", "wifi-medium"), "wifi-medium-default");
  check("surface_styles resolve the panel style", workbench.variantFor("bluetooth", "bluetooth-on", "dark-glass"), "bluetooth-on-badge");
  check("a style switch resolves the same state to its own row", (workbench.applyStyle("network", "bold", "wallpaper"), workbench.variantFor("network", "wifi-medium", "wallpaper")), "wifi-medium-bold");
  check("the art axis is the corpus", workbench.artFor("volume", "max", "wallpaper").includes("M516.765 713.801"), true);
  check("group pins reach the env", workbench.envFor("network", "wallpaper").COLOR_CROSS, "error");
  check("the group's default-surface ink is surface-derived", workbench.envFor("network", "dark-glass").COLOR_FOREGROUND, "on_surface");
}

// ---- the variant grid is filtered by the selected style (BUG-003) ---------
{
  const workbench = bench();
  const defaultModel = workbench.open("bar-network");
  const defaultNames = (defaultModel.tiles ?? []).map((tile) => tile.variant);
  check(
    "network default grid has only default-style rows",
    defaultNames.some((name) => name.endsWith("-bold") || name.endsWith("-rounded")),
    false,
  );
  check("network default grid is one tile per fixed state", defaultNames.length, Object.keys(CORPUS.network.states).length);
  const signalLevels = /^wifi-(?:full|high|medium|low|not-connected)-default$/;
  check("network default grid offers the five signal-level default rows", defaultNames.filter((name) => signalLevels.test(name)), [
    "wifi-full-default",
    "wifi-high-default",
    "wifi-medium-default",
    "wifi-low-default",
    "wifi-not-connected-default",
  ]);
  check("every default tile is the state's default row", defaultNames.every((name) => name.endsWith("-default")), true);
  const ringed = (defaultModel.tiles ?? []).filter((tile) => tile.ringed).map((tile) => tile.variant);
  const liveNetworkState = SLOTS.find((slot) => slot.id === "bar-network").stateKey;
  check("the descriptor's live wifi state is ringed", ringed, [`${liveNetworkState}-default`]);

  workbench.applyStyle("network", "bold", "wallpaper");
  const boldNames = (workbench.manager().tiles ?? []).map((tile) => tile.variant);
  const boldLevels = /^wifi-(?:full|high|medium|low|not-connected)-bold$/;
  check(
    "the bold axis selects the bold set",
    boldNames.filter((name) => boldLevels.test(name)),
    [
      "wifi-full-bold",
      "wifi-high-bold",
      "wifi-medium-bold",
      "wifi-low-bold",
      "wifi-not-connected-bold",
    ],
  );
  check(
    "the bold set holds no default/rounded tiles",
    boldNames.some((name) => name.endsWith("-default") || name.endsWith("-rounded")),
    false,
  );

  // surface-bound group: same principle, per-surface art
  workbench.open("bar-bluetooth");
  check(
    "the bar bluetooth grid is the rune state rows",
    (workbench.manager().tiles ?? []).map((tile) => tile.variant),
    ["bluetooth-on", "bluetooth-off"],
  );
  // The real panel's bluetooth row is the settings-panel group, so the corpus's
  // own dark-glass badge call site is the engine-level surface case here.
  const surfaceBench = new Workbench({
    corpus: CORPUS,
    palette: FALLBACK_PALETTE,
    layout: [
      ...SLOTS,
      { id: "panel-bluetooth-badge", group: "bluetooth", surface: "dark-glass", stateKey: "bluetooth-on", where: "panel row" },
    ],
  });
  surfaceBench.open("panel-bluetooth-badge");
  check(
    "the panel bluetooth grid is the badge state rows",
    (surfaceBench.manager().tiles ?? []).map((tile) => tile.variant),
    ["bluetooth-on-badge", "bluetooth-off-badge"],
  );

  // a staged style offers its state rows with the honest placeholder
  const staged = bench();
  staged.open("bar-network");
  staged.createStyle("network", "sharp");
  staged.applyStyle("network", "sharp", "wallpaper");
  const stagedTiles = staged.manager().tiles ?? [];
  check("a staged style still lists the fixed state rows", stagedTiles.length, Object.keys(CORPUS.network.states).length);
  const lowTile = stagedTiles.find((tile) => tile.state === "wifi-low");
  check("an unloaded state under a staged style is the placeholder", lowTile?.art.includes("stroke-dasharray"), true);
  check("a hollow style state has no corpus row", lowTile?.hasRow, false);
}

// ---- merge order + pins --------------------------------------------------
{
  const workbench = bench();
  check("surface ink is the role (not a hex asked for as input)", workbench.envFull("volume", "max", "wallpaper").COLOR_FOREGROUND, "on_backdrop");
  check("panel surface ink role", workbench.envFull("volume", "max", "dark-glass").COLOR_FOREGROUND, "on_surface");
  check("row params reach the env", workbench.envFull("volume", "medium", "wallpaper").OPACITY_ARC_1, "0.5");
  workbench.stageTokens("volume", "max", { COLOR_FOREGROUND: "error", OPACITY_ARC_1: "0.35" });
  const env = workbench.envFull("volume", "max", "wallpaper");
  check("variant pin beats the surface ink", env.COLOR_FOREGROUND, "error");
  check("variant opacity pin beats the param", env.OPACITY_ARC_1, "0.35");
  const bytes = workbench.render("volume", "max", "wallpaper");
  check("pin reaches the bytes", bytes.includes("#ffb4ab"), true);
  workbench.discard();
  check("discard clears the pin", workbench.envFull("volume", "max", "wallpaper").COLOR_FOREGROUND, "on_backdrop");
}

// ---- missing group is loud ----------------------------------------------
{
  const workbench = new Workbench({ corpus: { ...CORPUS }, layout: SLOTS });
  delete workbench.groups.volume;
  const model = workbench.open("bar-volume");
  check("the managerModel names the missing group", model.missing, true);
  check("the managerModel explains it", model.note.includes('no group "volume"'), true);
  check("no tiles for a missing group", model.tiles, []);
  check("the canvas paints nothing", workbench.slotBytes("bar-volume"), "");
}

// ---- guarded delete ------------------------------------------------------
{
  const workbench = bench();
  check("mapped variant cannot be deleted", workbench.deleteVariant("volume", "max").ok, false);
  check("guard explains the fixed map", workbench.deleteVariant("volume", "max").reason.includes("state map is fixed"), true);
  check("an unmapped style row can be deleted", workbench.deleteVariant("network", "wifi-full-bold").ok, true);
  check("an unknown row is refused", workbench.deleteVariant("bluetooth", "nope").ok, false);
  workbench.importVariant("microphone", "star", '<svg viewBox="0 0 24 24"><path d="M1 1h2"/></svg>', {});
  check("unmapped imported variant can be deleted", workbench.deleteVariant("microphone", "star").ok, true);
}

// ---- styles --------------------------------------------------------------
{
  const workbench = bench();
  check("style is name-only", workbench.createStyle("network", "  sharp  "), true);
  check("style must match the manifest grammar", workbench.createStyle("network", "Sharp!"), false);
  check("style joins the axis", workbench.stylesOf("network"), ["default", "bold", "rounded", "sharp"]);
  check("duplicate style refused", workbench.createStyle("network", "sharp"), false);
  check("unknown style cannot be applied", workbench.applyStyle("network", "nope", "wallpaper"), false);
  check("staged style applies", workbench.applyStyle("network", "sharp", "wallpaper"), true);
  check("style switch is one surface write", workbench.ops().filter((op) => op.kind === "surfaceStyle").length, 1);
  check("applying it twice does not duplicate", (workbench.applyStyle("network", "sharp", "wallpaper"), workbench.ops().filter((op) => op.kind === "surfaceStyle").length), 1);
  check("an unserved surface cannot select a style", workbench.applyStyle("network", "sharp", "solid"), false);
  check("art load needs an existing style", workbench.loadStyleArt("network", "ghost", "wifi-medium-default", "<svg/>"), false);
  check(
    "art load into the staged style",
    workbench.loadStyleArt("network", "sharp", "wifi-medium-default", '<svg viewBox="0 0 24 24"><path d="M1 1h2"/></svg>'),
    true,
  );
  check("an unloaded state is the dashed placeholder", workbench.artFor("network", "wifi-low-default", "wallpaper").includes("stroke-dasharray"), true);
  check("a loaded state is the loaded art", workbench.artFor("network", "wifi-medium-default", "wallpaper").includes("M1 1h2"), true);
}

// ---- surface style flips (itr v0.5.0 set-surface-style) ------------------
{
  const workbench = bench();
  check("a surface starts on its declared style", workbench.styleOf("bluetooth", "wallpaper"), "rune");
  check(
    "selecting the effective style is a no-op",
    (workbench.applyStyle("bluetooth", "rune", "wallpaper"), workbench.stagedCount()),
    0,
  );
  check("a declared style flips the slot's surface", workbench.applyStyle("bluetooth", "badge", "wallpaper"), true);
  check("the flip writes exactly the surface row", workbench.writeInstructions(), [
    { kind: "surfaceStyle", group: "bluetooth", surface: "wallpaper", style: "badge" },
  ]);
  check("the flip is one drawer sentence", workbench.ops()[0].sentence, "bluetooth - wallpaper renders style badge");
  check("the diff is the exact icons.yaml row", workbench.ops()[0].yaml, [
    "bluetooth:",
    "  surface_styles:",
    "    wallpaper: badge   # itr manifest set-surface-style --surface wallpaper --style badge",
  ].join("\n"));
  check("the bar slot repaints the badge", workbench.slotBytes("bar-bluetooth").includes("M512 987C774.335 987"), true);
  check("the other surface keeps its own pick", workbench.styleOf("bluetooth", "dark-glass"), "badge");
  check("use default stages the unset", workbench.useDefaultStyle("bluetooth", "wallpaper"), true);
  check("the unset replaces the pick", workbench.writeInstructions(), [
    { kind: "surfaceStyleUnset", group: "bluetooth", surface: "wallpaper" },
  ]);
  check("the unset sentence names the fallback", workbench.ops()[0].sentence, "bluetooth - wallpaper back to the default style (rune)");
  check("the bar falls back to styles[0]", workbench.styleOf("bluetooth", "wallpaper"), "rune");
  check("use default twice is refused", workbench.useDefaultStyle("bluetooth", "wallpaper"), false);
  workbench.discard();
  check("discard restores the persisted pick", workbench.styleOf("bluetooth", "wallpaper"), "rune");
}

// ---- the group inspector's use-on-surface action (REQ-023) ---------------
{
  const workbench = bench();
  check(
    "the action label is plain and names style + surface",
    surfaceStyleActionLabel("badge", "wallpaper"),
    "Use badge on wallpaper",
  );
  check(
    "the summary states the current style and the default",
    surfaceStyleSummary("rune", "badge"),
    "This surface currently draws rune. The default is badge.",
  );
  const absent = workbench.surfaceStyleAction("bluetooth", "badge", "dark-glass");
  check("the action is absent when the surface already draws the style", absent?.available, false);
  check("the absent action still reports the current pick", absent?.current, "badge");
  check("the absent action reports the default", absent?.defaultStyle, "rune");

  const action = workbench.surfaceStyleAction("bluetooth", "badge", "wallpaper");
  check("the action names the selected style", action?.label, "Use badge on wallpaper");
  check("the action reads the current surface style", action?.current, "rune");
  check("the action is available while the surface draws another style", action?.available, true);
  check("the action starts unstaged", action?.staged, false);
  check(
    "clicking the action stages one surfaceStyle",
    (workbench.applyStyle("bluetooth", "badge", "wallpaper"), workbench.ops().map((op) => op.kind)),
    ["surfaceStyle"],
  );
  check("the staged style resolves for the preview", workbench.styleOf("bluetooth", "wallpaper"), "badge");
  check("the save plan carries the surfaceStyle write", workbench.writeInstructions(), [
    { kind: "surfaceStyle", group: "bluetooth", surface: "wallpaper", style: "badge" },
  ]);
  const staged = workbench.surfaceStyleAction("bluetooth", "badge", "wallpaper");
  check("the action is absent after staging its own style", staged?.available, false);
  check("the axis marks the staged pick", staged?.staged, true);
  check("a style cannot render on an unserved surface", workbench.applyStyle("bluetooth", "badge", "solid"), false);
  check("a refusal leaves the staged pick intact", workbench.stagedCount(), 1);
}

// ---- categories ----------------------------------------------------------
{
  const workbench = bench();
  check("new category is one row", workbench.createGroup("email", "wallpaper", ["wallpaper", "dark-glass"]), true);
  check("duplicate category refused", workbench.createGroup("email", "wallpaper", ["wallpaper"]), false);
  check("a category name must be a manifest key", workbench.createGroup("bad name", "wallpaper", ["wallpaper"]), false);
  const row = workbench.ops().find((op) => op.kind === "newGroup");
  check("row carries surface", row.yaml.includes("surface: wallpaper"), true);
  check("row carries serves", row.yaml.includes("serves: [wallpaper, dark-glass]"), true);
  check("discard drops the staged category", (workbench.discard(), workbench.group("email")), undefined);
}

// ---- corpus search (reuse before introduce) -------------------------------
{
  const workbench = bench();
  check("mail finds the existing family", workbench.searchCorpus("mail").map((hit) => hit.group), ["email-client"]);
  check("the search index is the corpus", workbench.searchCorpus("network")[0].description, "23 variants / 9 states / 3 styles");
  check("no match means genuinely new", workbench.searchCorpus("zzz-nothing"), []);
  check("empty query lists nothing", workbench.searchCorpus("  "), []);
}

// ---- typed write plan ----------------------------------------------------
{
  const workbench = bench();
  workbench.createGroup("zzz-new", "dark-glass", ["dark-glass"]);
  workbench.importVariant("zzz-new", "brand", '<svg viewBox="0 0 24 24"><path d="M2 2h2" fill="{{COLOR_FOREGROUND}}"/></svg>', {});
  workbench.importVariant("microphone", "star", '<svg viewBox="0 0 24 24"><path d="M1 1h2"/></svg>', {});
  workbench.stageTokens("volume", "max", { COLOR_FOREGROUND: "error" });
  workbench.createStyle("network", "sharp");
  workbench.applyStyle("network", "sharp", "wallpaper");
  check(
    "a newly created style can be picked on a surface",
    workbench.writeInstructions().map((write) => write.kind).slice(1, 3),
    ["style", "surfaceStyle"],
  );
  workbench.loadStyleArt("network", "sharp", "wifi-full-default", '<svg viewBox="0 0 24 24"><path d="M9 9h9"/></svg>');
  check("an unmapped row can be deleted", workbench.deleteVariant("network", "wifi-full-bold").ok, true);
  const writes = workbench.writeInstructions();
  check("plan order never leaves an invalid manifest", writes.map((write) => write.kind), [
    "group",
    "style",
    "surfaceStyle",
    "variant",
    "variant",
    "variant",
    "delete",
    "template",
    "template",
    "template",
    "pin",
  ]);
  const styleRow = writes.filter((write) => write.kind === "variant")[0];
  check("a style-art row carries state + style", [styleRow.variant, styleRow.state, styleRow.style], ["wifi-full-sharp", "wifi-full", "sharp"]);
  check("a style-art row names a relative template and a bare output", [styleRow.templateRel, styleRow.outputRel], [
    "network/wifi-full/sharp/icon.svg",
    "network-sharp-wifi-full.svg",
  ]);
  const category = writes[0];
  check("the category row is the group verb", [category.group, category.surface, category.serves], ["zzz-new", "dark-glass", ["dark-glass"]]);
  const imported = writes.filter((write) => write.kind === "variant").at(-1);
  check("an unstyled import stays style-less", [imported.group, imported.style], ["microphone", undefined]);
  check("a new style is exactly one add-style verb", writes.filter((write) => write.kind === "style").map((write) => write.style), ["sharp"]);
}

// ---- re-loading art into an existing style rewrites that row only ---------
{
  const workbench = bench();
  check(
    "art load into a declared style",
    workbench.loadStyleArt("network", "bold", "wifi-full-default", '<svg viewBox="0 0 24 24"><path d="M5 5h5"/></svg>'),
    true,
  );
  const writes = workbench.writeInstructions();
  check("a declared-style reload writes one template file", writes.map((write) => write.kind), ["template"]);
  check("the rewrite lands on the row's own template", writes[0].templateRel, "status-bar/network/wifi-full/bold/icon.svg");
}

// ---- itr argv builders (the verb seam) -----------------------------------
check("add-group argv", manifestAddGroupArgv({ iconsYaml: "/tmp/i.yaml", group: "zzz", surface: "wallpaper", serves: ["wallpaper", "dark-glass"] }), [
  "manifest",
  "add-group",
  "/tmp/i.yaml",
  "--group",
  "zzz",
  "--surface",
  "wallpaper",
  "--serves",
  "wallpaper",
  "--serves",
  "dark-glass",
]);
check("add-style argv", manifestAddStyleArgv({ iconsYaml: "/tmp/i.yaml", group: "network", style: "sharp" }), [
  "manifest",
  "add-style",
  "/tmp/i.yaml",
  "--group",
  "network",
  "--style",
  "sharp",
]);
check(
  "add-variant argv",
  manifestAddVariantArgv({
    iconsYaml: "/tmp/i.yaml",
    group: "network",
    variant: "wifi-full-sharp",
    template: "network/sharp/wifi-full.svg",
    output: "network-sharp-wifi-full.svg",
    state: "wifi-full",
    style: "sharp",
    mapping: { OPACITY_ARC_1: "0.5" },
  }),
  [
    "manifest",
    "add-variant",
    "/tmp/i.yaml",
    "--group",
    "network",
    "--variant",
    "wifi-full-sharp",
    "--template",
    "network/sharp/wifi-full.svg",
    "--output",
    "network-sharp-wifi-full.svg",
    "--style",
    "sharp",
    "--state",
    "wifi-full",
    "--mapping",
    "OPACITY_ARC_1=0.5",
  ],
);
check("delete-variant argv", manifestDeleteVariantArgv({ iconsYaml: "/tmp/i.yaml", group: "network", variant: "wifi-full-bold" }), [
  "manifest",
  "delete-variant",
  "/tmp/i.yaml",
  "--group",
  "network",
  "--variant",
  "wifi-full-bold",
]);
check(
  "set-surface-style argv",
  manifestSetSurfaceStyleArgv({ iconsYaml: "/tmp/i.yaml", group: "bluetooth", surface: "wallpaper", style: "badge" }),
  ["manifest", "set-surface-style", "/tmp/i.yaml", "--group", "bluetooth", "--surface", "wallpaper", "--style", "badge"],
);
check(
  "set-surface-style --unset argv",
  manifestSetSurfaceStyleArgv({ iconsYaml: "/tmp/i.yaml", group: "bluetooth", surface: "wallpaper", unset: true }),
  ["manifest", "set-surface-style", "/tmp/i.yaml", "--group", "bluetooth", "--surface", "wallpaper", "--unset"],
);

// ---- save guard ----------------------------------------------------------
{
  const workbench = bench();
  workbench.stageTokens("volume", "max", { COLOR_FOREGROUND: "error" });
  const result = await workbench.save({ async apply() { throw new Error("checkout is read-only"); } });
  check("failed save reports the error", result.ok, false);
  check("failed save keeps staging", workbench.stagedCount(), 1);
  check("failed save stops at writing", result.pipeline, ["writing"]);
  const saved = await workbench.save({ async apply() {} });
  check("save clears staging", [saved.ok, workbench.stagedCount()], [true, 0]);
  check("drawer resets", workbench.drawer().sentences.length, 0);
}
{
  // a refused verb leaves the plan's other rows untouched in the model
  const workbench = bench();
  workbench.stageTokens("volume", "max", { COLOR_FOREGROUND: "error" });
  const result = await workbench.save({
    async apply() {
      throw new Error("itr manifest delete-variant failed: cannot delete - mapped by bar_mappings.states");
    },
  });
  check("a guard refusal is surfaced verbatim", result.error.includes("bar_mappings.states"), true);
  check("a guard refusal keeps staging", workbench.stagedCount(), 1);
  check("a guard refusal keeps the staged preview", workbench.envFull("volume", "max", "wallpaper").COLOR_FOREGROUND, "error");
}
{
  // a refused surface style verb leaves the file untouched and staging intact
  const workbench = bench();
  check("the flip is staged before save", workbench.applyStyle("bluetooth", "badge", "wallpaper"), true);
  const result = await workbench.save({
    async apply(plan) {
      check("the writer receives the surface verb", plan.writes, [
        { kind: "surfaceStyle", group: "bluetooth", surface: "wallpaper", style: "badge" },
      ]);
      throw new Error("itr manifest set-surface-style failed: style 'badge' is not a declared style");
    },
  });
  check("a refused surface verb is surfaced verbatim", result.error.includes("not a declared style"), true);
  check("a refused surface verb keeps staging", workbench.stagedCount(), 1);
  check("a refused surface verb keeps the preview", workbench.styleOf("bluetooth", "wallpaper"), "badge");
  const saved = await workbench.save({ async apply() {} });
  check("the surface flip saves", [saved.ok, workbench.stagedCount()], [true, 0]);
  check("the saved flip joins the corpus", workbench.group("bluetooth").surfaceStyles.wallpaper, "badge");
  check("the saved flip resolves the slot", workbench.variantFor("bluetooth", "bluetooth-on", "wallpaper"), "bluetooth-on-badge");
  check(
    "the saved style is now a no-op",
    (workbench.applyStyle("bluetooth", "badge", "wallpaper"), workbench.stagedCount()),
    0,
  );
}
check("the snapshot path is absolute", SNAPSHOT_MANIFEST.startsWith("/"), true);
check("the v1.2.0 fixture is a byte copy", fs.statSync(V12_MANIFEST).size > 1000, true);

// ---- inventory/manager chrome (REQ-016) ----------------------------------
{
  const workbench = bench();
  check("the manager width is the shared 300", CHROME.managerWidth, 300);
  check("the network slot is a normal slot", workbench.slot("bar-network")?.group, "network");
  check("the descriptor declares the spoken panel opener", BAR_LAYOUT.bar.find((entry) => entry.slot === "bar-settings")?.kind, "panel-opener");
  check("the panel opener paints from the settings group", workbench.slot("bar-settings")?.group, "settings");
  check("the descriptor's slot table is stable", SLOTS.length, 13);
}

// ---- add a placeholder to existing art (REQ-013) -------------------------
{
  const workbench = new Workbench({ corpus: structuredClone(CORPUS), palette: FALLBACK_PALETTE, layout: SLOTS });
  const before = workbench.render("volume", "lowest", "wallpaper");
  const result = workbench.addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: "COLOR_HIGHLIGHT",
    role: "primary",
  });
  check("add placeholder inserts at the chosen shape", [result.ok, result.shapeIds], [true, [1]]);
  const bytes = workbench.render("volume", "lowest", "wallpaper");
  check("the inserted token renders the pinned role", bytes.includes(FALLBACK_PALETTE.primary), true);
  check("the inserted token is resolved", /\{\{/.test(bytes), false);
  check(
    "the placeholder editor lists the inserted token",
    workbench.tokenFields("volume", "lowest", "wallpaper").some((field) => field.token === "COLOR_HIGHLIGHT"),
    true,
  );
  const plan = workbench.writeInstructions();
  check("the plan is template rewrite then pin", plan.map((write) => write.kind), ["placeholder", "pin"]);
  check("the placeholder write names the real template + shape", plan[0], {
    kind: "placeholder",
    group: "volume",
    variant: "lowest",
    templateRel: "volume/lowest/default/icon.svg",
    shapeIds: [1],
    token: "COLOR_HIGHLIGHT",
  });
  check("the pin write carries the role", plan[1], {
    kind: "pin",
    group: "volume",
    variant: "lowest",
    token: "COLOR_HIGHLIGHT",
    value: "primary",
  });
  let written = null;
  const saved = await workbench.save({
    async apply(next) {
      written = next;
    },
  });
  check("the save succeeds through the template -> pin order", saved.ok, true);
  check("the writer received the placeholder plan", written.writes.map((write) => write.kind), [
    "placeholder",
    "pin",
  ]);
  check(
    "the saved model keeps the inserted token",
    workbench.render("volume", "lowest", "wallpaper").includes(FALLBACK_PALETTE.primary) &&
      workbench
        .tokenFields("volume", "lowest", "wallpaper")
        .some((field) => field.token === "COLOR_HIGHLIGHT"),
    true,
  );
  check("the saved art differs from the original", workbench.render("volume", "lowest", "wallpaper") !== before, true);
}
{
  const workbench = bench(FALLBACK_PALETTE);
  const result = workbench.addPlaceholder({
    group: "network",
    variant: "wifi-medium-default",
    shapeId: null,
    token: "COLOR_HIGHLIGHT",
    role: "error",
  });
  check("whole art inserts every painted shape", result.shapeIds, [1, 2, 3, 4]);
  check(
    "whole art pins every occurrence",
    workbench.render("network", "wifi-medium-default", "wallpaper").includes(FALLBACK_PALETTE.error),
    true,
  );
}
{
  const workbench = bench(FALLBACK_PALETTE);
  const result = workbench.addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: "OPACITY_EXTRA",
    attr: "fill-opacity",
    value: "0.4",
  });
  check("OPACITY insertion is supported (itr v0.6.0)", result.ok, true);
  check("the opacity write names its attribute", workbench.writeInstructions()[0].attr, "fill-opacity");
  check("the opacity insertion stages a template rewrite then a pin", workbench.writeInstructions().map((write) => write.kind), [
    "placeholder",
    "pin",
  ]);
  check(
    "the opacity pin reaches the preview",
    workbench.render("volume", "lowest", "wallpaper").includes('fill-opacity="0.4"'),
    true,
  );
  const badAttr = workbench.addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: "COLOR_HIGHLIGHT",
    attr: "fill-opacity",
  });
  check("a COLOR token cannot be written to an opacity attribute", badAttr.ok, false);
  const badValue = bench().addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: "OPACITY_EXTRA",
    attr: "fill-opacity",
    value: "1.5",
  });
  check("an out-of-range opacity value is refused", badValue.ok, false);
}
{
  const workbench = new Workbench({ corpus: structuredClone(CORPUS), palette: FALLBACK_PALETTE, layout: SLOTS });
  workbench.addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: "COLOR_HIGHLIGHT",
    role: "primary",
  });
  check(
    "a staged insert can be repinned before save",
    workbench.stageScopedTokens("volume", "lowest", "default", {
      COLOR_HIGHLIGHT: { value: "error", scope: "drawing" },
    }),
    true,
  );
  check(
    "the repinned insert keeps its template rewrite and updated pin",
    workbench
      .writeInstructions()
      .filter((write) => write.kind === "placeholder" || write.kind === "pin")
      .map((write) => [write.kind, write.token, write.kind === "pin" ? write.value : ""]),
    [
      ["placeholder", "COLOR_HIGHLIGHT", ""],
      ["pin", "COLOR_HIGHLIGHT", "error"],
    ],
  );
  check(
    "the repinned insert renders the new role",
    workbench.render("volume", "lowest", "wallpaper").includes(FALLBACK_PALETTE.error),
    true,
  );
}
{
  const workbench = new Workbench({ corpus: structuredClone(CORPUS), palette: FALLBACK_PALETTE, layout: SLOTS });
  const before = workbench.render("volume", "lowest", "wallpaper");
  workbench.addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: "COLOR_HIGHLIGHT",
    role: "primary",
  });
  workbench.discard();
  check(
    "discard removes the inserted placeholder",
    workbench.tokenFields("volume", "lowest", "wallpaper").some((field) => field.token === "COLOR_HIGHLIGHT"),
    false,
  );
  check("discard restores the bytes", workbench.render("volume", "lowest", "wallpaper"), before);
}

// ---- color-centric internal token resolver (REQ-150) --------------------
{
  const fields = [
    { token: "COLOR_FOREGROUND", family: "color", value: "" },
    { token: "COLOR_ACCENT", family: "color", value: "primary" },
    { token: "OPACITY_ARC_1", family: "opacity", value: "0.5" },
  ];
  check(
    "automatic color resolves to the reserved foreground without a pin",
    colorTokenForRole({ role: "", fields }),
    { token: "COLOR_FOREGROUND", pin: false },
  );
  check(
    "a drawing token already mapped to the role is reused without a pin",
    colorTokenForRole({ role: "primary", fields }),
    { token: "COLOR_ACCENT", pin: false },
  );
  check(
    "a reserved token is never reused as a role mapping",
    colorTokenForRole({
      role: "on_backdrop",
      fields: [{ token: "COLOR_FOREGROUND", family: "color", value: "on_backdrop" }],
    }),
    { token: "COLOR_ON_BACKDROP", pin: true },
  );
  check(
    "an existing group/variant mapping is reused without a pin",
    colorTokenForRole({
      role: "error",
      fields: [{ token: "COLOR_FOREGROUND", family: "color", value: "" }],
      mappings: [{ token: "COLOR_CAUTION", value: "error" }],
    }),
    { token: "COLOR_CAUTION", pin: false },
  );
  check(
    "a new role generates COLOR_<ROLE> with its pin",
    colorTokenForRole({ role: "error", fields, mappings: [] }),
    { token: "COLOR_ERROR", pin: true },
  );
  check(
    "a colliding role token gets a numeric suffix",
    colorTokenForRole({
      role: "primary",
      fields: [
        { token: "COLOR_PRIMARY", family: "color", value: "error" },
        { token: "COLOR_PRIMARY_2", family: "color", value: "error" },
      ],
    }),
    { token: "COLOR_PRIMARY_3", pin: true },
  );
  check(
    "a group/variant mapping collision also counts",
    colorTokenForRole({
      role: "tertiary",
      fields: [],
      mappings: [{ token: "COLOR_TERTIARY", value: "primary" }],
    }),
    { token: "COLOR_TERTIARY_2", pin: true },
  );
}
{
  check(
    "hidden opacity token names its attribute and shape",
    opacityTokenForAttr({ attr: "fill-opacity", shapeId: 2 }),
    "OPACITY_FILL_OPACITY_2",
  );
  check(
    "whole-drawing hidden opacity token uses ALL",
    opacityTokenForAttr({ attr: "stroke-opacity", shapeId: null }),
    "OPACITY_STROKE_OPACITY_ALL",
  );
  check(
    "hidden opacity token avoids token collisions",
    opacityTokenForAttr({
      attr: "opacity",
      shapeId: 1,
      used: ["OPACITY_OPACITY_1", "OPACITY_OPACITY_1_2"],
    }),
    "OPACITY_OPACITY_1_3",
  );
}

// ---- engine reserved-ink guard + color token lookup ----------------------
{
  const workbench = new Workbench({ corpus: structuredClone(CORPUS), palette: FALLBACK_PALETTE, layout: SLOTS });
  const mappedReserved = workbench.addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: "COLOR_FOREGROUND",
    role: "error",
    pin: false,
  });
  check(
    "reserved ink refuses mapping to a role",
    [mappedReserved.ok, /cannot be mapped/.test(mappedReserved.reason ?? "")],
    [false, true],
  );
  const pinnedReserved = workbench.addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: "COLOR_FOREGROUND",
    pin: true,
  });
  check(
    "reserved ink refuses a role pin",
    [pinnedReserved.ok, /without a role pin/.test(pinnedReserved.reason ?? "")],
    [false, true],
  );
  const defaultPinReserved = workbench.addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: "COLOR_JOIN",
  });
  check(
    "reserved ink defaults to pinning and is refused",
    [defaultPinReserved.ok, /without a role pin/.test(defaultPinReserved.reason ?? "")],
    [false, true],
  );
  const automatic = workbench.addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: "COLOR_FOREGROUND",
    pin: false,
  });
  check("reserved ink inserts as automatic template ink", [automatic.ok, automatic.shapeIds], [true, [1]]);
  check(
    "automatic ink insertion stages a template write with no pin",
    workbench.writeInstructions().map((write) => write.kind),
    ["placeholder"],
  );
  check(
    "automatic ink renders the surface role",
    workbench.render("volume", "lowest", "wallpaper").includes(FALLBACK_PALETTE.on_backdrop),
    true,
  );
}
{
  const workbench = new Workbench({ corpus: structuredClone(CORPUS), palette: FALLBACK_PALETTE, layout: SLOTS });
  const choice = workbench.colorTokenChoice("volume", "lowest", "wallpaper", undefined, "error");
  check("engine resolves a new role to a fresh internal token", choice, {
    token: "COLOR_ERROR",
    pin: true,
  });
  const inserted = workbench.addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: choice.token,
    role: "error",
  });
  check("the fresh role token inserts and pins", inserted.ok, true);
  check(
    "the fresh role token plan is one template write then the pin",
    workbench.writeInstructions().map((write) => write.kind),
    ["placeholder", "pin"],
  );
  check(
    "the inserted token renders the chosen role",
    workbench.render("volume", "lowest", "wallpaper").includes(FALLBACK_PALETTE.error),
    true,
  );
  const reuse = workbench.colorTokenChoice("volume", "lowest", "wallpaper", undefined, "error");
  check("the same role in the drawing reuses the token without a pin", reuse, {
    token: "COLOR_ERROR",
    pin: false,
  });
  const updated = workbench.addPlaceholder({
    group: "volume",
    variant: "lowest",
    shapeId: 1,
    token: reuse.token,
    pin: reuse.pin,
  });
  check("reusing an existing mapping inserts template-only", updated.ok, true);
  check(
    "reuse keeps the original pin unchanged",
    workbench.writeInstructions().filter((write) => write.kind === "pin"),
    [{ kind: "pin", group: "volume", variant: "lowest", token: "COLOR_ERROR", value: "error" }],
  );
}

// ---- state selection + placeholder pin scopes (REQ-026) ------------------
{
  const workbench = bench();
  const start = workbench.open("bar-network");
  const stateMap = start.stateMap;
  const stagedBefore = workbench.stagedCount();
  const full = workbench.openDrawing("network", "wifi-full", "default", "wallpaper", "tiles");
  check(
    "full opens the drawing at the spot's group/style/surface",
    [full.library?.group, full.library?.state, full.library?.style, full.library?.surface],
    ["network", "wifi-full", "default", "wallpaper"],
  );
  check("the header names the selected state", [full.stateKey, full.title], ["wifi-full", "network - wifi-full"]);
  check("the state map is the fixed table", full.stateMap, stateMap);
  const high = workbench.openDrawing("network", "wifi-high", "default", "wallpaper", "tiles");
  check(
    "high opens the same group/style/surface on another state",
    [high.library?.group, high.library?.state, high.library?.style, high.library?.surface],
    ["network", "wifi-high", "default", "wallpaper"],
  );
  check("the header follows the state", [high.stateKey, high.title], ["wifi-high", "network - wifi-high"]);
  check("navigation leaves the state map unmoved", high.stateMap, stateMap);
  check("the state still resolves to its own row", workbench.variantFor("network", "wifi-medium", "wallpaper"), "wifi-medium-default");
  check("navigation stages nothing", workbench.stagedCount(), stagedBefore);
  const medium = workbench.openDrawing("network", "wifi-medium", "default", "wallpaper", "tiles");
  check("medium keeps the same spot/style/surface", [
    medium.library?.group,
    medium.library?.state,
    medium.library?.style,
    medium.library?.surface,
  ], ["network", "wifi-medium", "default", "wallpaper"]);
  check("the state map survives the third state", medium.stateMap, stateMap);
  const ringed = (medium.tiles ?? []).filter((tile) => tile.ringed).map((tile) => tile.variant);
  check("the selected state is the ringed tile", ringed, ["wifi-medium-default"]);
}
{
  const workbench = bench();
  const group = "network";
  const variant = "wifi-low-default";
  const style = "default";
  const token = "OPACITY_ARC_4";
  check(
    "a drawing-scope edit stages one variant pin",
    workbench.stageScopedTokens(group, variant, style, { [token]: { value: "0.25", scope: "drawing" } }),
    true,
  );
  check("drawing scope is one op", workbench.ops().map((op) => [op.kind, op.variant, op.token]), [
    ["tokens", variant, undefined],
  ]);
  check("drawing scope is one variant write", workbench.writeInstructions(), [
    { kind: "pin", group, variant, token, value: "0.25" },
  ]);
  check(
    "the drawing argv carries --variant",
    mappingSetArgv({ iconsYaml: "/tmp/i.yaml", group, variant, placeholder: token, token: "0.25" }),
    ["mapping", "set", "/tmp/i.yaml", "--placeholder", token, "--token", "0.25", "--icon", group, "--variant", variant],
  );
  let field = workbench.tokenFields(group, variant, "wallpaper", style).find((entry) => entry.token === token);
  check("drawing origin + scope", [field?.origin, field?.scope, field?.value], ["staged", "drawing", "0.25"]);

  const rows = workbench.tilesForStyle(group, style).filter((tile) => tile.hasRow);
  check(
    "style scope stages one persisted style pin",
    workbench.stageScopedTokens(group, variant, style, { [token]: { value: "0.25", scope: "style" } }),
    true,
  );
  check("style scope is one style op", workbench.ops().map((op) => [op.kind, op.style, op.token, op.value]), [
    ["stylePin", style, token, "0.25"],
  ]);
  const styleWrites = workbench.writeInstructions();
  check("style scope is one style write", styleWrites, [
    { kind: "stylePin", group, style, token, value: "0.25" },
  ]);
  check(
    "the style argv carries --style",
    mappingSetArgv({ iconsYaml: "/tmp/i.yaml", group, style, placeholder: token, token: "0.25" }),
    ["mapping", "set", "/tmp/i.yaml", "--placeholder", token, "--token", "0.25", "--icon", group, "--style", style],
  );
  field = workbench.tokenFields(group, variant, "wallpaper", style).find((entry) => entry.token === token);
  check("the value survives the scope switch", [field?.value, field?.scope, field?.origin], [
    "0.25",
    "style",
    "style pin (staged)",
  ]);
  workbench.open("bar-network");
  const styleTiles = workbench.manager().tiles ?? [];
  check(
    "style scope tiles are all staged",
    rows.every((row) => styleTiles.find((tile) => tile.variant === row.variant)?.staged === true),
    true,
  );

  check(
    "whole group stages one group-scope pin",
    workbench.stageScopedTokens(group, variant, style, { [token]: { value: "0.25", scope: "group" } }),
    true,
  );
  check("whole group is one op", workbench.ops().map((op) => [op.kind, op.group, op.token, op.value]), [
    ["groupPin", group, token, "0.25"],
  ]);
  check("whole group is one group write", workbench.writeInstructions(), [
    { kind: "groupPin", group, token, value: "0.25" },
  ]);
  check(
    "the group argv has no --variant",
    mappingSetArgv({ iconsYaml: "/tmp/i.yaml", group, placeholder: token, token: "0.25" }),
    ["mapping", "set", "/tmp/i.yaml", "--placeholder", token, "--token", "0.25", "--icon", group],
  );
  field = workbench.tokenFields(group, variant, "wallpaper", style).find((entry) => entry.token === token);
  check("group origin + scope", [field?.origin, field?.scope, field?.value], ["group pin (staged)", "group", "0.25"]);
  check("the staged group pin reaches the env", workbench.envFull(group, variant, "wallpaper")[token], "0.25");
  check(
    "the group-scope preview is the save bytes",
    workbench.previewTokens(group, variant, "wallpaper", style, { [token]: "0.25" }, { [token]: "group" }),
    workbench.render(group, variant, "wallpaper"),
  );
}
{
  const workbench = bench();
  const group = "network";
  const variant = "wifi-low-default";
  const token = "OPACITY_ARC_4";
  workbench.stageScopedTokens(group, variant, "default", { [token]: { value: "0.25", scope: "group" } });
  const saved = await workbench.save({ async apply() {} });
  check("the group pin saves", [saved.ok, workbench.stagedCount()], [true, 0]);
  check("the saved group pin joins the corpus", workbench.group(group)?.groupPins[token], "0.25");
  const reloadRows = structuredClone(ROWS);
  reloadRows.network.mappings[token] = "0.25";
  workbench.setCorpus(buildCorpus(reloadRows, artFromShow(fixtureShow(reloadRows))));
  check("a reload keeps the group pin", workbench.envFor(group, "wallpaper")[token], "0.25");
  check(
    "a reload keeps the group pin in the rendered bytes",
    workbench.render(group, variant, "wallpaper").includes(`fill-opacity="0.25"`),
    true,
  );
}

// ---- computed - no pin (BUG-007) ----------------------------------------
function unpinBench({ groupPin = false, variantPin = true } = {}) {
  const rows = structuredClone(ROWS);
  if (groupPin) rows.battery.mappings.COLOR_ACCENT = "error";
  else delete rows.battery.mappings.COLOR_ACCENT;
  const row = rows.battery.variants.find((entry) => entry.name === "battery-0-charging");
  if (variantPin) row.mappings.COLOR_ACCENT = "error";
  else delete row.mappings.COLOR_ACCENT;
  const corpus = buildCorpus(rows, artFromShow(fixtureShow(rows)));
  return { rows, workbench: new Workbench({ corpus, layout: SLOTS }) };
}
{
  const { rows, workbench } = unpinBench();
  const group = "battery";
  const variant = "battery-0-charging";
  const token = "COLOR_ACCENT";
  let field = workbench.tokenFields(group, variant, "wallpaper").find((entry) => entry.token === token);
  check(
    "a disk variant pin is the field value at drawing scope",
    [field?.value, field?.origin, field?.scope],
    ["error", "variant pin", "drawing"],
  );
  check(
    "computed at drawing scope stages one variant unset",
    workbench.stageScopedTokens(group, variant, "default", { [token]: { value: "", scope: "drawing" } }),
    true,
  );
  check("the plan is exactly one variant unset", workbench.writeInstructions(), [
    { kind: "pinUnset", group, variant, token },
  ]);
  check("the drawer names the unset", workbench.ops().map((op) => [op.kind, op.variant, op.token]), [
    ["pinUnset", variant, token],
  ]);
  field = workbench.tokenFields(group, variant, "wallpaper").find((entry) => entry.token === token);
  check("the unset makes the field computed", [field?.value, field?.origin, field?.scope], [
    "",
    "computed",
    "drawing",
  ]);
  check(
    "the unset preview resolves to the computed ink",
    workbench.envFull(group, variant, "wallpaper")[token],
    "primary",
  );
  check(
    "the computed preview is Save's bytes",
    workbench.previewTokens(group, variant, "wallpaper", "default", { [token]: "" }, { [token]: "drawing" }),
    workbench.render(group, variant, "wallpaper"),
  );
  check(
    "the exact variant unset argv",
    mappingUnsetArgv({ iconsYaml: "/tmp/i.yaml", group, variant, placeholder: token }),
    ["mapping", "unset", "/tmp/i.yaml", "--icon", group, "--variant", variant, "--placeholder", token],
  );
  let captured;
  const saved = await workbench.save({
    async apply(plan) {
      captured = plan;
    },
  });
  check("the unset saves", [saved.ok, workbench.stagedCount()], [true, 0]);
  check("the writer received exactly the unset", captured?.writes, [
    { kind: "pinUnset", group, variant, token },
  ]);
  field = workbench.tokenFields(group, variant, "wallpaper").find((entry) => entry.token === token);
  check("the field stays computed after save", [field?.value, field?.origin], ["", "computed"]);
  // The reloaded corpus has no pin either.
  const reloadRows = structuredClone(rows);
  delete reloadRows.battery.variants.find((entry) => entry.name === variant).mappings[token];
  workbench.setCorpus(buildCorpus(reloadRows, artFromShow(fixtureShow(reloadRows))));
  field = workbench.tokenFields(group, variant, "wallpaper").find((entry) => entry.token === token);
  check("the reloaded fixture has no pin", [field?.value, field?.origin], ["", "computed"]);
}
{
  const { workbench } = unpinBench({ groupPin: true, variantPin: false });
  const group = "battery";
  const variant = "battery-0-charging";
  const token = "COLOR_ACCENT";
  let field = workbench.tokenFields(group, variant, "wallpaper").find((entry) => entry.token === token);
  check(
    "a disk group pin is the field value at group scope",
    [field?.value, field?.origin, field?.scope],
    ["error", "group default", "group"],
  );
  workbench.stageScopedTokens(group, variant, "default", { [token]: { value: "", scope: "group" } });
  check("computed at group scope stages one group unset", workbench.writeInstructions(), [
    { kind: "groupPinUnset", group, token },
  ]);
  check("the exact group unset argv", mappingUnsetArgv({ iconsYaml: "/tmp/i.yaml", group, placeholder: token }), [
    "mapping",
    "unset",
    "/tmp/i.yaml",
    "--icon",
    group,
    "--placeholder",
    token,
  ]);
  field = workbench.tokenFields(group, variant, "wallpaper").find((entry) => entry.token === token);
  check("the group unset field is computed", [field?.value, field?.origin], ["", "computed"]);
  check(
    "the group unset preview resolves to the computed ink",
    workbench.envFull(group, variant, "wallpaper")[token],
    "primary",
  );
  check(
    "the group computed preview is Save's bytes",
    workbench.previewTokens(group, variant, "wallpaper", "default", { [token]: "" }, { [token]: "group" }),
    workbench.render(group, variant, "wallpaper"),
  );
  let captured;
  const saved = await workbench.save({ async apply(plan) { captured = plan; } });
  check("the group unset saves and joins the model", [
    saved.ok,
    workbench.stagedCount(),
    workbench.group(group)?.groupPins[token],
  ], [true, 0, undefined]);
  check("the writer received the group unset", captured?.writes, [
    { kind: "groupPinUnset", group, token },
  ]);
}
{
  const { workbench } = unpinBench({ variantPin: false });
  const group = "battery";
  const variant = "battery-0-charging";
  const token = "COLOR_ACCENT";
  workbench.stageScopedTokens(group, variant, "default", { [token]: { value: "error", scope: "drawing" } });
  check("a staged set is one pin", workbench.writeInstructions(), [
    { kind: "pin", group, variant, token, value: "error" },
  ]);
  workbench.stageScopedTokens(group, variant, "default", { [token]: { value: "", scope: "drawing" } });
  check("set then computed on a staging-only pin writes nothing", workbench.writeInstructions(), []);
  check("set then computed leaves no drawer op", workbench.ops(), []);
  check("set then computed reveals the computed ink", workbench.envFull(group, variant, "wallpaper")[token], "primary");
}
{
  const { workbench } = unpinBench();
  const group = "battery";
  const variant = "battery-0-charging";
  const token = "COLOR_ACCENT";
  // A set on top of the disk pin, then computed: the unset must supersede the
  // set for that target (never two writes for the same target).
  workbench.stageScopedTokens(group, variant, "default", { [token]: { value: "primary", scope: "drawing" } });
  workbench.stageScopedTokens(group, variant, "default", { [token]: { value: "", scope: "drawing" } });
  check("set + unset for one target keeps only the unset", workbench.writeInstructions(), [
    { kind: "pinUnset", group, variant, token },
  ]);
  check("the drawer has one unset, not a set + unset", workbench.ops().map((op) => op.kind), ["pinUnset"]);
  // Pins precede unsets in the plan when both targets are staged.
  workbench.stageScopedTokens(group, variant, "default", { COLOR_CAUTION: { value: "error", scope: "drawing" } });
  check("the plan writes pins before unsets", workbench.writeInstructions().map((write) => write.kind), [
    "pin",
    "pinUnset",
  ]);
}
{
  const rows = structuredClone(ROWS);
  rows.network.styleMappings = { default: { OPACITY_ARC_4: "0.75" } };
  const corpus = buildCorpus(rows, artFromShow(fixtureShow(rows)));
  const workbench = new Workbench({ corpus, layout: SLOTS });
  const group = "network";
  const variant = "wifi-low-default";
  const style = "default";
  const token = "OPACITY_ARC_4";
  let field = workbench.tokenFields(group, variant, "wallpaper", style).find((entry) => entry.token === token);
  check("a disk style pin is the field value at style scope", [field?.value, field?.origin, field?.scope], [
    "0.75",
    "style pin",
    "style",
  ]);
  workbench.stageScopedTokens(group, variant, style, { [token]: { value: "", scope: "style" } });
  check("computed at style scope stages one style unset", workbench.writeInstructions(), [
    { kind: "stylePinUnset", group, style, token },
  ]);
  check(
    "the style unset argv carries --style",
    mappingUnsetArgv({ iconsYaml: "/tmp/i.yaml", group, style, placeholder: token }),
    ["mapping", "unset", "/tmp/i.yaml", "--icon", group, "--style", style, "--placeholder", token],
  );
  field = workbench.tokenFields(group, variant, "wallpaper", style).find((entry) => entry.token === token);
  check("the style unset falls back to the group pin", [field?.value, field?.origin], ["1", "group default"]);
  check(
    "the style computed preview is Save's bytes",
    workbench.previewTokens(group, variant, "wallpaper", style, { [token]: "" }, { [token]: "style" }),
    workbench.render(group, variant, "wallpaper"),
  );
}

// ---- style-level color mappings (REQ-029) -------------------------------
{
  const parsed = readManifestRows(
    "foo:\n" +
      "  surface: wallpaper\n" +
      "  styles:\n" +
      "    - default\n" +
      "    - badge\n" +
      "  style_mappings:\n" +
      "    badge:\n" +
      "      COLOR_BACKGROUND: surface_container_high\n" +
      '      OPACITY_ARC_1: "0.5"\n' +
      "  variants:\n" +
      "    - name: one\n" +
      "      state: one\n" +
      "      style: badge\n" +
      "      template: foo/one/badge/icon.svg\n" +
      "      output: one.svg\n",
  );
  check("manifest reader parses style_mappings", parsed.foo.styleMappings, {
    badge: { COLOR_BACKGROUND: "surface_container_high", OPACITY_ARC_1: "0.5" },
  });
  let badStyle = null;
  try {
    readManifestRows(
      "foo:\n" +
        "  surface: wallpaper\n" +
        "  styles:\n" +
        "    - default\n" +
        "  style_mappings:\n" +
        "    badge:\n" +
        "      COLOR_BACKGROUND: primary\n" +
        "  variants:\n" +
        "    - name: one\n" +
        "      template: foo/one/default/icon.svg\n" +
        "      output: one.svg\n",
    );
  } catch (error) {
    badStyle = error;
  }
  check(
    "manifest reader refuses an undeclared style_mappings key",
    badStyle instanceof ManifestReadError && badStyle.message.includes("undeclared style"),
    true,
  );
  const rows = structuredClone(ROWS);
  rows.network.styleMappings = { default: { OPACITY_ARC_4: "0.75" } };
  const art = artFromShow(fixtureShow(rows));
  check("artFromShow carries the style origin", art.network["wifi-low-default"].stylePins, {
    OPACITY_ARC_4: "0.75",
  });
  check(
    "buildCorpus exposes the style mappings",
    buildCorpus(rows, art).network.styleMappings,
    { default: { OPACITY_ARC_4: "0.75" } },
  );
}
{
  const rows = structuredClone(ROWS);
  rows.network.styleMappings = {
    default: { OPACITY_ARC_4: "0.75", COLOR_CROSS: "primary", OPACITY_ARC_1: "0.9" },
    bold: { OPACITY_ARC_4: "0.25" },
  };
  const corpus = buildCorpus(rows, artFromShow(fixtureShow(rows)));
  const workbench = new Workbench({ corpus, layout: SLOTS, palette: FALLBACK_PALETTE });
  check(
    "the group layer stays below the style layer",
    workbench.envFor("network", "wallpaper").COLOR_CROSS,
    "error",
  );
  check(
    "the style layer overrides the group layer",
    workbench.envFor("network", "wallpaper", "default").COLOR_CROSS,
    "primary",
  );
  check(
    "envFull merges the row's style layer",
    workbench.envFull("network", "wifi-low-default", "wallpaper").OPACITY_ARC_4,
    "0.75",
  );
  check(
    "a variant pin still wins over the style layer",
    workbench.envFull("network", "wifi-low-default", "wallpaper").OPACITY_ARC_1,
    "0.5",
  );
  check(
    "another style uses its own layer",
    workbench.envFull("network", "wifi-low-bold", "wallpaper").OPACITY_ARC_4,
    "0.25",
  );
  check(
    "a style without a token falls back to the group",
    workbench.envFull("network", "wifi-low-bold", "wallpaper").COLOR_CROSS,
    "error",
  );
  check(
    "colorMappings includes the style layer",
    workbench.colorMappings("network", "wifi-low-default").find((entry) => entry.token === "COLOR_CROSS")?.value,
    "primary",
  );
  check(
    "render applies the style role",
    workbench.render("network", "wifi-no-internet-default", "wallpaper").includes(FALLBACK_PALETTE.primary),
    true,
  );
  check(
    "render applies the style opacity",
    workbench.render("network", "wifi-low-default", "wallpaper").includes('fill-opacity="0.75"'),
    true,
  );
  workbench.stageScopedTokens("network", "wifi-low-default", "default", {
    OPACITY_ARC_4: { value: "0.35", scope: "style" },
  });
  check(
    "a staged style pin wins the env",
    workbench.envFull("network", "wifi-low-default", "wallpaper").OPACITY_ARC_4,
    "0.35",
  );
  check(
    "the staged style preview is Save's bytes",
    workbench.previewTokens(
      "network",
      "wifi-low-default",
      "wallpaper",
      "default",
      { OPACITY_ARC_4: "0.35" },
      { OPACITY_ARC_4: "style" },
    ),
    workbench.render("network", "wifi-low-default", "wallpaper"),
  );
  workbench.stageScopedTokens("network", "wifi-low-default", "default", {
    OPACITY_ARC_4: { value: "", scope: "style" },
  });
  check("a staged style computed unsets the disk style pin", workbench.writeInstructions(), [
    { kind: "stylePinUnset", group: "network", style: "default", token: "OPACITY_ARC_4" },
  ]);
  check(
    "the style unset reveals the group value",
    workbench.envFull("network", "wifi-low-default", "wallpaper").OPACITY_ARC_4,
    "1",
  );
}
{
  // The real wifi badge drift: 3 drifted drawings carry COLOR_INVERSE_PRIMARY
  // with variant pins, low-badge still uses the shared COLOR_BACKGROUND.
  const rows = structuredClone(LIBRARY_ROWS);
  const art = artFromShow(fixtureShow(rows, LIBRARY_FIXTURES));
  for (const name of ["full-badge", "high-badge", "medium-badge"]) {
    const row = rows.wifi.variants.find((entry) => entry.name === name);
    row.mappings = { ...(row.mappings ?? {}), COLOR_INVERSE_PRIMARY: "inverse_primary" };
    art.wifi[name].svg = art.wifi[name].svg.replaceAll(
      "{{COLOR_BACKGROUND}}",
      "{{COLOR_INVERSE_PRIMARY}}",
    );
  }
  const workbench = new Workbench({
    corpus: buildCorpus(rows, art),
    layout: SLOTS,
    palette: FALLBACK_PALETTE,
  });
  check(
    "the drifted drawings render the wrong role before the fix",
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.inverse_primary),
    true,
  );
  const choice = workbench.colorTokenChoice(
    "wifi",
    "low-badge",
    "dark-glass",
    "badge",
    "surface_container_high",
    { scope: "style", shapeId: 1 },
  );
  check("style apply keeps the shared token and drops the dead pin", choice, {
    token: "COLOR_BACKGROUND",
    pin: false,
  });
  const driftedChoice = workbench.colorTokenChoice(
    "wifi",
    "full-badge",
    "dark-glass",
    "badge",
    "surface_container_high",
    { scope: "style", shapeId: 1 },
  );
  check("viewing a drifted drawing still canonicalizes to the shared token", driftedChoice, {
    token: "COLOR_BACKGROUND",
    pin: false,
  });
  const result = workbench.addPlaceholder({
    group: "wifi",
    variant: "low-badge",
    shapeId: 1,
    token: choice.token,
    role: "surface_container_high",
    pin: choice.pin,
    scope: "style",
    style: "badge",
  });
  check("style apply normalizes the divergent drawings", [result.ok, result.drawings, result.svgWrites], [
    true,
    4,
    3,
  ]);
  const writes = workbench.writeInstructions();
  check(
    "only the drifted drawings get a template write",
    writes.filter((write) => write.kind === "placeholder").map((write) => write.variant).sort(),
    ["full-badge", "high-badge", "medium-badge"],
  );
  check(
    "the old drifted variant pins are removed",
    writes.filter((write) => write.kind === "pinUnset").map((write) => [write.variant, write.token]).sort(),
    [
      ["full-badge", "COLOR_INVERSE_PRIMARY"],
      ["high-badge", "COLOR_INVERSE_PRIMARY"],
      ["medium-badge", "COLOR_INVERSE_PRIMARY"],
    ],
  );
  check(
    "the dead style pin is not written",
    writes.filter((write) => write.kind === "stylePin"),
    [],
  );
  check(
    "all four badge drawings render the role after the fix",
    ["full-badge", "high-badge", "medium-badge", "low-badge"].every((name) =>
      workbench.render("wifi", name, "dark-glass").includes(FALLBACK_PALETTE.surface_container_high),
    ),
    true,
  );
  check(
    "all four drawings share the normalized token",
    ["full-badge", "high-badge", "medium-badge", "low-badge"].every((name) => {
      const tokens = tokenList(workbench.artFor("wifi", name, "dark-glass"));
      return tokens.includes("COLOR_BACKGROUND") && !tokens.includes("COLOR_INVERSE_PRIMARY");
    }),
    true,
  );
}
{
  const rows = structuredClone(LIBRARY_ROWS);
  const workbench = new Workbench({
    corpus: buildCorpus(rows, artFromShow(fixtureShow(rows, LIBRARY_FIXTURES))),
    layout: SLOTS,
    palette: FALLBACK_PALETTE,
  });
  const choice = workbench.colorTokenChoice(
    "wifi",
    "low-badge",
    "dark-glass",
    "badge",
    "primary",
    { scope: "style", shapeId: 1 },
  );
  check("a new style role canonicalizes to a hidden token", choice, {
    token: "COLOR_PRIMARY",
    pin: true,
  });
  let result = workbench.addPlaceholder({
    group: "wifi",
    variant: "low-badge",
    shapeId: 1,
    token: choice.token,
    role: "primary",
    pin: choice.pin,
    scope: "style",
    style: "badge",
  });
  check("style color normalizes all four drawings", [result.ok, result.drawings, result.svgWrites], [
    true,
    4,
    4,
  ]);
  let writes = workbench.writeInstructions();
  check("the first style color writes one style rule", writes.filter((write) => write.kind === "stylePin"), [
    { kind: "stylePin", group: "wifi", style: "badge", token: "COLOR_PRIMARY", value: "primary" },
  ]);
  check(
    "all four badge drawings render the new role",
    ["full-badge", "high-badge", "medium-badge", "low-badge"].every((name) =>
      workbench.render("wifi", name, "dark-glass").includes(FALLBACK_PALETTE.primary),
    ),
    true,
  );
  const saved = await workbench.save({ async apply() {} });
  check("the style color save commits", saved.ok, true);
  const reChoice = workbench.colorTokenChoice(
    "wifi",
    "low-badge",
    "dark-glass",
    "badge",
    "error",
    { scope: "style", shapeId: 1 },
  );
  check("re-coloring reuses the style-pinned token", reChoice, {
    token: "COLOR_PRIMARY",
    pin: true,
  });
  result = workbench.addPlaceholder({
    group: "wifi",
    variant: "low-badge",
    shapeId: 1,
    token: reChoice.token,
    role: "error",
    pin: reChoice.pin,
    scope: "style",
    style: "badge",
  });
  writes = workbench.writeInstructions();
  check("re-applying a color rewrites zero templates", [result.ok, result.svgWrites, writes], [
    true,
    0,
    [{ kind: "stylePin", group: "wifi", style: "badge", token: "COLOR_PRIMARY", value: "error" }],
  ]);
  check(
    "the rule edit renders the new role",
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error),
    true,
  );
}
{
  const rows = structuredClone(ROWS);
  rows.network.styleMappings = { default: { OPACITY_ARC_4: "0.75" } };
  const workbench = new Workbench({
    corpus: buildCorpus(rows, artFromShow(fixtureShow(rows))),
    layout: SLOTS,
  });
  check(
    "removeStylePin stages the style unset",
    [workbench.removeStylePin("network", "default", "OPACITY_ARC_4"), workbench.writeInstructions()],
    [true, [{ kind: "stylePinUnset", group: "network", style: "default", token: "OPACITY_ARC_4" }]],
  );
  const field = workbench
    .tokenFields("network", "wifi-low-default", "wallpaper", "default")
    .find((entry) => entry.token === "OPACITY_ARC_4");
  check("removing a style pin reveals the group value", [field?.value, field?.origin], ["1", "group default"]);
  check("removeStylePin refuses an undeclared style", workbench.removeStylePin("network", "ghost", "OPACITY_ARC_4"), false);
}
{
  const rows = structuredClone(LIBRARY_ROWS);
  rows.wifi.styleMappings = { badge: { COLOR_BACKGROUND: "primary" } };
  const workbench = new Workbench({
    corpus: buildCorpus(rows, artFromShow(fixtureShow(rows, LIBRARY_FIXTURES))),
    layout: SLOTS,
    palette: FALLBACK_PALETTE,
  });
  check(
    "a style pin overrides the group value",
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
    true,
  );
  const choice = workbench.colorTokenChoice(
    "wifi",
    "low-badge",
    "dark-glass",
    "badge",
    "surface_container_high",
    { scope: "style", shapeId: 1 },
  );
  const result = workbench.addPlaceholder({
    group: "wifi",
    variant: "low-badge",
    shapeId: 1,
    token: choice.token,
    role: "surface_container_high",
    pin: choice.pin,
    scope: "style",
    style: "badge",
  });
  check("reverting to the inherited value drops the dead style pin", [result.ok, result.svgWrites, workbench.writeInstructions()], [
    true,
    0,
    [{ kind: "stylePinUnset", group: "wifi", style: "badge", token: "COLOR_BACKGROUND" }],
  ]);
  await workbench.save({ async apply() {} });
  check("an emptied style map is removed", workbench.group("wifi")?.styleMappings?.badge, undefined);
  check(
    "the group value renders again",
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.surface_container_high),
    true,
  );
}
{
  const rows = structuredClone(LIBRARY_ROWS);
  const workbench = new Workbench({
    corpus: buildCorpus(rows, artFromShow(fixtureShow(rows, LIBRARY_FIXTURES))),
    layout: SLOTS,
    palette: FALLBACK_PALETTE,
  });
  const choice = workbench.opacityTokenChoice(
    "wifi",
    "full-badge",
    "dark-glass",
    "badge",
    2,
    "fill-opacity",
    "0.75",
    { scope: "style" },
  );
  check("opacity style apply reuses the arc token", choice, { token: "OPACITY_ARC_1", pin: true });
  const result = workbench.addPlaceholder({
    group: "wifi",
    variant: "full-badge",
    shapeId: 2,
    token: choice.token,
    attr: "fill-opacity",
    value: "0.75",
    pin: choice.pin,
    scope: "style",
    style: "badge",
  });
  check("opacity style apply writes one rule and no template", [result.ok, result.svgWrites, workbench.writeInstructions()], [
    true,
    0,
    [{ kind: "stylePin", group: "wifi", style: "badge", token: "OPACITY_ARC_1", value: "0.75" }],
  ]);
  check(
    "the style opacity reaches the full drawing",
    workbench.render("wifi", "full-badge", "dark-glass").includes('fill-opacity="0.75"'),
    true,
  );
  check(
    "the variant opacity exception still wins",
    workbench.render("wifi", "high-badge", "dark-glass").includes('fill-opacity="0.5"'),
    true,
  );
}
{
  const workbench = new Workbench({
    corpus: LIBRARY_CORPUS,
    layout: SLOTS,
    palette: FALLBACK_PALETTE,
  });
  const reserved = workbench.addPlaceholder({
    group: "wifi",
    variant: "full-badge",
    shapeId: 1,
    token: "COLOR_FOREGROUND",
    role: "primary",
    pin: true,
    scope: "style",
    style: "badge",
  });
  check("reserved ink refuses a style role pin", [reserved.ok, /automatic surface ink/.test(reserved.reason ?? "")], [
    false,
    true,
  ]);
  check(
    "style staging refuses reserved ink",
    workbench.stageScopedTokens("wifi", "full-badge", "badge", {
      COLOR_FOREGROUND: { value: "primary", scope: "style" },
    }),
    false,
  );
}
{
  const rows = structuredClone(LIBRARY_ROWS);
  const art = artFromShow(fixtureShow(rows, LIBRARY_FIXTURES));
  art.wifi["high-badge"].svg = art.wifi["high-badge"].svg.replace(/<circle[^>]*\/>\s*/, "");
  const workbench = new Workbench({
    corpus: buildCorpus(rows, art),
    layout: SLOTS,
    palette: FALLBACK_PALETTE,
  });
  const failed = workbench.addPlaceholder({
    group: "wifi",
    variant: "low-badge",
    shapeId: 1,
    token: "COLOR_PRIMARY",
    role: "primary",
    pin: true,
    scope: "style",
    style: "badge",
  });
  check("an un-normalizable drawing fails loudly", [failed.ok, /cannot normalize/.test(failed.reason ?? "")], [
    false,
    true,
  ]);
  check("a failed style apply stages nothing", [workbench.stagedCount(), workbench.writeInstructions()], [
    0,
    [],
  ]);
  let both = null;
  try {
    mappingSetArgv({
      iconsYaml: "/tmp/i.yaml",
      group: "wifi",
      variant: "full",
      style: "badge",
      placeholder: "COLOR_PRIMARY",
      token: "primary",
    });
  } catch (error) {
    both = error;
  }
  check("mapping argv refuses both --variant and --style", both instanceof Error, true);
}

// ---- style rule Remove undoes the style apply (BUG-011) ------------------
const badgeNames = ["full-badge", "high-badge", "medium-badge", "low-badge"];
const badgeBench = (rows = LIBRARY_ROWS) =>
  new Workbench({
    corpus: buildCorpus(structuredClone(rows), artFromShow(fixtureShow(structuredClone(rows), LIBRARY_FIXTURES))),
    layout: SLOTS,
    palette: FALLBACK_PALETTE,
  });
const applyBadgeStyleColor = (workbench, color, variant = "low-badge", shapeId = 1) => {
  const choice = workbench.colorTokenChoice("wifi", variant, "dark-glass", "badge", color, {
    scope: "style",
    shapeId,
  });
  return {
    choice,
    result: workbench.addPlaceholder({
      group: "wifi",
      variant,
      shapeId,
      token: choice.token,
      role: color,
      pin: choice.pin,
      scope: "style",
      style: "badge",
    }),
  };
};
{
  const workbench = badgeBench();
  const pre = {
    plan: JSON.stringify(workbench.writeInstructions()),
    ops: JSON.stringify(workbench.ops()),
    count: workbench.stagedCount(),
    arts: Object.fromEntries(badgeNames.map((name) => [name, workbench.artFor("wifi", name, "dark-glass")])),
    renders: Object.fromEntries(badgeNames.map((name) => [name, workbench.render("wifi", name, "dark-glass")])),
  };
  const applied = applyBadgeStyleColor(workbench, "primary");
  check("style remove setup normalizes all drawings and writes one rule", [
    applied.result.ok,
    applied.result.svgWrites,
    workbench.styleMappingsOf("wifi", "badge").length,
  ], [true, 4, 1]);
  const removed = workbench.removeStylePinResult("wifi", "badge", applied.choice.token);
  check("Removing a style rule undoes the style apply", removed, { ok: true, restored: true });
  check("Remove restores the exact pre-apply template bytes", badgeNames.map((name) => workbench.artFor("wifi", name, "dark-glass")), badgeNames.map((name) => pre.arts[name]));
  check("Remove restores the exact pre-apply render and no unresolved hatch", [
    badgeNames.every((name) => workbench.render("wifi", name, "dark-glass") === pre.renders[name]),
    badgeNames.every((name) => !workbench.render("wifi", name, "dark-glass").includes("icme-unresolved")),
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.surface_container_high),
  ], [true, true, true]);
  check("Remove restores the exact pre-apply write plan and ops", [
    JSON.stringify(workbench.writeInstructions()),
    JSON.stringify(workbench.ops()),
    workbench.stagedCount(),
    workbench.styleMappingsOf("wifi", "badge"),
  ], [pre.plan, pre.ops, pre.count, []]);
  check("a repeated Remove is a safe no-op", workbench.removeStylePinResult("wifi", "badge", applied.choice.token), {
    ok: false,
    reason: "no style rule to remove",
  });
  check("the restored op count stays zero", workbench.stagedCount(), 0);
}
{
  // A later edit to another shape (its own placeholder rewrite + pin) survives
  // the style-rule removal.
  const workbench = badgeBench();
  const preArts = Object.fromEntries(badgeNames.map((name) => [name, workbench.artFor("wifi", name, "dark-glass")]));
  const applied = applyBadgeStyleColor(workbench, "primary");
  const later = workbench.addPlaceholder({
    group: "wifi",
    variant: "low-badge",
    shapeId: 2,
    token: "OPACITY_DIM",
    attr: "fill-opacity",
    value: "0.3",
    pin: true,
  });
  check("a later drawing-scope edit stages", later.ok, true);
  const removed = workbench.removeStylePinResult("wifi", "badge", applied.choice.token);
  const writes = workbench.writeInstructions();
  check("Remove keeps a later unrelated staged rewrite", [
    removed,
    writes.some((write) => write.kind === "placeholder" && write.variant === "low-badge" && write.token === "OPACITY_DIM"),
    writes.some((write) => write.kind === "pin" && write.token === "OPACITY_DIM" && write.value === "0.3"),
    writes.some((write) => write.kind === "stylePin" || write.kind === "stylePinUnset" || write.token === "COLOR_PRIMARY"),
  ], [{ ok: true, restored: true }, true, true, false]);
  check("the later edit's art survives on the restored prior template", [
    workbench.artFor("wifi", "low-badge", "dark-glass").includes('fill="{{COLOR_BACKGROUND}}"'),
    workbench.artFor("wifi", "low-badge", "dark-glass").includes('fill-opacity="{{OPACITY_DIM}}"'),
    workbench.artFor("wifi", "full-badge", "dark-glass") === preArts["full-badge"],
    workbench.render("wifi", "low-badge", "dark-glass").includes(FALLBACK_PALETTE.surface_container_high),
    workbench.render("wifi", "low-badge", "dark-glass").includes('fill-opacity="0.3"'),
  ], [true, true, true, true, true]);
}
{
  // A later style rule for another token survives too.
  const workbench = badgeBench();
  const applied = applyBadgeStyleColor(workbench, "primary");
  const choice = workbench.opacityTokenChoice(
    "wifi",
    "low-badge",
    "dark-glass",
    "badge",
    2,
    "fill-opacity",
    "0.4",
    { scope: "style" },
  );
  const later = workbench.addPlaceholder({
    group: "wifi",
    variant: "low-badge",
    shapeId: 2,
    token: choice.token,
    attr: "fill-opacity",
    value: "0.4",
    pin: true,
    scope: "style",
    style: "badge",
  });
  const removed = workbench.removeStylePinResult("wifi", "badge", applied.choice.token);
  const rules = workbench.styleMappingsOf("wifi", "badge");
  check("Remove keeps another style rule made later", [
    later.ok,
    removed,
    rules.map((rule) => [rule.token, rule.value]),
    workbench.writeInstructions().filter((write) => write.kind === "stylePin").map((write) => [write.token, write.value]),
    workbench.writeInstructions().filter((write) => write.kind === "stylePinUnset"),
  ], [
    true,
    { ok: true, restored: true },
    [[choice.token, "0.4"]],
    [[choice.token, "0.4"]],
    [],
  ]);
  check(
    "the restored color still renders while the later rule stays",
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.surface_container_high) &&
      workbench.render("wifi", "full-badge", "dark-glass").includes('fill-opacity="0.4"'),
    true,
  );
}
{
  // A prior drawing-scope staging before the style apply keeps its spec/op.
  const workbench = badgeBench();
  workbench.addPlaceholder({
    group: "wifi",
    variant: "low-badge",
    shapeId: 2,
    token: "OPACITY_DIM",
    attr: "fill-opacity",
    value: "0.3",
    pin: true,
  });
  const pre = {
    plan: JSON.stringify(workbench.writeInstructions()),
    ops: JSON.stringify(workbench.ops()),
    arts: Object.fromEntries(badgeNames.map((name) => [name, workbench.artFor("wifi", name, "dark-glass")])),
  };
  const applied = applyBadgeStyleColor(workbench, "primary");
  const removed = workbench.removeStylePinResult("wifi", "badge", applied.choice.token);
  check("Remove restores prior staging verbatim", [
    removed,
    JSON.stringify(workbench.writeInstructions()),
    JSON.stringify(workbench.ops()),
    badgeNames.every((name) => workbench.artFor("wifi", name, "dark-glass") === pre.arts[name]),
  ], [{ ok: true, restored: true }, pre.plan, pre.ops, true]);
}
{
  // Repeated apply-change on the same token keeps the original pre-rule undo.
  const workbench = badgeBench();
  const pre = {
    plan: JSON.stringify(workbench.writeInstructions()),
    arts: Object.fromEntries(badgeNames.map((name) => [name, workbench.artFor("wifi", name, "dark-glass")])),
  };
  const first = applyBadgeStyleColor(workbench, "primary");
  const second = applyBadgeStyleColor(workbench, "error");
  check("a repeated style color edits the same rule with zero rewrites", [
    first.choice.token,
    second.choice.token,
    second.result.svgWrites,
    workbench.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
  ], [
    first.choice.token,
    first.choice.token,
    0,
    [[first.choice.token, "error"]],
  ]);
  const removed = workbench.removeStylePinResult("wifi", "badge", first.choice.token);
  check("Remove after a repeated apply-change restores the original pre-rule state", [
    removed,
    JSON.stringify(workbench.writeInstructions()),
    badgeNames.every((name) => workbench.artFor("wifi", name, "dark-glass") === pre.arts[name]),
    workbench.styleMappingsOf("wifi", "badge"),
  ], [{ ok: true, restored: true }, pre.plan, true, []]);
}
{
  // A rule that already existed on disk keeps its prior value on Remove after
  // an in-session color change (documented undo-to-prior choice).
  const rows = structuredClone(LIBRARY_ROWS);
  rows.wifi.styleMappings = { badge: { COLOR_BACKGROUND: "primary" } };
  const workbench = badgeBench(rows);
  const applied = applyBadgeStyleColor(workbench, "error");
  check("changing a disk style rule stages one style pin", [
    applied.result.ok,
    applied.result.svgWrites,
    workbench.writeInstructions(),
  ], [
    true,
    0,
    [{ kind: "stylePin", group: "wifi", style: "badge", token: "COLOR_BACKGROUND", value: "error" }],
  ]);
  const removed = workbench.removeStylePinResult("wifi", "badge", applied.choice.token);
  check("Remove undoes the change back to the prior disk rule", [
    removed,
    workbench.writeInstructions(),
    workbench.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
  ], [
    { ok: true, restored: true },
    [],
    [["COLOR_BACKGROUND", "primary"]],
    true,
  ]);
}
{
  // A literal paint color normalized by the style apply returns to its exact
  // prior value on Remove (no corruption, not a placeholder left behind).
  const rows = structuredClone(LIBRARY_ROWS);
  const art = artFromShow(fixtureShow(rows, LIBRARY_FIXTURES));
  art.wifi["full-badge"].svg = art.wifi["full-badge"].svg.replace(
    'fill="{{COLOR_BACKGROUND}}"',
    'fill="#123456"',
  );
  const workbench = new Workbench({
    corpus: buildCorpus(rows, art),
    layout: SLOTS,
    palette: FALLBACK_PALETTE,
  });
  const preArt = workbench.artFor("wifi", "full-badge", "dark-glass");
  const prePlan = JSON.stringify(workbench.writeInstructions());
  const applied = applyBadgeStyleColor(workbench, "primary");
  check("style apply normalizes a literal paint", applied.result.ok && applied.result.svgWrites === 4 && !workbench.artFor("wifi", "full-badge", "dark-glass").includes("#123456"), true);
  const removed = workbench.removeStylePinResult("wifi", "badge", applied.choice.token);
  check("Remove restores the previous literal paint exactly", [
    removed,
    workbench.artFor("wifi", "full-badge", "dark-glass") === preArt,
    workbench.artFor("wifi", "full-badge", "dark-glass").includes('fill="#123456"'),
    JSON.stringify(workbench.writeInstructions()) === prePlan,
  ], [{ ok: true, restored: true }, true, true, true]);
}
{
  // Opacity style apply normalizing old tokens/pins undoes the same way.
  const rows = structuredClone(LIBRARY_ROWS);
  const art = artFromShow(fixtureShow(rows, LIBRARY_FIXTURES));
  const full = rows.wifi.variants.find((entry) => entry.name === "full-badge");
  full.mappings = { ...(full.mappings ?? {}), OPACITY_LEGACY: "0.5" };
  art.wifi["full-badge"].svg = art.wifi["full-badge"].svg.replace(
    'fill-opacity="{{OPACITY_ARC_1}}"',
    'fill-opacity="{{OPACITY_LEGACY}}"',
  );
  art.wifi["medium-badge"].svg = art.wifi["medium-badge"].svg.replace(
    'fill-opacity="{{OPACITY_ARC_1}}"',
    'fill-opacity="0.25"',
  );
  const workbench = new Workbench({
    corpus: buildCorpus(rows, art),
    layout: SLOTS,
    palette: FALLBACK_PALETTE,
  });
  const pre = {
    plan: JSON.stringify(workbench.writeInstructions()),
    arts: Object.fromEntries(badgeNames.map((name) => [name, workbench.artFor("wifi", name, "dark-glass")])),
  };
  const choice = workbench.opacityTokenChoice(
    "wifi",
    "low-badge",
    "dark-glass",
    "badge",
    2,
    "fill-opacity",
    "0.75",
    { scope: "style" },
  );
  const result = workbench.addPlaceholder({
    group: "wifi",
    variant: "low-badge",
    shapeId: 2,
    token: choice.token,
    attr: "fill-opacity",
    value: "0.75",
    pin: choice.pin,
    scope: "style",
    style: "badge",
  });
  check("opacity style apply normalizes the old token, literal and pin", [
    result.ok,
    workbench.writeInstructions().filter((write) => write.kind === "placeholder").map((write) => write.variant).sort(),
    workbench.writeInstructions().filter((write) => write.kind === "pinUnset").map((write) => [write.variant, write.token]),
  ], [true, ["full-badge", "medium-badge"], [["full-badge", "OPACITY_LEGACY"]]]);
  const removed = workbench.removeStylePinResult("wifi", "badge", choice.token);
  check("Remove undoes an opacity style apply exactly", [
    removed,
    JSON.stringify(workbench.writeInstructions()),
    badgeNames.every((name) => workbench.artFor("wifi", name, "dark-glass") === pre.arts[name]),
    workbench.styleMappingsOf("wifi", "badge"),
    workbench.render("wifi", "full-badge", "dark-glass").includes('fill-opacity="0.5"'),
    workbench.render("wifi", "medium-badge", "dark-glass").includes('fill-opacity="0.25"'),
  ], [{ ok: true, restored: true }, pre.plan, true, [], true, true]);
}
{
  // A new opacity attribute added across the style (stroke-opacity) is removed.
  const workbench = badgeBench();
  const pre = {
    plan: JSON.stringify(workbench.writeInstructions()),
    arts: Object.fromEntries(badgeNames.map((name) => [name, workbench.artFor("wifi", name, "dark-glass")])),
  };
  const choice = workbench.opacityTokenChoice(
    "wifi",
    "low-badge",
    "dark-glass",
    "badge",
    2,
    "stroke-opacity",
    "0.4",
    { scope: "style" },
  );
  const result = workbench.addPlaceholder({
    group: "wifi",
    variant: "low-badge",
    shapeId: 2,
    token: choice.token,
    attr: "stroke-opacity",
    value: "0.4",
    pin: true,
    scope: "style",
    style: "badge",
  });
  const removed = workbench.removeStylePinResult("wifi", "badge", choice.token);
  check("Remove undoes an opacity style apply that added an attribute", [
    result.ok,
    result.svgWrites,
    removed,
    JSON.stringify(workbench.writeInstructions()),
    badgeNames.every((name) => workbench.artFor("wifi", name, "dark-glass") === pre.arts[name]),
    workbench.styleMappingsOf("wifi", "badge"),
  ], [
    true,
    4,
    { ok: true, restored: true },
    pre.plan,
    true,
    [],
  ]);
}
{
  // A saved rule has no undo record and the generated token has no fallback:
  // removal refuses safely instead of leaving the drawing unresolved.
  const workbench = badgeBench();
  const applied = applyBadgeStyleColor(workbench, "primary");
  const saved = await workbench.save({ async apply() {} });
  check("saved style color commits and clears staging", [
    saved.ok,
    workbench.writeInstructions(),
    workbench.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
  ], [true, [], [[applied.choice.token, "primary"]]]);
  const beforeRender = workbench.render("wifi", "full-badge", "dark-glass");
  const refused = workbench.removeStylePinResult("wifi", "badge", applied.choice.token);
  check("removing a saved rule with no fallback refuses safely", [
    refused,
    workbench.writeInstructions(),
    workbench.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
    workbench.render("wifi", "full-badge", "dark-glass") === beforeRender,
    beforeRender.includes(FALLBACK_PALETTE.primary) && !beforeRender.includes("icme-unresolved"),
  ], [
    { ok: false, reason: STYLE_RULE_NO_FALLBACK },
    [],
    [[applied.choice.token, "primary"]],
    true,
    true,
  ]);
  check("the refusal repeats without mutating staging", workbench.removeStylePinResult("wifi", "badge", applied.choice.token), {
    ok: false,
    reason: STYLE_RULE_NO_FALLBACK,
  });
}
{
  // A saved/loaded rule with a lower group fallback still unsets plainly.
  const rows = structuredClone(ROWS);
  rows.network.styleMappings = { default: { OPACITY_ARC_4: "0.75" } };
  const workbench = new Workbench({
    corpus: buildCorpus(rows, artFromShow(fixtureShow(rows))),
    layout: SLOTS,
  });
  const removed = workbench.removeStylePinResult("network", "default", "OPACITY_ARC_4");
  const rendered = workbench.render("network", "wifi-low-default", "wallpaper");
  check("removing a saved rule with a fallback stages the plain unset", [
    removed,
    workbench.writeInstructions(),
    !rendered.includes("icme-unresolved") && rendered.includes('fill-opacity="1"'),
  ], [
    { ok: true, restored: false },
    [{ kind: "stylePinUnset", group: "network", style: "default", token: "OPACITY_ARC_4" }],
    true,
  ]);
}
{
  check(
    "style Remove copy reports restored and safe-removal status",
    [
      styleRuleRemovedStatus("badge", "Background · surface_container_high", true),
      styleRuleRemovedStatus("badge", "Background · surface_container_high", false),
      STYLE_RULE_NO_FALLBACK,
    ],
    [
      "Removed Background · surface_container_high from the badge style — the drawing is back to its previous color.",
      "Removed Background · surface_container_high from the badge style.",
      "Cannot remove this style color because the drawing has no fallback color.",
    ],
  );
}

// ---- drawing-scope staging preserves the style layer (BUG-014) -----------
{
  // Single shape, same token: the variant pin overrides the style rule for
  // this drawing only; the staged style rule stays in the card and plan.
  const workbench = badgeBench();
  const applied = applyBadgeStyleColor(workbench, "primary");
  const token = applied.choice.token;
  const preRules = workbench.styleMappingsOf("wifi", "badge");
  check("style rule is staged before the drawing override", preRules, [
    { token, value: "primary", family: "color" },
  ]);
  const override = workbench.addPlaceholder({
    group: "wifi",
    variant: "full-badge",
    shapeId: 1,
    token,
    role: "error",
    pin: true,
  });
  check("drawing override stages on the full-badge row", override.ok, true);
  check("drawing override keeps the staged style rule", workbench.styleMappingsOf("wifi", "badge"), preRules);
  const writes = workbench.writeInstructions();
  check(
    "drawing override plan keeps both the variant pin and the stylePin",
    writes.filter((write) => write.kind === "pin" || write.kind === "stylePin"),
    [
      { kind: "pin", group: "wifi", variant: "full-badge", token, value: "error" },
      { kind: "stylePin", group: "wifi", style: "badge", token, value: "primary" },
    ],
  );
  check(
    "drawing override ops keep the stylePin op",
    workbench.ops().some((op) => op.kind === "stylePin" && op.style === "badge" && op.token === token),
    true,
  );
  check(
    "variant override wins only for that drawing in preview/render",
    [
      workbench.envFull("wifi", "full-badge", "dark-glass")[token],
      workbench.envFull("wifi", "high-badge", "dark-glass")[token],
      workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error),
      workbench.render("wifi", "high-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
      workbench.render("wifi", "medium-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
      workbench.render("wifi", "low-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
    ],
    ["error", "primary", true, true, true, true],
  );
  const fullField = workbench
    .tokenFields("wifi", "full-badge", "dark-glass", "badge")
    .find((field) => field.token === token);
  const highField = workbench
    .tokenFields("wifi", "high-badge", "dark-glass", "badge")
    .find((field) => field.token === token);
  check("drawing override field reports drawing scope", [fullField?.value, fullField?.origin, fullField?.scope], [
    "error",
    "staged",
    "drawing",
  ]);
  check("other drawings still report the staged style pin", [highField?.value, highField?.origin, highField?.scope], [
    "primary",
    "style pin (staged)",
    "style",
  ]);
}
{
  // Same token/role at drawing scope (pin false) is a no-op override: the
  // style rule stays staged and rendering is unchanged.
  const workbench = badgeBench();
  const applied = applyBadgeStyleColor(workbench, "primary");
  const token = applied.choice.token;
  const choice = workbench.colorTokenChoice("wifi", "full-badge", "dark-glass", "badge", "primary");
  check("same role resolves to the existing style-pinned token without a pin", choice, { token, pin: false });
  const result = workbench.addPlaceholder({
    group: "wifi",
    variant: "full-badge",
    shapeId: 1,
    token: choice.token,
    role: "primary",
    pin: choice.pin,
  });
  const writes = workbench.writeInstructions();
  check("same token/role drawing apply keeps the card and stylePin", [
    result.ok,
    workbench.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
    writes.some((write) => write.kind === "stylePin" && write.token === token && write.value === "primary"),
    writes.some((write) => write.kind === "pin" && write.token === token),
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
    workbench.render("wifi", "high-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
  ], [true, [[token, "primary"]], true, false, true, true]);
}
{
  // Different role at drawing scope resolves a separate token: the style rule
  // stays staged and the drawing's own token/role applies to that drawing only.
  const workbench = badgeBench();
  const applied = applyBadgeStyleColor(workbench, "primary");
  const token = applied.choice.token;
  const choice = workbench.colorTokenChoice("wifi", "full-badge", "dark-glass", "badge", "error");
  check("a different drawing role generates its own token", choice, { token: "COLOR_ERROR", pin: true });
  const result = workbench.addPlaceholder({
    group: "wifi",
    variant: "full-badge",
    shapeId: 1,
    token: choice.token,
    role: "error",
    pin: choice.pin,
  });
  const writes = workbench.writeInstructions();
  check("different token/role drawing apply keeps the style rule", [
    result.ok,
    workbench.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
    writes.filter((write) => write.kind === "pin" || write.kind === "stylePin"),
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error),
    workbench.render("wifi", "high-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
  ], [
    true,
    [[token, "primary"]],
    [
      { kind: "pin", group: "wifi", variant: "full-badge", token: "COLOR_ERROR", value: "error" },
      { kind: "stylePin", group: "wifi", style: "badge", token, value: "primary" },
    ],
    true,
    true,
  ]);
}
{
  // Select whole drawing (shapeId null) at drawing scope keeps the style rule.
  const workbench = badgeBench();
  const applied = applyBadgeStyleColor(workbench, "primary");
  const token = applied.choice.token;
  const result = workbench.addPlaceholder({
    group: "wifi",
    variant: "full-badge",
    shapeId: null,
    token,
    role: "error",
    pin: true,
  });
  const writes = workbench.writeInstructions();
  check("whole-drawing color override keeps the style rule", [
    result.ok,
    workbench.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
    writes.filter((write) => write.kind === "pin" || write.kind === "stylePin"),
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error),
    workbench.render("wifi", "high-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
  ], [
    true,
    [[token, "primary"]],
    [
      { kind: "pin", group: "wifi", variant: "full-badge", token, value: "error" },
      { kind: "stylePin", group: "wifi", style: "badge", token, value: "primary" },
    ],
    true,
    true,
  ]);
}
{
  // Drawing-scope opacity via stageScopedTokens (live opacity path) keeps the
  // style opacity rule; the variant override wins for that drawing only.
  const workbench = badgeBench();
  check(
    "style opacity rule stages first",
    workbench.stageScopedTokens("wifi", "low-badge", "badge", {
      OPACITY_ARC_4: { value: "0.75", scope: "style" },
    }),
    true,
  );
  check(
    "drawing opacity override keeps the staged style rule",
    workbench.stageScopedTokens("wifi", "full-badge", "badge", {
      OPACITY_ARC_4: { value: "0.4", scope: "drawing" },
    }),
    true,
  );
  const writes = workbench.writeInstructions();
  check("drawing opacity override plan keeps pin + stylePin", [
    workbench.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
    writes.filter((write) => write.kind === "pin" || write.kind === "stylePin"),
  ], [
    [["OPACITY_ARC_4", "0.75"]],
    [
      { kind: "pin", group: "wifi", variant: "full-badge", token: "OPACITY_ARC_4", value: "0.4" },
      { kind: "stylePin", group: "wifi", style: "badge", token: "OPACITY_ARC_4", value: "0.75" },
    ],
  ]);
  check("drawing opacity override renders that drawing and style elsewhere", [
    workbench.render("wifi", "full-badge", "dark-glass").includes('fill-opacity="0.4"'),
    workbench.render("wifi", "high-badge", "dark-glass").includes('fill-opacity="0.75"'),
    workbench.render("wifi", "low-badge", "dark-glass").includes('fill-opacity="0.75"'),
    workbench.envFull("wifi", "full-badge", "dark-glass").OPACITY_ARC_4,
    workbench.envFull("wifi", "high-badge", "dark-glass").OPACITY_ARC_4,
  ], [true, true, true, "0.4", "0.75"]);
}
{
  // Whole-drawing opacity insertion on the style token keeps the style rule.
  const workbench = badgeBench();
  workbench.stageScopedTokens("wifi", "low-badge", "badge", {
    OPACITY_ARC_4: { value: "0.75", scope: "style" },
  });
  const result = workbench.addPlaceholder({
    group: "wifi",
    variant: "full-badge",
    shapeId: null,
    token: "OPACITY_ARC_4",
    attr: "fill-opacity",
    value: "0.25",
    pin: true,
  });
  const writes = workbench.writeInstructions();
  check("whole-drawing opacity insertion keeps the style rule", [
    result.ok,
    workbench.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
    writes.filter((write) => write.kind === "pin" || write.kind === "stylePin"),
    workbench.render("wifi", "full-badge", "dark-glass").includes('fill-opacity="0.25"'),
    workbench.render("wifi", "high-badge", "dark-glass").includes('fill-opacity="0.75"'),
  ], [
    true,
    [["OPACITY_ARC_4", "0.75"]],
    [
      { kind: "pin", group: "wifi", variant: "full-badge", token: "OPACITY_ARC_4", value: "0.25" },
      { kind: "stylePin", group: "wifi", style: "badge", token: "OPACITY_ARC_4", value: "0.75" },
    ],
    true,
    true,
  ]);
}
{
  // A staged style unset is a separate layer value and is not wiped by a
  // drawing override on the same token.
  const rows = structuredClone(LIBRARY_ROWS);
  rows.wifi.styleMappings = { badge: { COLOR_BACKGROUND: "primary" } };
  const workbench = badgeBench(rows);
  check(
    "style computed unset stages over the disk rule",
    workbench.stageScopedTokens("wifi", "low-badge", "badge", {
      COLOR_BACKGROUND: { value: "", scope: "style" },
    }),
    true,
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
  check("drawing override keeps the staged style unset", [
    workbench.styleMappingsOf("wifi", "badge"),
    writes.filter((write) => write.kind === "pin" || write.kind === "stylePinUnset"),
    writes.some((write) => write.kind === "stylePin"),
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error),
  ], [
    [],
    [
      { kind: "pin", group: "wifi", variant: "full-badge", token: "COLOR_BACKGROUND", value: "error" },
      { kind: "stylePinUnset", group: "wifi", style: "badge", token: "COLOR_BACKGROUND" },
    ],
    false,
    true,
  ]);
}
{
  // Staged group pins/unsets are distinct from the drawing layer too.
  const workbench = badgeBench();
  workbench.stageScopedTokens("wifi", "low-badge", "badge", {
    COLOR_BACKGROUND: { value: "primary", scope: "group" },
  });
  workbench.addPlaceholder({
    group: "wifi",
    variant: "full-badge",
    shapeId: 1,
    token: "COLOR_BACKGROUND",
    role: "error",
    pin: true,
  });
  let writes = workbench.writeInstructions();
  check("drawing override keeps a staged group pin", [
    writes.filter((write) => write.kind === "pin" || write.kind === "groupPin"),
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error),
    workbench.render("wifi", "high-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
  ], [
    [
      { kind: "pin", group: "wifi", variant: "full-badge", token: "COLOR_BACKGROUND", value: "error" },
      { kind: "groupPin", group: "wifi", token: "COLOR_BACKGROUND", value: "primary" },
    ],
    true,
    true,
  ]);
  const rows = structuredClone(LIBRARY_ROWS);
  rows.wifi.mappings = { ...(rows.wifi.mappings ?? {}), COLOR_BACKGROUND: "primary" };
  const unsetBench = badgeBench(rows);
  unsetBench.stageScopedTokens("wifi", "low-badge", "badge", {
    COLOR_BACKGROUND: { value: "", scope: "group" },
  });
  unsetBench.addPlaceholder({
    group: "wifi",
    variant: "full-badge",
    shapeId: 1,
    token: "COLOR_BACKGROUND",
    role: "error",
    pin: true,
  });
  writes = unsetBench.writeInstructions();
  check("drawing override keeps a staged group unset", [
    writes.filter((write) => write.kind === "pin" || write.kind === "groupPinUnset"),
    unsetBench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error),
  ], [
    [
      { kind: "pin", group: "wifi", variant: "full-badge", token: "COLOR_BACKGROUND", value: "error" },
      { kind: "groupPinUnset", group: "wifi", token: "COLOR_BACKGROUND" },
    ],
    true,
  ]);
}
{
  // On-disk style rule (plus a staged change to it) survives drawing overrides.
  const rows = structuredClone(LIBRARY_ROWS);
  rows.wifi.styleMappings = { badge: { COLOR_BACKGROUND: "primary" } };
  const workbench = badgeBench(rows);
  const applied = applyBadgeStyleColor(workbench, "error");
  check("changing the disk style rule stages the style pin on the same token", [
    applied.result.ok,
    applied.choice.token,
    workbench.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
  ], [true, "COLOR_BACKGROUND", [["COLOR_BACKGROUND", "error"]]]);
  workbench.addPlaceholder({
    group: "wifi",
    variant: "full-badge",
    shapeId: 1,
    token: "COLOR_BACKGROUND",
    role: "surface_container_high",
    pin: true,
  });
  const writes = workbench.writeInstructions();
  check("drawing override keeps the on-disk + staged style rule", [
    workbench.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
    writes.filter((write) => write.kind === "pin" || write.kind === "stylePin"),
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.surface_container_high),
    workbench.render("wifi", "high-badge", "dark-glass").includes(FALLBACK_PALETTE.error),
  ], [
    [["COLOR_BACKGROUND", "error"]],
    [
      { kind: "pin", group: "wifi", variant: "full-badge", token: "COLOR_BACKGROUND", value: "surface_container_high" },
      { kind: "stylePin", group: "wifi", style: "badge", token: "COLOR_BACKGROUND", value: "error" },
    ],
    true,
    true,
  ]);
  const diskOnly = badgeBench(rows);
  diskOnly.addPlaceholder({
    group: "wifi",
    variant: "full-badge",
    shapeId: 1,
    token: "COLOR_BACKGROUND",
    role: "error",
    pin: true,
  });
  check("drawing override keeps an on-disk style rule", [
    diskOnly.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
    diskOnly.render("wifi", "high-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
    diskOnly.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error),
    diskOnly.writeInstructions().some((write) => write.kind === "stylePin" || write.kind === "stylePinUnset"),
  ], [[["COLOR_BACKGROUND", "primary"]], true, true, false]);
}
{
  // Save + reload round trip keeps the style rule and the per-drawing override.
  const workbench = badgeBench();
  const applied = applyBadgeStyleColor(workbench, "primary");
  const token = applied.choice.token;
  workbench.addPlaceholder({
    group: "wifi",
    variant: "full-badge",
    shapeId: 1,
    token,
    role: "error",
    pin: true,
  });
  let captured = null;
  const saved = await workbench.save({
    async apply(plan) {
      captured = plan;
    },
  });
  check("save plan carries both the stylePin and the variant override pin", [
    saved.ok,
    captured?.writes.filter((write) => write.kind === "pin" || write.kind === "stylePin"),
    workbench.stagedCount(),
    workbench.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
  ], [
    true,
    [
      { kind: "pin", group: "wifi", variant: "full-badge", token, value: "error" },
      { kind: "stylePin", group: "wifi", style: "badge", token, value: "primary" },
    ],
    0,
    [[token, "primary"]],
  ]);
  const savedArts = Object.fromEntries(badgeNames.map((name) => [name, workbench.artFor("wifi", name, "dark-glass")]));
  const savedRows = structuredClone(LIBRARY_ROWS);
  savedRows.wifi.styleMappings = { badge: { [token]: "primary" } };
  const fullRow = savedRows.wifi.variants.find((entry) => entry.name === "full-badge");
  fullRow.mappings = { ...(fullRow.mappings ?? {}), [token]: "error" };
  const art = artFromShow(fixtureShow(savedRows, LIBRARY_FIXTURES));
  for (const name of badgeNames) art.wifi[name].svg = savedArts[name];
  const reloaded = new Workbench({
    corpus: buildCorpus(savedRows, art),
    layout: SLOTS,
    palette: FALLBACK_PALETTE,
  });
  const reloadedFull = reloaded
    .tokenFields("wifi", "full-badge", "dark-glass", "badge")
    .find((field) => field.token === token);
  const reloadedHigh = reloaded
    .tokenFields("wifi", "high-badge", "dark-glass", "badge")
    .find((field) => field.token === token);
  check("reload keeps the style rule and the drawing override with 3-layer precedence", [
    reloaded.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
    [reloadedFull?.value, reloadedFull?.origin, reloadedFull?.scope],
    [reloadedHigh?.value, reloadedHigh?.origin, reloadedHigh?.scope],
    reloaded.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error),
    reloaded.render("wifi", "high-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
    reloaded.writeInstructions(),
  ], [
    [[token, "primary"]],
    ["error", "variant pin", "drawing"],
    ["primary", "style pin", "style"],
    true,
    true,
    [],
  ]);
}
{
  // Remove undo (BUG-011) does not clobber a variant override added later,
  // for both same-token and separate-token overrides.
  {
    const workbench = badgeBench();
    const preHigh = workbench.render("wifi", "high-badge", "dark-glass");
    const applied = applyBadgeStyleColor(workbench, "primary");
    const token = applied.choice.token;
    workbench.addPlaceholder({
      group: "wifi",
      variant: "full-badge",
      shapeId: 1,
      token,
      role: "error",
      pin: true,
    });
    check("later same-token override is staged beside the style rule", [
      workbench.styleMappingsOf("wifi", "badge").map((rule) => [rule.token, rule.value]),
      workbench.writeInstructions().some((write) => write.kind === "pin" && write.token === token && write.value === "error"),
    ], [[[token, "primary"]], true]);
    const removed = workbench.removeStylePinResult("wifi", "badge", token);
    const writes = workbench.writeInstructions();
    check("Remove restores the style apply and keeps the later same-token override", [
      removed,
      workbench.styleMappingsOf("wifi", "badge"),
      writes.some((write) => write.kind === "pin" && write.variant === "full-badge" && write.token === token && write.value === "error"),
      writes.some((write) => write.kind === "stylePin" || write.kind === "stylePinUnset"),
      workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error),
      !workbench.render("wifi", "full-badge", "dark-glass").includes("icme-unresolved"),
      workbench.render("wifi", "high-badge", "dark-glass") === preHigh,
    ], [
      { ok: true, restored: true },
      [],
      true,
      false,
      true,
      true,
      true,
    ]);
  }
  {
    const workbench = badgeBench();
    const preHigh = workbench.render("wifi", "high-badge", "dark-glass");
    applyBadgeStyleColor(workbench, "primary");
    const choice = workbench.colorTokenChoice("wifi", "full-badge", "dark-glass", "badge", "error");
    workbench.addPlaceholder({
      group: "wifi",
      variant: "full-badge",
      shapeId: 1,
      token: choice.token,
      role: "error",
      pin: choice.pin,
    });
    const removed = workbench.removeStylePinResult("wifi", "badge", "COLOR_PRIMARY");
    const writes = workbench.writeInstructions();
    check("Remove keeps a later different-token override", [
      removed,
      workbench.styleMappingsOf("wifi", "badge"),
      writes.some((write) => write.kind === "pin" && write.variant === "full-badge" && write.token === "COLOR_ERROR" && write.value === "error"),
      writes.some((write) => write.kind === "placeholder" && write.variant === "full-badge" && write.token === "COLOR_ERROR"),
      !writes.some((write) => write.kind === "stylePin" || write.kind === "stylePinUnset" || write.token === "COLOR_PRIMARY"),
      workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error),
      workbench.render("wifi", "high-badge", "dark-glass") === preHigh,
    ], [
      { ok: true, restored: true },
      [],
      true,
      true,
      true,
      true,
      true,
    ]);
  }
}

// ---- immediate apply editor flows (REQ-030) ------------------------------
{
  check("opacity draft accepts complete 0..1 values", [
    parseOpacityDraft("0"),
    parseOpacityDraft("0.5"),
    parseOpacityDraft(".25"),
    parseOpacityDraft("1.0"),
  ], [
    { ok: true, value: "0", number: 0 },
    { ok: true, value: "0.5", number: 0.5 },
    { ok: true, value: ".25", number: 0.25 },
    { ok: true, value: "1.0", number: 1 },
  ]);
  check("opacity draft refuses intermediate/out-of-range text", [
    parseOpacityDraft("0."),
    parseOpacityDraft(""),
    parseOpacityDraft("1.5"),
    parseOpacityDraft("1."),
    parseOpacityDraft("-0.1"),
    parseOpacityDraft("abc"),
  ].map((result) => result.ok), [false, false, false, false, false, false]);
}
{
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
  const first = clickStyleColor("primary");
  check("a color click applies immediately at style scope", [
    first.ok,
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.primary),
  ], [true, true]);
  const planAfterFirst = JSON.stringify(workbench.writeInstructions());
  const repeat = clickStyleColor("primary");
  check("clicking the already-current style color is a no-op", [
    repeat.ok,
    JSON.stringify(workbench.writeInstructions()) === planAfterFirst,
  ], [true, true]);
  const recolor = clickStyleColor("error");
  const recolorPlan = workbench.writeInstructions();
  check("a second style color click edits the style rule directly", [
    recolor.ok,
    recolor.svgWrites,
    recolorPlan.filter((write) => write.kind === "stylePin").length,
    workbench.render("wifi", "full-badge", "dark-glass").includes(FALLBACK_PALETTE.error),
  ], [true, 0, 1, true]);
  const opacityChoice = workbench.opacityTokenChoice(
    "wifi",
    "full-badge",
    "dark-glass",
    "badge",
    2,
    "fill-opacity",
    "0.4",
  );
  const opacityApplied = workbench.stageScopedTokens("wifi", "full-badge", "badge", {
    [opacityChoice.token]: { value: "0.4", scope: "drawing" },
  });
  check("a valid opacity edit applies immediately at drawing scope", [
    opacityApplied,
    opacityChoice.token,
    workbench.render("wifi", "full-badge", "dark-glass").includes('fill-opacity="0.4"'),
  ], [true, "OPACITY_ARC_1", true]);
}

// ---- before→after transitions + per-change revert (REQ-031) --------------
{
  check(
    "drawing-scope color status shows the transition",
    colorChangeStatus("Shape 2", "inverse_primary", "accent"),
    "Shape 2: inverse_primary → accent",
  );
  check(
    "whole-drawing color status shows the transition",
    colorChangeStatus("Every painted shape", "automatic surface ink", "accent"),
    "Every painted shape: automatic surface ink → accent",
  );
  check(
    "style-scope color status names the style, count and human part",
    styleColorChangeStatus(
      "badge",
      4,
      "Background",
      "surface_container_high",
      "inverse_primary",
    ),
    "badge style (4 drawings) · Background: surface_container_high → inverse_primary · new drawings in this style follow automatically.",
  );
  check(
    "drawing-scope opacity status shows the attr/value transition",
    opacityChangeStatus("Shape 2", "fill-opacity", "0.5", "0.25"),
    "Shape 2: fill-opacity 0.5 → 0.25",
  );
  check(
    "style-scope opacity status is human before→after copy",
    styleOpacityChangeStatus("badge", 4, "fill-opacity", "0.5", "0.25"),
    "badge style (4 drawings) · fill-opacity: 0.5 → 0.25 · new drawings in this style follow automatically.",
  );
  check(
    "revert status names the target and restored value",
    revertedStatus("Shape 2", "inverse_primary"),
    "Reverted: Shape 2 back to inverse_primary",
  );
}
{
  const revertBench = (rows = structuredClone(LIBRARY_ROWS)) =>
    new Workbench({
      corpus: buildCorpus(rows, artFromShow(fixtureShow(rows, LIBRARY_FIXTURES))),
      layout: SLOTS,
      palette: FALLBACK_PALETTE,
    });
  // Drawing color: revert restores the exact pre-apply plan/render (empty
  // before -> no leftover placeholder rewrite, pin or staged op).
  {
    const workbench = revertBench();
    const prePlan = JSON.stringify(workbench.writeInstructions());
    const preRender = workbench.render("wifi", "full-badge", "dark-glass");
    const snapshot = workbench.captureStaging();
    const choice = workbench.colorTokenChoice(
      "wifi",
      "full-badge",
      "dark-glass",
      undefined,
      "error",
    );
    const applied = workbench.addPlaceholder({
      group: "wifi",
      variant: "full-badge",
      shapeId: 1,
      token: choice.token,
      role: "error",
      pin: choice.pin,
    });
    check("drawing color apply changes the staged plan", [
      applied.ok,
      JSON.stringify(workbench.writeInstructions()) !== prePlan,
    ], [true, true]);
    workbench.restoreStaging(snapshot);
    check("revert restores the exact pre-apply drawing-color state", [
      JSON.stringify(workbench.writeInstructions()),
      workbench.render("wifi", "full-badge", "dark-glass"),
      workbench.stagedCount(),
    ], [prePlan, preRender, 0]);
  }
  // Revert preserves an earlier staged edit made before the reverted apply.
  {
    const workbench = revertBench();
    workbench.stageScopedTokens("wifi", "low-badge", "badge", {
      OPACITY_ARC_1: { value: "0.4", scope: "drawing" },
    });
    const prePlan = JSON.stringify(workbench.writeInstructions());
    const preRender = workbench.render("wifi", "full-badge", "dark-glass");
    const snapshot = workbench.captureStaging();
    const choice = workbench.colorTokenChoice(
      "wifi",
      "full-badge",
      "dark-glass",
      undefined,
      "primary",
    );
    workbench.addPlaceholder({
      group: "wifi",
      variant: "full-badge",
      shapeId: 1,
      token: choice.token,
      role: "primary",
      pin: choice.pin,
    });
    workbench.restoreStaging(snapshot);
    check("revert keeps earlier staging and restores the plan", [
      JSON.stringify(workbench.writeInstructions()),
      workbench.render("wifi", "full-badge", "dark-glass"),
    ], [prePlan, preRender]);
  }
  // Style color (new rule): revert removes the style pin AND normalization
  // template rewrites (the plan returns to the pre-apply plan).
  {
    const workbench = revertBench();
    const prePlan = JSON.stringify(workbench.writeInstructions());
    const preRender = workbench.render("wifi", "full-badge", "dark-glass");
    const snapshot = workbench.captureStaging();
    const choice = workbench.colorTokenChoice(
      "wifi",
      "low-badge",
      "dark-glass",
      "badge",
      "primary",
      { scope: "style", shapeId: 1 },
    );
    const applied = workbench.addPlaceholder({
      group: "wifi",
      variant: "low-badge",
      shapeId: 1,
      token: choice.token,
      role: "primary",
      pin: choice.pin,
      scope: "style",
      style: "badge",
    });
    check("style color apply stages one style rule", [
      applied.ok,
      workbench.writeInstructions().filter((write) => write.kind === "stylePin").length,
    ], [true, 1]);
    workbench.restoreStaging(snapshot);
    check("revert removes a new style rule and its template rewrites", [
      JSON.stringify(workbench.writeInstructions()),
      workbench.render("wifi", "full-badge", "dark-glass"),
      workbench.styleMappingsOf("wifi", "badge"),
    ], [prePlan, preRender, []]);
  }
  // Style color (existing rule): revert restores the previous pin value.
  {
    const rows = structuredClone(LIBRARY_ROWS);
    rows.wifi.styleMappings = { badge: { COLOR_BACKGROUND: "primary" } };
    const workbench = revertBench(rows);
    const prePlan = JSON.stringify(workbench.writeInstructions());
    const preRender = workbench.render("wifi", "full-badge", "dark-glass");
    const snapshot = workbench.captureStaging();
    const choice = workbench.colorTokenChoice(
      "wifi",
      "low-badge",
      "dark-glass",
      "badge",
      "error",
      { scope: "style", shapeId: 1 },
    );
    const applied = workbench.addPlaceholder({
      group: "wifi",
      variant: "low-badge",
      shapeId: 1,
      token: choice.token,
      role: "error",
      pin: choice.pin,
      scope: "style",
      style: "badge",
    });
    check("style re-color edits the existing rule with zero templates", [
      applied.ok,
      applied.svgWrites,
      workbench.writeInstructions().filter((write) => write.kind === "stylePin").length,
    ], [true, 0, 1]);
    workbench.restoreStaging(snapshot);
    check("revert restores the previous style rule value", [
      JSON.stringify(workbench.writeInstructions()),
      workbench.render("wifi", "full-badge", "dark-glass"),
      workbench.styleMappingsOf("wifi", "badge").map((pin) => [pin.token, pin.value]),
    ], [prePlan, preRender, [["COLOR_BACKGROUND", "primary"]]]);
  }
  // Drawing opacity: revert removes the live opacity staging.
  {
    const workbench = revertBench();
    const prePlan = JSON.stringify(workbench.writeInstructions());
    const preRender = workbench.render("wifi", "full-badge", "dark-glass");
    const snapshot = workbench.captureStaging();
    const choice = workbench.opacityTokenChoice(
      "wifi",
      "full-badge",
      "dark-glass",
      "badge",
      2,
      "fill-opacity",
      "0.4",
    );
    const staged = workbench.stageScopedTokens("wifi", "full-badge", "badge", {
      [choice.token]: { value: "0.4", scope: "drawing" },
    });
    check("drawing opacity apply changes the staged plan", [
      staged,
      JSON.stringify(workbench.writeInstructions()) !== prePlan,
    ], [true, true]);
    workbench.restoreStaging(snapshot);
    check("revert restores the exact pre-apply drawing-opacity state", [
      JSON.stringify(workbench.writeInstructions()),
      workbench.render("wifi", "full-badge", "dark-glass"),
    ], [prePlan, preRender]);
  }
  // Whole-drawing opacity insertion: revert removes the generated placeholder
  // and pin together (no orphan template rewrite).
  {
    const workbench = revertBench();
    const prePlan = JSON.stringify(workbench.writeInstructions());
    const preRender = workbench.render("wifi", "full-badge", "dark-glass");
    const snapshot = workbench.captureStaging();
    const applied = workbench.addPlaceholder({
      group: "wifi",
      variant: "full-badge",
      shapeId: null,
      token: "OPACITY_WHOLE_1",
      attr: "fill-opacity",
      value: "0.4",
    });
    check("whole-drawing opacity apply stages template + pin", [
      applied.ok,
      workbench.writeInstructions().map((write) => write.kind).includes("template") ||
        workbench.writeInstructions().map((write) => write.kind).includes("placeholder"),
      workbench.writeInstructions().map((write) => write.kind).includes("pin"),
    ], [true, true, true]);
    workbench.restoreStaging(snapshot);
    check("revert removes the whole-drawing opacity without leftovers", [
      JSON.stringify(workbench.writeInstructions()),
      workbench.render("wifi", "full-badge", "dark-glass"),
    ], [prePlan, preRender]);
  }
  // Style opacity: revert removes the new style rule and its staging.
  {
    const workbench = revertBench();
    const prePlan = JSON.stringify(workbench.writeInstructions());
    const preRender = workbench.render("wifi", "full-badge", "dark-glass");
    const snapshot = workbench.captureStaging();
    const choice = workbench.opacityTokenChoice(
      "wifi",
      "full-badge",
      "dark-glass",
      "badge",
      2,
      "fill-opacity",
      "0.75",
      { scope: "style" },
    );
    const applied = workbench.addPlaceholder({
      group: "wifi",
      variant: "full-badge",
      shapeId: 2,
      token: choice.token,
      attr: "fill-opacity",
      value: "0.75",
      pin: choice.pin,
      scope: "style",
      style: "badge",
    });
    check("style opacity apply stages one style rule", [
      applied.ok,
      workbench.writeInstructions().filter((write) => write.kind === "stylePin").length,
    ], [true, 1]);
    workbench.restoreStaging(snapshot);
    check("revert removes the style opacity rule", [
      JSON.stringify(workbench.writeInstructions()),
      workbench.render("wifi", "full-badge", "dark-glass"),
      workbench.styleMappingsOf("wifi", "badge"),
    ], [prePlan, preRender, []]);
  }
}
// ---- the one-stop spot inspector (REQ-024) -------------------------------
const spotLayout = [
  {
    id: "panel-wifi",
    group: "wifi-radio",
    surface: "dark-glass",
    stateKey: "wifi",
    where: "panel row",
  },
  {
    id: "bar-network",
    group: "wifi",
    surface: "wallpaper",
    stateKey: "full",
    where: "bar slot",
  },
];
const wifiRadioSlot = {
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
const spotBench = () =>
  new Workbench({
    corpus: structuredClone(LIBRARY_CORPUS),
    palette: FALLBACK_PALETTE,
    layout: spotLayout,
  });

{
  const workbench = spotBench();
  const model = spotInspectorModel(
    workbench,
    wifiRadioSlot,
    "badge",
    workbench.slot("panel-wifi")?.stateKey,
  );
  check("the spot reads its state key from the live descriptor", [model.state.key, model.state.source], ["wifi", "live"]);
  check("wifi-radio offers its one style", model.style.styles, ["badge"]);
  check("wifi-radio's style is selected", model.style.selected, "badge");
  check("the spot can always add a style", [model.style.canAddStyle, model.addStyleLabel], [true, "+ style"]);
  check("the use-on-surface action is absent when the surface already draws it", model.style.action?.available, false);
  check("the spot can edit this icon", model.editLabel, "Edit this icon");
  check("the spot can load art into the selected style", model.loadArtLabel, "Load art into badge");
  check("the spot's edit state is the live key", model.editState, "wifi");
  const wifiCandidate = model.candidates.find((candidate) => candidate.group === "wifi");
  const radioCandidate = model.candidates.find((candidate) => candidate.group === "wifi-radio");
  check("wifi-radio draws the spot's wifi state", radioCandidate.guard.ok, true);
  check("wifi refuses the spot's wifi state", [wifiCandidate.guard.ok, wifiCandidate.guard.message], [
    false,
    SPOT_STATE_OWNED_WARNING,
  ]);
}
{
  const workbench = spotBench();
  const model = spotInspectorModel(workbench, wifiSlot, "badge", workbench.slot("bar-network")?.stateKey);
  check("the use-style label names the style and surface", model.style.action?.label, "Use badge on wallpaper");
  check("the use-style action is offered when the surface draws bare", model.style.action?.available, true);
  check("the spot's current style is stated", model.style.current, "bare");
  check("applying from the spot stages one surface style", workbench.applyStyle("wifi", "badge", "wallpaper"), true);
  const after = spotInspectorModel(workbench, wifiSlot, "badge", workbench.slot("bar-network")?.stateKey);
  check("the spot preview resolves the staged style", [after.style.current, after.style.action?.available], ["badge", false]);
}
{
  const unknown = stateVocabularyGuard(LIBRARY_CORPUS, "wifi", { key: null, source: "unknown" });
  check("an unreadable state key warns instead of blocking", [unknown.ok, unknown.warn, unknown.message], [
    true,
    true,
    SPOT_STATE_UNKNOWN_WARNING,
  ]);
  const declared = spotStateVocabulary({
    ...wifiRadioSlot,
    state: "wifiRadioStateKey",
  });
  check("a *StateKey code seam is not a literal key", [declared.key, declared.source], [null, "unknown"]);
}
{
  const workbench = spotBench();
  const edit = workbench.openDrawing("wifi-radio", "wifi", "badge", "dark-glass");
  check("Edit this icon opens the drawing manager on the spot's row", [
    edit.mode,
    edit.library?.group,
    edit.library?.state,
    edit.tokens?.variant,
    edit.tokens?.style,
  ], ["tokens", "wifi-radio", "wifi", "wifi", "badge"]);
  const back = spotInspectorModel(workbench, wifiRadioSlot, "badge", "wifi");
  check("Back to spot keeps the spot's group, state and style", [back.group, back.state.key, back.style.selected], [
    "wifi-radio",
    "wifi",
    "badge",
  ]);
}
{
  const workbench = spotBench();
  workbench.openDrawing("wifi-radio", "wifi", "badge", "dark-glass");
  check("+ style opens the existing new-style flow", workbench.beginNewStyle().mode, "newstyle");
  check("a new style is created for the spot's group", workbench.createStyle("wifi-radio", "sharp"), true);
  const drop = workbench.beginStyleDrop("wifi-radio", "dark-glass", "sharp");
  check("Load art opens the existing style-art drop", [drop.mode, drop.drop?.target], ["drop", "wifi-radio/sharp"]);
  const svg = fs.readFileSync("tests/fixtures/corpus/templates/status-bar/network/wifi-low/bold/icon.svg", "utf8");
  const proposal = workbench.propose([svg]);
  check("the dropped SVG is parsed", proposal.files.length, 1);
  check("the SVG is staged into the new style", workbench.stageProposal("wifi", {}), true);
  const model = spotInspectorModel(workbench, wifiRadioSlot, "sharp", "wifi");
  check("the new style appears on the spot axis", model.style.styles.includes("sharp"), true);
  check("the loaded art draws the spot's state", workbench.tilesForStyle("wifi-radio", "sharp").some((tile) => tile.state === "wifi"), true);
}

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nworkbench engine cases agree");

// ---- schema_major 3: where it draws + explicit substitutes ----------------
{
  const group = {
    group: "demo",
    surface: "wallpaper",
    serves: ["wallpaper", "dark-glass"],
    styles: ["bare", "badge", "wide", "empty"],
    surfaceStyles: {},
    defaultStyle: "bare",
    categoryStyles: { panel: "badge" },
    substitutions: { "low/badge": "not_drawn" },
    states: {},
    cells: {
      full: { bare: "full", badge: "full-badge", wide: "full-wide" },
      low: { bare: "low", wide: "low-wide" },
      solo: { wide: "solo-wide" },
    },
    variants: {},
    groupPins: {},
  };
  check("the wallpaper band is the bar category", categoryForSurface("wallpaper"), "bar");
  check("dark-glass is the panel category", categoryForSurface("dark-glass"), "panel");
  check("the bar draws the default style", styleForCategory(group, "bar"), "bare");
  check("panels draw the category override", styleForCategory(group, "panel"), "badge");
  check("a drawn cell is drawn", substituteFor(group, "full", "badge").kind, "drawn");
  const legacy = substituteFor(group, "low", "badge");
  check("a legacy not_drawn row falls back to the default drawing", [legacy.kind, legacy.style], ["style", "bare"]);
  const prefill = substituteFor({ ...group, substitutions: {} }, "low", "badge");
  check("a missing cell prefills the default drawing", [prefill.kind, prefill.style], ["style", "bare"]);
  const explicit = substituteFor({ ...group, substitutions: { "low/badge": "wide" } }, "low", "badge");
  check("an explicit drawn-style override still wins", [explicit.kind, explicit.style], ["style", "wide"]);
  const undrawn = substituteFor({ ...group, substitutions: { "low/badge": "empty" } }, "low", "badge");
  check("an override that does not draw the state falls back to default", [undrawn.kind, undrawn.style], ["style", "bare"]);
  const undeclared = substituteFor({ ...group, substitutions: { "low/badge": "nope" } }, "low", "badge");
  check("an undeclared override falls back to default", [undeclared.kind, undeclared.style], ["style", "bare"]);
  check(
    "a missing default with no override is honestly empty",
    substituteFor(group, "solo", "badge").kind,
    "not_drawn",
  );
  const soloOverride = substituteFor({ ...group, substitutions: { "solo/badge": "wide" } }, "solo", "badge");
  check("an explicit override works when the default lacks the state", [soloOverride.kind, soloOverride.style], ["style", "wide"]);
  check("styleForSurface prefers the category rule", styleForSurface(group, "dark-glass"), "badge");
}

// ---- schema_major 3 write ops: where-it-draws + substitutes ---------------
{
  check(
    "the set-category-style argv names the category and style",
    manifestSetCategoryStyleArgv({ iconsYaml: "/icons.yaml", group: "wifi", category: "panel", style: "badge" }),
    ["manifest", "set-category-style", "/icons.yaml", "--group", "wifi", "--category", "panel", "--style", "badge"],
  );
  check(
    "the set-default-style argv names the icon default drawing",
    manifestSetDefaultStyleArgv({ iconsYaml: "/icons.yaml", group: "wifi", style: "badge" }),
    ["manifest", "set-default-style", "/icons.yaml", "--group", "wifi", "--style", "badge"],
  );
  check(
    "the default-style unset argv carries --unset",
    manifestSetDefaultStyleArgv({ iconsYaml: "/icons.yaml", group: "wifi", unset: true }),
    ["manifest", "set-default-style", "/icons.yaml", "--group", "wifi", "--unset"],
  );
  check(
    "the category unset argv carries --unset",
    manifestSetCategoryStyleArgv({ iconsYaml: "/icons.yaml", group: "wifi", category: "bar", unset: true }),
    ["manifest", "set-category-style", "/icons.yaml", "--group", "wifi", "--category", "bar", "--unset"],
  );
  check(
    "the substitution-set argv names the cell and target",
    manifestSubstitutionSetArgv({ iconsYaml: "/icons.yaml", group: "media", cell: "shuffle/filled", target: "not_drawn" }),
    ["manifest", "substitution-set", "/icons.yaml", "--group", "media", "--cell", "shuffle/filled", "--to", "not_drawn"],
  );
  check(
    "the substitution-unset argv names only the cell",
    manifestSubstitutionUnsetArgv({ iconsYaml: "/icons.yaml", group: "media", cell: "shuffle/filled" }),
    ["manifest", "substitution-unset", "/icons.yaml", "--group", "media", "--cell", "shuffle/filled"],
  );

  const engine = bench();
  check("a category style stages on the icon", engine.setCategoryStyle("bluetooth", "panel", "badge"), true);
  check("the staged category op reaches the plan",
    engine.writeInstructions().filter((write) => write.kind === "categoryStyle"),
    [{ kind: "categoryStyle", group: "bluetooth", category: "panel", style: "badge" }]);

  const demoGroup = {
    group: "demo",
    surface: "wallpaper",
    serves: ["wallpaper"],
    styles: ["bare", "badge", "wide", "empty"],
    surfaceStyles: {},
    categoryStyles: {},
    substitutions: {},
    defaultStyle: "bare",
    states: { full: "full", low: "low", ghost: "ghost", solo: "solo" },
    cells: {
      full: { bare: "full", badge: "full-badge", wide: "full-wide" },
      low: { bare: "low", wide: "low-wide" },
      solo: { wide: "solo-wide" },
    },
    variants: {},
    groupPins: {},
  };
  const substitutions = new Workbench({
    corpus: { ...structuredClone(CORPUS), demo: demoGroup },
    palette: FALLBACK_PALETTE,
    layout: SLOTS,
  });
  check("a substitution stages on a missing cell", substitutions.setSubstitution("demo", "low/badge", "wide"), true);
  check("the staged substitution reaches the plan",
    substitutions.writeInstructions().filter((write) => write.kind === "substitution"),
    [{ kind: "substitution", group: "demo", cell: "low/badge", target: "wide" }]);
  check("the staged substitution resolves the cell", substitutions.substitutionOf("demo", "low", "badge"), "wide");
  check("a valid substitution passes preflight", substitutions.preflight(substitutions.writeInstructions()), []);
  check("a not_drawn substitution target is refused", substitutions.setSubstitution("demo", "low/badge", "not_drawn"), false);
  check("an undeclared substitution target is refused", substitutions.setSubstitution("demo", "low/badge", "nope"), false);
  check("a target that does not draw the state is refused", substitutions.setSubstitution("demo", "low/badge", "empty"), false);
  check("the cell's own style is not a valid target", substitutions.setSubstitution("demo", "low/badge", "badge"), false);
  check("a drawn cell cannot be substituted", substitutions.setSubstitution("demo", "full/badge", "wide"), false);
  check("an unknown state cannot be substituted", substitutions.setSubstitution("demo", "nope/badge", "wide"), false);
  check(
    "preflight rejects a not_drawn target",
    substitutions.preflight([
      { kind: "substitution", group: "demo", cell: "low/badge", target: "not_drawn", sentence: "", yaml: "" },
    ]).length > 0,
    true,
  );
  check("unset restores the automatic default", (substitutions.unsetSubstitution("demo", "low/badge"), substitutions.substitutionOf("demo", "low", "badge")), "default");

  const legacyEngine = new Workbench({
    corpus: {
      ...structuredClone(CORPUS),
      demo: { ...structuredClone(demoGroup), substitutions: { "low/badge": "not_drawn" } },
    },
    palette: FALLBACK_PALETTE,
    layout: SLOTS,
  });
  check("legacy not_drawn on disk resolves to the default", legacyEngine.substitutionOf("demo", "low", "badge"), "default");
  check("legacy not_drawn is not an explicit override", legacyEngine.substitutionOverride("demo", "low", "badge"), null);
  check("no-drawing cells resolve to the internal empty marker", legacyEngine.substitutionOf("demo", "solo", "badge"), "not_drawn");
}

// ---- schema_major 3: the icon default drawing and override cycling -------
{
  const engine = bench();
  const initial = engine.defaultStyleOf("bluetooth");
  check("the icon default drawing follows the corpus", initial, "rune");
  check("choosing the default drawing stages it", engine.setDefaultStyle("bluetooth", "badge"), true);
  check("the staged default reaches the plan",
    engine.writeInstructions().filter((write) => write.kind === "defaultStyle"),
    [{ kind: "defaultStyle", group: "bluetooth", style: "badge" }]);
  check("a category with no override follows the staged default", engine.categoryStyleOf("bluetooth", "bar"), "badge");
  // The panel override exists on disk; cycling rune -> badge -> rune must keep
  // changing (the stale corpus comparison used to freeze the second click).
  check("panel accepts the alternate drawing", engine.setCategoryStyle("bluetooth", "panel", "rune"), true);
  check("panel accepts the default drawing again", engine.setCategoryStyle("bluetooth", "panel", "badge"), true);
  check("panel follows the effective choice after cycling", engine.categoryStyleOf("bluetooth", "panel"), "badge");
  check("the stale panel op is not duplicated",
    engine.writeInstructions().filter((write) => write.kind === "categoryStyle" || write.kind === "categoryStyleUnset").length <= 1,
    true);
}

// ---- 2a: new icon wizard (name + surfaces + named drawings) --------------
{
  check("a name becomes a manifest group id", iconIdFromName("  Signal  "), "signal");
  check("a multi-word name becomes a lowercase kebab id", iconIdFromName("Clipboard history"), "clipboard-history");
  check("non-alphanumerics collapse to one hyphen", iconIdFromName("Wi-Fi / 5G!"), "wi-fi-5g");
  const literal = prepareSvgImport(
    '<svg viewBox="0 0 24 24"><path d="M12 2v20" fill="#abcdef"/></svg>',
  );
  check("prepareSvgImport reads a well-formed SVG", literal.ok, true);
  check(
    "literal ink proposes COLOR_FOREGROUND like the legacy import",
    literal.ok ? literal.env.COLOR_FOREGROUND : null,
    "COLOR_FOREGROUND",
  );
  check(
    "malformed SVG is refused before staging",
    prepareSvgImport("<svg><path d='M0 0'></svg>").ok,
    false,
  );

  const drawings = [
    { state: "full", svg: '<svg viewBox="0 0 24 24"><path d="M1 1h2" fill="#abcdef"/></svg>' },
    { state: "high", svg: '<svg viewBox="0 0 24 24"><path d="M2 2h2" fill="#abcdef"/></svg>' },
    { state: "medium", svg: '<svg viewBox="0 0 24 24"><path d="M3 3h2" fill="#abcdef"/></svg>' },
    { state: "low", svg: '<svg viewBox="0 0 24 24"><path d="M4 4h2" fill="#abcdef"/></svg>' },
  ];
  const surfaces = ["wallpaper", "dark-glass"];
  const valid = validateNewIcon(CORPUS, "Signal", surfaces, drawings);
  check("valid new icon derives id and primary surface", valid.ok ? [valid.id, valid.primarySurface, valid.serves] : null, [
    "signal",
    "wallpaper",
    ["wallpaper", "dark-glass"],
  ]);
  check("duplicate group id is refused", validateNewIcon(CORPUS, "Volume", surfaces, drawings).ok, false);
  check("empty name is refused", validateNewIcon(CORPUS, "  ", surfaces, drawings).ok, false);
  check("empty surface choice is refused", validateNewIcon(CORPUS, "Signal", [], drawings).ok, false);
  check("duplicate state name is refused", validateNewIcon(CORPUS, "Signal", surfaces, [drawings[0], drawings[0]]).ok, false);
  check("missing SVG is refused", validateNewIcon(CORPUS, "Signal", surfaces, [{ state: "full", svg: "" }]).ok, false);
  check(
    "solid-only chooses solid as the primary surface",
    (() => {
      const only = validateNewIcon(CORPUS, "Signal", ["solid"], [drawings[0]]);
      return only.ok ? [only.primarySurface, only.serves] : null;
    })(),
    ["solid", ["solid"]],
  );

  const workbench = bench();
  check("new icon stages the group row", workbench.createGroup("signal", "wallpaper", surfaces), true);
  for (const row of drawings) {
    const prepared = prepareSvgImport(row.svg);
    ok(`prepare ${row.state}`, prepared.ok);
    if (!prepared.ok) continue;
    check(
      `import ${row.state} into the implicit default style`,
      workbench.importVariant("signal", row.state, prepared.svg, prepared.env, "wallpaper"),
      true,
    );
  }
  check("staged imports expose their state rows before save", workbench.stateKeys("signal"), [
    "full",
    "high",
    "medium",
    "low",
  ]);
  check(
    "staged imports resolve as default-style tiles",
    workbench.tilesForStyle("signal", "default").map((tile) => [tile.state, tile.variant, tile.hasRow]),
    [
      ["full", "full", true],
      ["high", "high", true],
      ["medium", "medium", true],
      ["low", "low", true],
    ],
  );
  const writes = workbench.writeInstructions();
  check("new icon write plan order", writes.map((write) => write.kind), [
    "group",
    "variant",
    "variant",
    "variant",
    "variant",
    "template",
    "template",
    "template",
    "template",
  ]);
  check("new icon group payload", writes[0], {
    kind: "group",
    group: "signal",
    surface: "wallpaper",
    serves: ["wallpaper", "dark-glass"],
  });
  check(
    "new icon variant payloads carry state + canonical path",
    writes
      .filter((write) => write.kind === "variant")
      .map((write) => [write.variant, write.state, write.style, write.templateRel, write.outputRel]),
    [
      ["full", "full", undefined, "signal/full/default/icon.svg", "signal-full.svg"],
      ["high", "high", undefined, "signal/high/default/icon.svg", "signal-high.svg"],
      ["medium", "medium", undefined, "signal/medium/default/icon.svg", "signal-medium.svg"],
      ["low", "low", undefined, "signal/low/default/icon.svg", "signal-low.svg"],
    ],
  );
  const templateWrites = writes.filter((write) => write.kind === "template");
  check(
    "new icon template payloads are tokenized canonical files",
    templateWrites.map((write) => [
      write.variant,
      write.templateRel,
      write.svg.includes('fill="{{COLOR_FOREGROUND}}"'),
    ]),
    [
      ["full", "signal/full/default/icon.svg", true],
      ["high", "signal/high/default/icon.svg", true],
      ["medium", "signal/medium/default/icon.svg", true],
      ["low", "signal/low/default/icon.svg", true],
    ],
  );
  check("new icon plan passes preflight", workbench.preflight(writes, "/repo/templates"), []);
  const saved = await workbench.save({ async apply() {} });
  check("new icon saves through the fake executor", saved.ok, true);
  check(
    "saved new icon joins the model with every named state",
    Object.values(workbench.groups.signal.variants).map((row) => [
      row.name,
      row.state,
      row.style,
      row.template,
      row.output,
    ]),
    [
      ["full", "full", "default", "signal/full/default/icon.svg", "signal-full.svg"],
      ["high", "high", "default", "signal/high/default/icon.svg", "signal-high.svg"],
      ["medium", "medium", "default", "signal/medium/default/icon.svg", "signal-medium.svg"],
      ["low", "low", "default", "signal/low/default/icon.svg", "signal-low.svg"],
    ],
  );
  check("saved new icon state map agrees", workbench.stateKeys("signal"), ["full", "high", "medium", "low"]);
}
{
  const workbench = bench();
  const svg = '<svg viewBox="0 0 24 24"><path d="M5 5h4" fill="{{COLOR_FOREGROUND}}"/></svg>';
  check("single-default icon stages group", workbench.createGroup("clipboard-history", "solid", ["solid"]), true);
  check(
    "single-default icon stages its one drawing",
    workbench.importVariant("clipboard-history", "default", svg, {}, "solid"),
    true,
  );
  const writes = workbench.writeInstructions();
  check("single-default plan order", writes.map((write) => write.kind), ["group", "variant", "template"]);
  check(
    "single-default row payload",
    [writes[1].variant, writes[1].state, writes[1].templateRel, writes[1].outputRel],
    ["default", "default", "clipboard-history/default/default/icon.svg", "clipboard-history-default.svg"],
  );
  check("single-default plan passes preflight", workbench.preflight(writes, "/repo/templates"), []);
}

// ---- 3a: add style form (name only + optional art per state) -------------
{
  const workbench = new Workbench({
    corpus: structuredClone(LIBRARY_CORPUS),
    palette: FALLBACK_PALETTE,
    layout: SLOTS_PANELS,
  });
  check("blank style name is refused", styleNameError("   ", workbench.stylesOf("wifi")) !== null, true);
  check("invalid style name is refused", styleNameError("Outline!", workbench.stylesOf("wifi")) !== null, true);
  check("duplicate style name is refused", styleNameError("badge", workbench.stylesOf("wifi")) !== null, true);
  check("new style name passes", styleNameError("outline", workbench.stylesOf("wifi")), null);
  check(
    "representative variant maps an existing state to its corpus row",
    representativeVariantForState(workbench, "wifi", "full"),
    "full",
  );
  check(
    "representative variant maps a state-table entry to its row name",
    representativeVariantForState(workbench, "volume", "volume-medium"),
    "medium",
  );

  check("createStyle stages the new style", workbench.createStyle("wifi", "outline"), true);
  check("style joins the selectable axis", workbench.stylesOf("wifi"), ["bare", "badge", "outline"]);
  const svg = '<svg viewBox="0 0 24 24"><path d="M9 9h9" fill="#abcdef"/></svg>';
  const prepared = prepareSvgImport(svg);
  ok("style SVG prepares", prepared.ok);
  if (prepared.ok) {
    for (const state of ["full", "high"]) {
      const variant = representativeVariantForState(workbench, "wifi", state);
      check(
        `loadStyleArt ${state} into outline`,
        workbench.loadStyleArt("wifi", "outline", variant, prepared.svg, prepared.env, "wallpaper"),
        true,
      );
    }
  }
  check(
    "loaded style cells are real rows while empty cells stay placeholders",
    workbench.tilesForStyle("wifi", "outline").map((tile) => [tile.state, tile.variant, tile.hasRow]),
    [
      ["full", "full-outline", true],
      ["high", "high-outline", true],
      ["medium", "medium-outline", false],
      ["low", "low-outline", false],
    ],
  );
  check(
    "loaded style art renders with the tokenized ink",
    workbench.renderState("wifi", "full", "full-outline", "wallpaper", "outline").includes("M9 9h9"),
    true,
  );
  const writes = workbench.writeInstructions();
  check("add-style write plan order", writes.map((write) => write.kind), [
    "style",
    "variant",
    "variant",
    "template",
    "template",
  ]);
  check("add-style style payload", writes[0], { kind: "style", group: "wifi", style: "outline" });
  check(
    "add-style variant payloads",
    writes
      .filter((write) => write.kind === "variant")
      .map((write) => [write.variant, write.state, write.style, write.templateRel, write.outputRel]),
    [
      ["full-outline", "full", "outline", "wifi/full/outline/icon.svg", "wifi-outline-full.svg"],
      ["high-outline", "high", "outline", "wifi/high/outline/icon.svg", "wifi-outline-high.svg"],
    ],
  );
  check(
    "add-style template payloads",
    writes
      .filter((write) => write.kind === "template")
      .map((write) => [write.variant, write.templateRel, write.svg.includes('fill="{{COLOR_FOREGROUND}}"')]),
    [
      ["full-outline", "wifi/full/outline/icon.svg", true],
      ["high-outline", "wifi/high/outline/icon.svg", true],
    ],
  );
  check("add-style plan passes preflight", workbench.preflight(writes, "/repo/templates"), []);
}
{
  const workbench = new Workbench({ corpus: structuredClone(LIBRARY_CORPUS), layout: SLOTS_PANELS });
  check("empty add-style creates the style without art", workbench.createStyle("wifi", "outline"), true);
  const writes = workbench.writeInstructions();
  check("empty add-style plan is exactly the style row", writes, [
    { kind: "style", group: "wifi", style: "outline" },
  ]);
  check("empty add-style plan passes preflight", workbench.preflight(writes, "/repo/templates"), []);
  const saved = await workbench.save({ async apply() {} });
  check("empty add-style saves", saved.ok, true);
  check("saved style is in the axis", workbench.stylesOf("wifi").includes("outline"), true);
}
{
  const workbench = bench();
  workbench.createGroup("clock", "wallpaper", ["wallpaper"]);
  workbench.createStyle("clock", "outline");
  const saved = await workbench.save({ async apply() {} });
  check("a style on an unstyled new icon saves", saved.ok, true);
  check("saving add-style keeps the implicit default style", workbench.stylesOf("clock"), ["default", "outline"]);
}

// ---- C: Shows persistence writes the authored manifest + projection ------
{
  const prepared = {
    yaml: "version: 1\nid: bar\nslots: []\npanels: []\n",
    json: '{"id":"bar","panels":[],"slots":[],"surface":"wallpaper","version":1}\n',
    registryJson: '{"actions":[]}\n',
    manifest: {},
    slotId: "bar-audio",
    change: "slot",
  };
  const projection = consumerProjectionYamlPath("/data", "bar");
  check("projection YAML path is the bench's read path", projection, "/data/dotfiles/icon-consumers/bar.yaml");
  const writes = manifestPersistenceWrites({
    checkout: "/repo/ags-bar/",
    prepared,
    exists: () => true,
    projectionYamlPath: projection,
  });
  check(
    "Shows persistence writes authored files then the projection",
    writes.map((write) => [write.kind, write.path]),
    [
      ["yaml", "/repo/ags-bar/icon-consumer.yaml"],
      ["json", "/repo/ags-bar/icon-consumer.json"],
      ["registry", "/repo/ags-bar/consumer-registry.json"],
      ["projection", "/data/dotfiles/icon-consumers/bar.yaml"],
    ],
  );
  check("authored YAML carries the prepared binding", writes[0].contents, prepared.yaml);
  check("projection YAML mirrors the prepared binding", writes[3].contents, prepared.yaml);
  const minimal = manifestPersistenceWrites({
    checkout: "/repo/ags-bar",
    prepared: { ...prepared, json: undefined, registryJson: undefined },
    exists: () => false,
  });
  check("optional siblings are only written when they exist", minimal.map((write) => write.kind), ["yaml"]);

  const benchSource = fs.readFileSync(new URL("../ui/workbench/Bench.tsx", import.meta.url), "utf8");
  ok("Bench Shows writes the authored manifest checkout", benchSource.includes("manifestPersistenceWrites("));
  ok("Bench reads the manifest source checkout", /manifestLoad\.sources\[consumerId\]/.test(benchSource));
  ok("Bench updates the projection YAML path", /projectionYamlPath/.test(benchSource));
  ok("Bench validates before applying", /validatePreparedManifest\(/.test(benchSource));
  ok("Bench still applies live and reloads manifests", /applyToDesktop\(/.test(benchSource) && /reloadManifests\(\)/.test(benchSource));
  ok(
    "Bench no longer claims a Shows edit reverts at the next provision",
    !benchSource.includes("reverts at the next provision") &&
      !benchSource.includes("live until the next provision"),
  );
}

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nworkbench new-icon/style/persistence cases agree");
