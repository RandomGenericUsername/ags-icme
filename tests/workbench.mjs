// The workbench engine's unit suite: layout derivation, parsing, the
// placeholder merge order, staging/discard and the save guard.
// Run with plain node: `node tests/workbench.mjs` from the repo root.

import { Workbench } from "../lib/workbench/engine.ts";
import { APP_LAYOUT, CHROME, deriveSlots } from "../lib/workbench/layout.ts";
import { tokenList, variantsOf } from "../lib/workbench/engine.ts";
import { GROUPS } from "../lib/workbench/art.ts";
import { analyzeFiles, EMPTY_PROPOSAL } from "../lib/workbench/import.ts";
import { normalizeSvgText, parseArt, canonicalize } from "../lib/workbench/serialize.ts";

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

// ---- layout --------------------------------------------------------------
const slots = deriveSlots();
check("nine slots", slots.length, 9);
check("slot ids unique", new Set(slots.map((slot) => slot.id)).size, 9);
check("bar icon size", slots.filter((slot) => slot.where === "bar slot").every((slot) => slot.size === CHROME.barIcon), true);
check("panel icon size", slots.filter((slot) => slot.where === "panel row").every((slot) => slot.size === CHROME.panelIcon), true);
check("layout is the app call-site table", APP_LAYOUT.every((site) => slots.some((slot) => slot.id === site.id)), true);

// a derived slot: a new binding is one row, no registry
const extended = deriveSlots([...APP_LAYOUT, { id: "bar-extra", group: "volume", surface: "wallpaper", stateKey: "volume-low", where: "bar slot" }]);
check("derives from the layout", extended.length, 10);
check("derived slot is keyed by group/surface/state", [extended[9].group, extended[9].surface, extended[9].stateKey], ["volume", "wallpaper", "volume-low"]);

// ---- model helpers -------------------------------------------------------
check("variants in state order", variantsOf(GROUPS.volume), ["muted", "low", "medium", "max"]);
check("variant serving two states is listed once", variantsOf(GROUPS.network).length, 5);
check("token list dedupes", tokenList('<a fill="{{COLOR_X}}"/><b stroke="{{COLOR_X}}"/><c opacity="{{OPACITY_Y}}"/>'), ["COLOR_X", "OPACITY_Y"]);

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

// ---- merge order + pins --------------------------------------------------
{
  const workbench = new Workbench();
  check("surface ink is the role (not a hex asked for as input)", workbench.envFull("volume", "max", "wallpaper").COLOR_FOREGROUND, "on_backdrop");
  check("panel surface ink role", workbench.envFull("volume", "max", "dark-glass").COLOR_FOREGROUND, "on_surface");
  check("params reach the env", workbench.envFull("volume", "medium", "wallpaper").OPACITY_ARC_3, "0.5");
  workbench.stageTokens("volume", "max", { COLOR_FOREGROUND: "error", OPACITY_ARC_3: "0.35" });
  const env = workbench.envFull("volume", "max", "wallpaper");
  check("variant pin beats the surface ink", env.COLOR_FOREGROUND, "error");
  check("variant opacity pin beats the param", env.OPACITY_ARC_3, "0.35");
  const bytes = workbench.render("volume", "max", "wallpaper");
  check("pin reaches the bytes", bytes.includes("#ffb4ab"), true);
  workbench.discard();
  check("discard clears the pin", workbench.envFull("volume", "max", "wallpaper").COLOR_FOREGROUND, "on_backdrop");
}

// ---- guarded delete ------------------------------------------------------
{
  const workbench = new Workbench();
  check("mapped variant cannot be deleted", workbench.deleteVariant("volume", "max").ok, false);
  check("guard explains the fixed map", workbench.deleteVariant("volume", "max").reason.includes("state map is fixed"), true);
  workbench.importVariant("bluetooth", "star", '<svg viewBox="0 0 24 24"><path d="M1 1h2"/></svg>', {});
  check("unmapped imported variant can be deleted", workbench.deleteVariant("bluetooth", "star").ok, true);
}

// ---- styles --------------------------------------------------------------
{
  const workbench = new Workbench();
  check("surfaceStyle group refuses a style", workbench.createStyle("bluetooth", "sharp"), false);
  check("style is name-only", workbench.createStyle("volume", "  sharp  "), true);
  check("style joins the axis", workbench.stylesOf("volume"), ["default", "sharp"]);
  check("duplicate style refused", workbench.createStyle("volume", "sharp"), false);
  check("unknown style cannot be applied", workbench.applyStyle("volume", "nope"), false);
  check("staged style applies", workbench.applyStyle("volume", "sharp"), true);
  check("style switch is one op", workbench.ops().filter((op) => op.kind === "style").length, 1);
  check("applying it twice does not duplicate", (workbench.applyStyle("volume", "sharp"), workbench.ops().filter((op) => op.kind === "style").length), 1);
  check("art load needs an existing style", workbench.loadStyleArt("volume", "ghost", "medium", "<svg/>"), false);
  check("art load into the staged style", workbench.loadStyleArt("volume", "sharp", "medium", '<svg viewBox="0 0 24 24"><path d="M1 1h2"/></svg>'), true);
  check("unloaded state is the dashed placeholder", workbench.artFor("volume", "low", "wallpaper").includes("stroke-dasharray"), true);
  check("loaded state is the loaded art", workbench.artFor("volume", "medium", "wallpaper").includes("M1 1h2"), true);
}

// ---- categories ----------------------------------------------------------
{
  const workbench = new Workbench();
  check("new category is one row", workbench.createGroup("email", "wallpaper", ["wallpaper", "dark-glass"]), true);
  check("duplicate category refused", workbench.createGroup("email", "wallpaper", ["wallpaper"]), false);
  const row = workbench.ops().find((op) => op.kind === "newGroup");
  check("row carries surface", row.yaml.includes("surface: wallpaper"), true);
  check("row carries serves", row.yaml.includes("serves: [wallpaper, dark-glass]"), true);
  check("discard drops the staged category", (workbench.discard(), workbench.group("email")), undefined);
}

// ---- corpus search (reuse before introduce) -------------------------------
{
  const workbench = new Workbench();
  check("mail finds the existing family", workbench.searchCorpus("mail").map((hit) => hit.group), ["email-client"]);
  check("no match means genuinely new", workbench.searchCorpus("zzz-nothing"), []);
  check("empty query lists nothing", workbench.searchCorpus("  "), []);
}

// ---- save guard ----------------------------------------------------------
{
  const workbench = new Workbench();
  workbench.stageTokens("volume", "max", { COLOR_FOREGROUND: "error" });
  const result = await workbench.save({ async apply() { throw new Error("checkout is read-only"); } });
  check("failed save reports the error", result.ok, false);
  check("failed save keeps staging", workbench.stagedCount(), 1);
  check("failed save stops at writing", result.pipeline, ["writing"]);
  const saved = await workbench.save({ async apply() {} });
  check("save clears staging", [saved.ok, workbench.stagedCount()], [true, 0]);
  check("drawer resets", workbench.drawer().sentences.length, 0);
}

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nworkbench engine cases agree");
