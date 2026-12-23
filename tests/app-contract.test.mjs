// ---------------------------------------------------------------------------
// Manifest + handler + template conformance for the ags-icme repo
// (AD-26/AD-27/AD-33/AD-35).
//
// This is the repo-local gate the standalone contract requires:
//   1. `app.manifest.json` is schema-valid and carries the ICME identity,
//      including `holdsUnsavedState: true`;
//   2. app.tsx / window / launcher / config dir agree with that identity;
//   3. the live handler is the v3 generation-bound appearance helper
//      (deferred during save and during an in-flight refresh,
//      fingerprint-idempotent, staging maps and selection untouched) with the
//      editor's existing work;
//   4. the shared dev-flow template (AGENTS, tickets, guard, Makefile, CI,
//      tests, templates/ags-app) is present and the platform's own
//      `checkAppRepo` template gate passes;
//   5. the manifest schema encodes the no-restart invariant for this app;
//   6. app.tsx consumes the app-scoped Appearance, without adding a request
//      command or dropping the bundled style.css fallback, and the window size
//      comes from the ags-icme layout tokens.
//
// Run from the repo root:  make conformance
// ---------------------------------------------------------------------------

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAgsAppManifest } from "ags-platform/ports/app-manifest";
import {
  checkAppRepoAt,
  formatAppConformanceReport,
} from "ags-platform/conformance/app-conformance";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const IDENTITY = {
  schemaVersion: 1,
  app: "icme",
  instance: "icon-color-mapping-editor",
  configDir: "ags-icme",
  mode: "live",
  holdsUnsavedState: true,
};

function readText(...parts) {
  return readFileSync(join(ROOT, ...parts), "utf8");
}

/** Strip comments, keeping strings intact (same shape as ags-apps' gate). */
function stripComments(source) {
  let out = "";
  let state = null;
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (state === "line") {
      if (c === "\n") {
        state = null;
        out += c;
      }
      i += 1;
      continue;
    }
    if (state === "block") {
      if (c === "*" && next === "/") {
        state = null;
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }
    if (state === "'" || state === '"' || state === "`") {
      out += c;
      if (c === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (c === state) state = null;
      i += 1;
      continue;
    }
    if (c === "/" && next === "/") {
      state = "line";
      i += 2;
      continue;
    }
    if (c === "/" && next === "*") {
      state = "block";
      i += 2;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") state = c;
    out += c;
    i += 1;
  }
  return out;
}

/** The `{...}` body of the function named by `marker`, comments stripped. */
function functionBody(source, marker) {
  const clean = stripComments(source);
  const start = clean.indexOf(marker);
  assert.notEqual(start, -1, `missing function marker: ${marker}`);
  const brace = clean.indexOf("{", start);
  assert.notEqual(brace, -1, `missing function body for: ${marker}`);
  let depth = 0;
  let state = null;
  for (let i = brace; i < clean.length; i += 1) {
    const c = clean[i];
    if (state !== null) {
      if (c === "\\") {
        i += 1;
      } else if (c === state) {
        state = null;
      }
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      state = c;
      continue;
    }
    if (c === "{") depth += 1;
    if (c === "}") {
      depth -= 1;
      if (depth === 0) return clean.slice(brace + 1, i);
    }
  }
  throw new Error(`unterminated function body: ${marker}`);
}

function findContractsRoot() {
  const override = process.env.CONTRACTS_ROOT;
  if (override) return override;
  let dir = ROOT;
  for (let i = 0; i < 8; i += 1) {
    dir = dirname(dir);
    if (existsSync(join(dir, "contracts", "schemas", "ags-app-manifest.schema.json"))) {
      return join(dir, "contracts");
    }
  }
  return null;
}

// ── 1. Manifest identity ───────────────────────────────────────────────────

test("the manifest is schema-valid and carries the ICME identity", () => {
  const parsed = parseAgsAppManifest(readText("app.manifest.json"));
  assert.equal(parsed.ok, true, JSON.stringify(parsed.issues ?? []));
  assert.deepEqual(parsed.manifest, IDENTITY);
});

test("the manifest agrees with app.tsx, the window and the stylesheet", () => {
  const app = readText("app.tsx");
  const window = readText("ui", "EditorWindow.tsx");
  const workbench = readText("ui", "workbench", "Workbench.ts");
  const css = readText("style.css");
  assert.match(app, /instanceName:\s*"icon-color-mapping-editor"/);
  // `<instance>-window` is the manifest convention the launcher probes first.
  assert.match(
    window,
    /export const WINDOW_NAME = "icon-color-mapping-editor-window"/,
  );
  assert.match(window, /name=\{WINDOW_NAME\}/);
  assert.doesNotMatch(window, /name="icme-window"/);
  assert.match(css, /window#icon-color-mapping-editor-window/);
  // The live workbench resolves the edit target itself (repo checkout or the
  // installed spine); there is no legacy file-chooser/dialog state.
  assert.match(workbench, /resolveTargets\(\)/);
  assert.match(workbench, /createWorkbenchWriter/);
  assert.doesNotMatch(workbench, /Gtk\.FileChooser|choosePath|onDialogOpenChange/);
});

test("the launcher, keybind description and config dir are documented", () => {
  const readme = readText("README.md");
  assert.match(readme, /`icon-color-mapping-editor`/);
  assert.match(readme, /Open icon color mapping editor/);
  assert.match(readme, /ags-icme/);
  assert.match(readme, /holdsUnsavedState: true/);
});

// ── 2. Repository template + platform conformance ──────────────────────────

test("the platform template gate passes for this repo", () => {
  const report = checkAppRepoAt(ROOT);
  assert.equal(report.ok, true, formatAppConformanceReport(report, ROOT));
});

test("the frozen copyable template is present for the next app", () => {
  const template = join(ROOT, "templates", "ags-app");
  const required = [
    "AGENTS.md",
    "README.md",
    "Makefile",
    "app.tsx",
    "app.manifest.json",
    "tsconfig.app.json",
    "scripts/worktree-guard.sh",
    "tickets/LIFECYCLE.md",
    "tickets/INDEX.md",
    "tickets/_template/requirement.md",
    "tests/app-contract.test.mjs",
    "tests/unit.test.mjs",
    ".github/workflows/ci.yml",
  ];
  for (const path of required) {
    assert.ok(existsSync(join(template, path)), `templates/ags-app/${path} is missing`);
  }
  for (const token of ["{{APP}}", "{{INSTANCE}}", "{{CONFIG_DIR}}", "{{REPO}}"]) {
    assert.match(
      readText("templates", "ags-app", "template.json"),
      new RegExp(token.replace(/[{}]/g, "\\$&")),
      `template.json must declare ${token}`,
    );
  }
});

test("the contracts v0.14.0 schema keeps restart invalid for this app", () => {
  const contractsRoot = findContractsRoot();
  assert.notEqual(contractsRoot, null, "cannot find contracts (set CONTRACTS_ROOT)");
  const schema = JSON.parse(
    readFileSync(join(contractsRoot, "schemas", "ags-app-manifest.schema.json"), "utf8"),
  );
  assert.equal(schema.properties.schemaVersion.const, 1);
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(
    [...schema.required].sort(),
    ["app", "configDir", "holdsUnsavedState", "instance", "mode", "schemaVersion"],
  );
  assert.equal(
    schema.allOf[0].then.properties.holdsUnsavedState.const,
    false,
    "restart stays invalid when holdsUnsavedState is true",
  );
  assert.equal(IDENTITY.mode, "live");
  assert.equal(IDENTITY.holdsUnsavedState, true);
});

test("the Makefile pins the v1.11.5 consumer contract and v0.14.0 contracts", () => {
  const makefile = readText("Makefile");
  assert.match(makefile, /^AGS_PLATFORM_VERSION := v1\.11\.5$/m);
  assert.match(makefile, /^CONTRACTS_VERSION := v0\.14\.0$/m);
  const ci = readText(".github", "workflows", "ci.yml");
  assert.match(ci, /ref: v1\.11\.5/, "CI checks out the pinned platform tag");
  assert.match(ci, /\.dev\/ags-platform\/v1\.11\.5/, "CI uses the pinned checkout path");
});

// ── 3. App-scoped Appearance consumption ───────────────────────────────────

test("app.tsx applies the ags-icme appearance and no longer applies theme or skin", () => {
  const app = readText("app.tsx");
  assert.match(
    app,
    /import\s+\{\s*createAppearance\s*\}\s+from\s+"ags-platform\/adapters\/appearance"/,
    "the app imports the platform Appearance adapter",
  );
  assert.match(
    app,
    /const appearance = createAppearance\(\{ configDir: "ags-icme" \}\)/,
    "one module-level Appearance scoped to this app's config dir",
  );
  assert.doesNotMatch(
    app,
    /from\s+"ags-platform\/adapters\/(?:theme|skin)"/,
    "the split Theme/Skin adapters are gone from app.tsx",
  );
  assert.doesNotMatch(
    app,
    /\b(?:theme|skin)\.apply\(\)/,
    "the split Theme/Skin applies are gone",
  );

  const main = functionBody(app, "main()");
  assert.match(main, /appearance\.apply\(\)/, "main applies the whole appearance");
  assert.doesNotMatch(main, /theme\.apply|skin\.apply/);
  assert.match(
    main,
    /EditorWindow\(monitor, appearance\)/,
    "the one window receives the app-scoped appearance",
  );
});

test("appearance consumption adds no request command and keeps the bundled fallback", () => {
  const app = readText("app.tsx");
  assert.equal(
    (app.match(/requestHandler\s*[:(]/g) ?? []).length,
    1,
    "app.tsx registers exactly one request handler (the composition)",
  );
  assert.match(
    app,
    /argv\[0\] === APPEARANCE_REFRESH_COMMAND/,
    "the platform helper owns appearance-refresh; the handler only routes it",
  );
  assert.doesNotMatch(
    app,
    /skin-refresh|skinRefresh|SKIN_REFRESH|PALETTE_REFRESH_COMMAND|const\s+[A-Z_]+_COMMAND\s*=/,
    "no new request command is defined in the app",
  );
  assert.match(app, /handleEditorRequest\(\s*argv,/, "toggle/show route to the one window");
  assert.match(app, /css:\s*style,/, "app.start uses the one style.css sheet");
  assert.match(app, /import style from "\.\/style\.css"/, "style.css stays the AGS fallback sheet");
  assert.doesNotMatch(app, /ags-platform\/kit\/desktop/, "the retired desktop kit sheet is not imported");

  const cssPath = join(ROOT, "style.css");
  assert.ok(existsSync(cssPath), "style.css must stay bundled");
  assert.ok(
    readFileSync(cssPath, "utf8").trim().length > 0,
    "style.css must not be empty",
  );
});

test("the request reply keeps its one-idle-turn flush", () => {
  const app = readText("app.tsx");
  const handler = functionBody(app, "requestHandler(argv: string[], res: (response: string) => void)");
  assert.match(
    handler,
    /GLib\.idle_add\(GLib\.PRIORITY_DEFAULT, \(\) => \{[\s\S]*?res\(value\);[\s\S]*?return GLib\.SOURCE_REMOVE;/,
    "the D-Bus reply still flushes on exactly one idle turn",
  );
  assert.match(handler, /handleEditorRequest\(\s*argv,/, "one handler dispatches the editor surface");
  assert.match(handler, /argv\[0\] === APPEARANCE_REFRESH_COMMAND/, "appearance-refresh keeps its branch");
});

test("the workbench is a manifest-driven library-first bench", () => {
  const manifests = stripComments(readText("lib", "workbench", "manifests.ts"));
  const copy = stripComments(readText("lib", "workbench", "copy.ts"));
  const inspector = stripComments(readText("ui", "workbench", "Inspector.ts"));
  const spot = stripComments(readText("lib", "workbench", "spot.ts"));
  const descriptor = stripComments(readText("lib", "workbench", "descriptor.ts"));
  const workbench = stripComments(readText("ui", "workbench", "Workbench.ts"));
  const manager = stripComments(readText("ui", "workbench", "Manager.ts"));
  const saveGio = stripComments(readText("ui", "workbench", "save-gio.ts"));
  const verbs = stripComments(readText("lib", "workbench", "manifest-verbs.ts"));
  const engine = stripComments(readText("lib", "workbench", "engine.ts"));
  const apply = stripComments(readText("lib", "workbench", "apply.ts"));
  const applyGio = stripComments(readText("ui", "workbench", "apply-gio.ts"));
  const app = stripComments(readText("app.tsx"));
  const css = stripComments(readText("style.css"));

  // The platform consumer-manifest contract is the one reader/lint seam.
  assert.match(manifests, /readConsumerManifest/, "manifests use the platform reader");
  assert.match(manifests, /readConsumerRegistry/, "registries use the platform reader");
  assert.match(manifests, /lintConsumerManifest/, "the corpus lint is used");
  assert.match(manifests, /lintConsumerNames/, "the registry name lint is used");
  assert.match(manifests, /readCategories/, "categories.yaml is the library taxonomy");
  assert.match(manifests, /buildLibrary/, "the library view is a pure model");
  assert.match(manifests, /buildUsage/, "the consumer/panel/slot view is a pure model");
  assert.match(manifests, /groupUsageSlots/, "the Consumers view groups runtime modes into spots");
  assert.match(manifests, /filterUsageSpots/, "search filters spots and their modes");
  assert.match(manifests, /spotModeLabel/, "a grouped mode gets a plain label");
  assert.match(copy, /LIBRARY_HEADING/, "the Library keeps its own heading");
  assert.match(
    copy,
    /ICONS - FAMILIES, STYLES, STATES/,
    "the Library heading is unchanged",
  );
  assert.match(copy, /CONSUMERS_HEADING/, "the Consumers tab has its own heading");
  assert.match(
    copy,
    /SPOTS - ICONS IN THIS CONSUMER/,
    "the Consumers heading names spots, not library families",
  );
  assert.match(workbench, /CONSUMERS_HEADING/, "the Consumers tree renders the Consumers heading");
  assert.match(workbench, /spotRow\(/, "a spot renders as one row with its modes");
  assert.match(workbench, /selectSpot\(/, "selecting a spot keeps the selected mode");
  assert.match(workbench, /spotModeLabel\(/, "the mode selector labels its modes");
  assert.match(manifests, /prepareSlotEdit/, "the prepared manifest edit is a pure model");
  assert.match(manifests, /prepareAddSpot/, "a static spot is a pure prepared edit");
  assert.match(manifests, /prepareAddPanel/, "a manifest-only panel is a pure prepared edit");
  assert.match(manifests, /consumerActions/, "button actions come from the consumer registry");
  assert.match(manifests, /lintConsumerNames/, "prepare validates registered code names");
  assert.match(manifests, /regenerateConsumerJson/, "the app JSON is regenerated with the platform reader");
  assert.match(manifests, /regenerateConsumerRegistry/, "a host open flag is merged into the app registry");
  assert.match(manifests, /registryWithHostOpenFlags/, "the name lint sees the host open flag it adds");
  assert.match(manifests, /addSpotEligibility/, "the add-spot honesty rule is pure");
  assert.match(copy, /HELP_ACTIONS/, "the plain-language actions are declared");
  assert.match(copy, /BUTTON_ACTION_HELP/, "the button/action rule is plain language");
  assert.match(copy, /NO_REGISTERED_ACTIONS/, "an app with no actions says so");
  assert.match(
    copy,
    /Buttons need an action registered by the app; the bench offers the app's actions\./,
    "the button/action sentence is pinned",
  );
  assert.match(copy, /surfaceStyleActionLabel/, "the use-style action is plain copy");
  assert.match(copy, /surfaceStyleSummary/, "the current/default style sentence is plain copy");
  assert.match(
    copy,
    /This surface currently draws \$\{current\}\. The default is \$\{defaultStyle\}\./,
    "the current/default style sentence is pinned",
  );
  assert.match(
    copy,
    /Make a surface draw a different style: open an icon, pick a style, then use it on that surface\./,
    "the help names the style action",
  );
  assert.match(copy, /SPOT_EDIT_LABEL/, "the spot edit action is named in plain language");
  assert.match(copy, /SPOT_BACK_LABEL/, "the return to the spot is named in plain language");
  assert.match(copy, /SPOT_ADD_STYLE_LABEL/, "the spot add-style action is named");
  assert.match(copy, /spotLoadArtLabel/, "the spot load-art action is named");
  assert.match(
    copy,
    /This spot's state keys are app-owned; this group does not draw them\./,
    "the state-vocabulary refusal copy is pinned",
  );
  assert.match(manifests, /spotStateVocabulary/, "the spot's state key is read honestly");
  assert.match(manifests, /stateVocabularyGuard/, "the assignment guard is a pure model");
  assert.match(spot, /spotInspectorModel/, "the spot inspector is a pure model");
  assert.match(spot, /stateVocabularyGuard/, "the spot model carries the state guard");
  assert.match(copy, /ADD_SPOT_LABEL/, "the add-spot action is named in plain language");
  assert.match(copy, /ADD_PANEL_LABEL/, "the new-panel action is named in plain language");
  assert.match(copy, /STRUCTURE_BOUNDARY/, "the assignment boundary is declared");
  assert.match(copy, /NO_COMPATIBLE_SLOT/, "the no-compatible-spot toast is declared");
  assert.match(copy, /STAGED_TOAST/, "the staged acknowledgement is declared");
  assert.match(copy, /stagedStyleToast/, "the use-style acknowledgement is a plain helper");
  assert.match(copy, /reviewChangesLabel/, "the review affordance count is a plain helper");
  assert.match(
    workbench,
    /stagedStyleToast\(lookup\.slot\.surface, next\)/,
    "the spot use-style action names its result",
  );
  assert.match(workbench, /reviewButton\.set_label\(model\.reviewLabel\)/, "review changes shows the count");
  assert.match(workbench, /saveButton\.add_css_class\("wb-save-staged"\)/, "the save button shows a staged emphasis");
  assert.match(workbench, /model\.saveStaged/, "the staged emphasis comes from the footer model");
  assert.match(
    inspector,
    /setCategoryStyle\(/,
    "the where-it-draws action stages a category style",
  );
  assert.match(inspector, /Where it draws/, "the icon view names the where-it-draws setting");
  assert.match(inspector, /categoryStyleOf\(/, "the icon view shows the current category drawing");
  assert.match(inspector, /staged \? " \*" : ""/, "a staged style tab is starred");
  assert.match(manager, /STAGED_TOAST/, "manager staging actions acknowledge themselves");
  assert.match(css, /\.wb-savebtn\.wb-save-staged\b/, "the staged save button is visually emphasised");
  assert.doesNotMatch(
    workbench.slice(workbench.indexOf("onUseStyle:"), workbench.indexOf("onAddStyle:")),
    /void save\(\)|set_reveal_child/,
    "the staged style action neither saves nor opens the drawer",
  );
  assert.match(copy, /EMPTY_MANIFESTS/, "the empty manifest state is declared");
  assert.match(copy, /APPLY_LABEL/, "the temporary apply action is named in plain language");
  assert.match(copy, /APPLY_NOTE/, "the apply keeps its permanence boundary");
  assert.match(copy, /APPLY_NEXT_LAUNCH_NOTE/, "a non-bar apply says it applies on next launch");
  assert.doesNotMatch(manifests, /readIconConsumerDeclaration|readIconConsumerList|lintIconConsumers/, "the retired declaration contract is gone");
  assert.doesNotMatch(manifests, /panel-settings|panel-wifi-popup|panel-battery-popup|panel-tray/, "no panel id is invented in code");

  // The screen reads the projection + installed tags and the live descriptor.
  assert.match(workbench, /barLayoutPath\(GLib\.get_user_state_dir\(\)\)/, "the descriptor is read from the XDG state home");
  assert.match(workbench, /icon-consumers/, "the projection directory is read");
  assert.match(workbench, /loadConsumerManifests\(/, "manifests go through the loader");
  assert.match(workbench, /readManifestFiles\(/, "the projection/tag source seam exists");
  assert.match(workbench, /buildLibrary\(/, "the left pane is the library");
  assert.match(workbench, /buildUsage\(/, "the consumers tab is the usage view");
  assert.match(workbench, /slotInspector\(/, "a consumer slot opens the slot inspector");
  assert.match(workbench, /prepareSpot\(/, "the bench prepares a static spot edit");
  assert.match(workbench, /preparePanel\(/, "the bench prepares a manifest-only panel edit");
  assert.match(workbench, /consumerActions/, "the bench supplies the app's actions to the button form");
  assert.match(workbench, /writePrepared\(/, "the prepared YAML/JSON edit is written uncommitted");
  assert.match(workbench, /applyToDesktop\(/, "apply is wired as an additional action");
  assert.match(workbench, /onApply:/, "each prepare flow exposes apply");
  assert.match(apply, /readConsumerManifest/, "apply re-reads the edited manifest");
  assert.match(apply, /lintConsumerManifest/, "apply lints against the corpus");
  assert.match(apply, /lintConsumerNames/, "apply validates button actions against the registry");
  assert.match(apply, /registryWithHostOpenFlags/, "apply lints the host-managed open flag it adds");
  assert.match(apply, /BAR_RESTART_COMMAND/, "the one bar restart command is pinned");
  assert.match(applyGio, /runtimeConsumerManifestPath\(/, "apply uses the platform projection path helper");
  assert.doesNotMatch(applyGio, /icon-consumers\/\$\{/, "apply never hand-builds the projection path");
  assert.match(workbench, /groupInspector\(/, "a library group opens the group inspector");
  assert.match(workbench, /Manager\(\{/, "the drawing manager is the existing pane");
  assert.match(workbench, /slotsFromBarLayout\(/, "the descriptor still supplies the live slots");
  assert.match(workbench, /HELP_BUTTON_LABEL/, "the always-available help affordance is built");
  assert.match(workbench, /HELP_ACTIONS/, "the help panel lists the three actions");
  assert.doesNotMatch(workbench, /renderDesktop|desktopFromBarLayout|Canvas|ZoomMode|setZoom/, "no canvas render path is left");

  // The inspector offers the assignment and no skin/surface picker.
  assert.match(inspector, /export function slotInspector\(/, "the slot inspector is a pane");
  assert.match(inspector, /groupsServing\(/, "only groups serving the slot surface are offered");
  assert.match(inspector, /Prepare manifest edit/, "the prepared edit is named");
  assert.match(inspector, /APPLY_LABEL/, "apply sits beside prepare");
  assert.match(inspector, /applyResultPanel/, "the apply result shows its note or named issues");
  assert.match(inspector, /Open in library/, "the slot can open its group");
  assert.match(inspector, /addSpotForm/, "a manifest-only panel can gain a spot");
  assert.match(inspector, /addPanelForm/, "a consumer can gain a manifest-only panel");
  assert.match(inspector, /buttonActionFields/, "a button offers the app's actions");
  assert.match(inspector, /BUTTON_ACTION_HELP/, "the button form states the action rule");
  assert.match(inspector, /NO_REGISTERED_ACTIONS/, "an app with no actions says so in the form");
  assert.match(inspector, /setCategoryStyle\(/, "the group inspector offers the where-it-draws action");
  assert.match(inspector, /unsetCategoryStyle\(/, "the group inspector can return a category to the default");
  assert.match(inspector, /categoryOverridden\(/, "the reset is offered only for an override");
  assert.match(inspector, /is not a drawing of/, "a refused category style shows the toast");
  assert.match(inspector, /spotInspectorModel/, "the slot inspector renders the pure spot model");
  assert.match(inspector, /spot\.style\.styles/, "the slot inspector renders the spot style axis");
  assert.match(inspector, /spot\.addStyleLabel/, "the spot adds a style without the Library");
  assert.match(inspector, /spot\.loadArtLabel/, "the spot loads art without the Library");
  assert.match(inspector, /spot\.editLabel/, "the spot opens the drawing manager");
  assert.match(inspector, /onEditDrawing/, "the spot's edit action is wired");
  assert.match(inspector, /guard\.message/, "a candidate group's state guard is shown");
  assert.match(workbench, /managerFromSpot/, "the manager remembers it was opened from a spot");
  assert.match(workbench, /function backToSpot/, "the manager can return to the spot");
  assert.match(workbench, /manager\.setBack/, "the manager gets its Back to spot action");
  assert.match(workbench, /showSpotManager/, "the spot opens the existing manager flows");
  assert.match(workbench, /stateVocabularyGuard\(engine\.groups, group, vocabulary\)/, "Prepare refuses a guaranteed blank");
  assert.match(manager, /setBack/, "the drawing manager can show Back to spot");
  assert.match(manager, /SPOT_BACK_LABEL/, "Back to spot uses the shared plain label");
  assert.match(workbench, /onOpenLibrary:[\s\S]*?engine\.styleOf\(group, surface\)/, "open in library keeps the slot surface's current style");
  assert.match(inspector, /APP_DRAWN_PANEL/, "the bespoke/app-drawn refusal is shown");
  assert.match(inspector, /STRUCTURE_BOUNDARY/, "the no-creation boundary is visible where assignment happens");
  assert.match(inspector, /system palette is used/, "the skin/surface picker is gone");
  const slotInspectorBody = inspector.slice(
    inspector.indexOf("export function slotInspector"),
    inspector.indexOf("const FORM_SURFACES"),
  );
  assert.doesNotMatch(slotInspectorBody, /skin.*dropdown|surface.*dropdown/i, "the slot inspector builds no skin/surface selector");
  assert.match(manager, /export function Manager\(/, "the manager is a pane, not a popover");
  assert.match(manager, /showDrawing\(/, "the manager opens a library drawing");
  assert.match(manager, /openDrawing\(groupOf\(model\), tile\.state, style, model\.surface\)/, "a state tile navigates to that drawing");
  assert.match(manager, /PIN_SCOPES/, "the placeholder editor offers the pin scopes");
  assert.match(manager, /This drawing/, "the drawing scope is named");
  assert.match(manager, /All states in this style/, "the style-wide scope is named");
  assert.match(manager, /Whole group/, "the group scope is named");
  assert.match(engine, /stageScopedTokens/, "the engine stages scoped pin edits");
  assert.match(engine, /groupPin/, "the engine has a group-scope pin op");
  assert.match(engine, /group pin \(staged\)/, "the group pin origin is stated");
  assert.match(verbs, /mappingSetArgv/, "the mapping argv is a pure builder");
  assert.match(saveGio, /case "groupPin"/, "save runs the group-scope mapping set");
  assert.match(saveGio, /mappingSet\(\{[\s\S]*?group: write\.group,[\s\S]*?placeholder: write\.token,[\s\S]*?token: write\.value,[\s\S]*?\}\)/, "save writes the group pin without --variant");
  assert.match(engine, /pinUnset/, "the engine has a variant unset op");
  assert.match(engine, /groupPinUnset/, "the engine has a group unset op");
  assert.match(manager, /computed - no pin/, "the computed choice is the unpin");
  assert.match(verbs, /mappingUnsetArgv/, "the mapping unset argv is a pure builder");
  assert.match(saveGio, /case "pinUnset"/, "save runs the variant-scope mapping unset");
  assert.match(saveGio, /case "groupPinUnset"/, "save runs the group-scope mapping unset");
  assert.match(
    saveGio,
    /mappingUnset\(\{[\s\S]*?group: write\.group,[\s\S]*?variant: write\.variant,[\s\S]*?placeholder: write\.token,[\s\S]*?\}\)/,
    "the variant unset passes --variant",
  );
  assert.match(manager, /surface-owned \(read-only\)/, "COLOR_FOREGROUND is surface-owned");
  const bench = stripComments(readText("ui", "workbench", "Bench.tsx"));
  assert.match(bench, /Apply to:/, "the color editor has an in-window apply scope selector");
  assert.match(bench, /This drawing/, "drawing scope stays available");
  assert.match(
    bench,
    /All drawings in the \$\{selectedStyle\} style \(\$\{styleCount\}\)/,
    "the style scope names the style and its drawing count",
  );
  assert.match(bench, /Defined for the \$\{selectedStyle\} style/, "the style-defined rules section is rendered");
  assert.match(bench, /styleMappingSummary\(/, "style rules use human summaries, not token names");
  assert.match(bench, /chooseColor\(option\.role\)/, "clicking a palette role applies it immediately");
  assert.match(bench, /chooseColor\(""\)/, "clicking automatic surface ink applies it immediately");
  assert.match(bench, /function applyColorNow\(/, "color clicks apply through the engine immediately");
  assert.match(
    bench,
    /colorTokenChoice\([\s\S]*?scope: "style",\s*shapeId: targetId/,
    "style color clicks use the style token choice",
  );
  assert.match(
    bench,
    /colorTokenChoice\([\s\S]*?addPlaceholder\(\{[\s\S]*?scope: "style",\s*style: selectedStyle/,
    "style color clicks apply via addPlaceholder immediately",
  );
  assert.match(
    bench,
    /valueInput\.connect\("changed"[\s\S]*?commitOpacity\(addValue, "live"\)/,
    "valid opacity edits apply live while typing",
  );
  assert.match(
    bench,
    /valueInput\.connect\("activate"[\s\S]*?commitOpacity\(addValue, "enter"\)/,
    "Enter applies the opacity value",
  );
  assert.match(bench, /commitOpacity\(currentText, "attr"\)/, "changing the opacity attribute applies the current value");
  assert.match(bench, /scheduleTypingRender\(/, "live opacity rebuilds preserve the entry");
  assert.match(bench, /grab_focus\(\)[\s\S]*?set_position\(/, "live opacity restores focus and caret");
  assert.match(bench, /parseOpacityDraft\(/, "invalid/intermediate opacity drafts are not applied");
  assert.doesNotMatch(
    bench,
    /addHoverPreview|hoverColor|colorPreviewText/,
    "hover handlers never rewrite layout-affecting status label text",
  );
  assert.doesNotMatch(bench, /motion\.connect\("enter"/, "no pointer-enter text swap remains in the editor");
  assert.match(
    bench,
    /afterLine = new Gtk\.Label\(\{[\s\S]*?css_classes: \["wb-pe-note", "wb-pe-status"\]/,
    "the status line uses a dedicated fixed-geometry style",
  );
  assert.match(bench, /const STATUS_LINES = \d+;[\s\S]*?const STATUS_HEIGHT = \d+;/, "status geometry constants are pinned");
  assert.match(bench, /afterLine\.set_lines\(STATUS_LINES\)/, "the status label reserves a fixed line count");
  assert.match(bench, /afterLine\.set_ellipsize\(Pango\.EllipsizeMode\.END\)/, "overflow status text ellipsizes in place");
  assert.match(bench, /afterLine\.set_wrap_mode\(Pango\.WrapMode\.WORD_CHAR\)/, "status text wraps inside its fixed region");
  assert.match(bench, /afterLine\.set_size_request\(-1, STATUS_HEIGHT\)/, "the status label has a fixed height request");
  assert.match(bench, /afterLine\.set_hexpand\(true\)/, "the status label fills a stable width");
  assert.match(bench, /errorLabel\.set_lines\(ERROR_LINES\)[\s\S]*?errorLabel\.set_size_request\(-1, ERROR_HEIGHT\)/, "the inline error line is fixed-height too");
  assert.doesNotMatch(bench, /errorLabel\.set_visible\(addError !== ""\)/, "error text never toggles layout visibility");
  assert.match(
    bench,
    /picture\.set_paintable\(textureForSvg\(svg, SHAPE_PREVIEW_SIZE\)\)/,
    "preview picture hover only swaps the paintable at a fixed size",
  );
  assert.match(
    css,
    /\.wb-pe-status\s*\{[^}]*min-height:\s*\d+px;/,
    "the status slot reserves its height in CSS",
  );
  assert.match(
    css,
    /\.wb-pe-error\s*\{[^}]*min-height:\s*\d+px;/,
    "the error slot reserves its height in CSS",
  );
  const roleHover = css.slice(
    css.indexOf(".wb-pe-role:hover"),
    css.indexOf("}", css.indexOf(".wb-pe-role:hover")) + 1,
  );
  assert.match(roleHover, /border-color:/, "role hover keeps border-color feedback");
  assert.doesNotMatch(roleHover, /padding|margin|border-width|min-height|font-size/, "role hover CSS is geometry-neutral");
  assert.match(copy, /colorChangeStatus\(/, "drawing color transitions have a pure copy helper");
  assert.match(copy, /opacityChangeStatus\(/, "drawing opacity transitions have a pure copy helper");
  assert.match(copy, /styleColorChangeStatus\(/, "style color transitions name style, count and part");
  assert.match(copy, /styleOpacityChangeStatus\(/, "style opacity transitions use human attr copy");
  assert.match(copy, /revertedStatus\(/, "the reverted status line has a pure copy helper");
  assert.match(copy, /Reverted: \$\{subject\} back to \$\{before\}/, "revert status copy is pinned");
  assert.match(copy, /styleRuleRemovedStatus\(/, "style rule removal has a pure status helper");
  assert.match(copy, /STYLE_RULE_NO_FALLBACK/, "the no-fallback refusal copy is pinned");
  assert.match(
    copy,
    /Cannot remove this style color because the drawing has no fallback color\./,
    "the no-fallback refusal copy is clear and pinned",
  );
  assert.match(
    copy,
    /the drawing is back to its previous color/,
    "the removed style rule status says the drawing is back to its previous color",
  );
  assert.match(engine, /removeStylePinResult\(/, "the engine exposes a typed style-rule removal result");
  assert.match(engine, /styleApplyUndos/, "the engine keeps per-rule style-apply undo records");
  assert.match(engine, /undoStyleApplyTemplates\(/, "Remove reverses the apply's template rewrites");
  assert.match(engine, /restoreStyleRemovedPins\(/, "Remove restores variant pins the apply deleted");
  assert.match(engine, /restoreStyleTokenStaging\(/, "Remove restores the prior style/token staging");
  assert.match(engine, /styleRemoveWouldUnresolve\(/, "saved rules are checked for a fallback before removal");
  assert.match(
    engine,
    /STYLE_RULE_NO_FALLBACK/,
    "an unsafe saved-rule removal refuses with clear copy",
  );
  assert.match(bench, /engine\.removeStylePinResult\(/, "the Remove button uses the typed result");
  assert.match(bench, /styleRuleRemovedStatus\(/, "the Remove button reports the restored status");
  assert.match(bench, /styleRemoveStatus/, "the status line shows the removed-rule status");
  assert.match(bench, /result\.reason \?\?/, "a refused Remove surfaces its reason inline and as a toast");
  assert.match(
    engine,
    /private clearVariantStagedPin\(groupName: string, variant: string, token: string\): void/,
    "drawing-scope clearing targets only one variant row",
  );
  assert.match(
    engine,
    /private clearStyleStagedPin\(groupName: string, style: string, token: string\): void/,
    "style-scope clearing targets only one style layer",
  );
  assert.match(
    engine,
    /clearVariantStagedPin\(args\.group, args\.variant, token\)/,
    "the addPlaceholder drawing path clears only the variant layer",
  );
  assert.match(
    engine,
    /clearStyleStagedPin\(groupName, style, ctx\.token\)/,
    "style apply replaces only its style layer",
  );
  assert.match(
    engine,
    /for \(const row of rows\) this\.clearVariantStagedPin\(groupName, row\.name, ctx\.token\)/,
    "style apply drops staged variant pins only inside the style",
  );
  assert.match(
    engine,
    /clearStyleStagedPin\(groupName, style, token\)/,
    "removing a style rule clears only its style layer",
  );
  assert.match(
    engine,
    /const laterVariant = this\.captureVariantTokenStaging\(groupName, token\)/,
    "style Remove undo captures later variant overrides",
  );
  assert.match(
    engine,
    /this\.reapplyVariantTokenStaging\(groupName, token, laterVariant\)/,
    "style Remove undo keeps later variant overrides",
  );
  assert.match(
    engine,
    /const stagedVariant =/,
    "token fields derive scope from the row's own layer",
  );
  assert.match(
    bench,
    /rightCol\.append\(buildAssign\(\)\);\s*section\.append\(editor\);\s*const stylePins = engine\.styleMappingsOf\(groupId, selectedStyle\);/,
    "the Defined for the style card is computed outside the drawing/apply-scope editor",
  );
  assert.match(engine, /captureStaging\(\)/, "the engine captures staging for revert");
  assert.match(engine, /restoreStaging\(snapshot: WorkbenchStagingSnapshot\)/, "the engine restores a staging snapshot");
  assert.match(engine, /this\.stagedPlaceholders = cloneStaging\(snapshot\.stagedPlaceholders\)/, "revert restores staged placeholder rewrites");
  assert.match(engine, /this\.stagedStyleTokens = cloneStaging\(snapshot\.stagedStyleTokens\)/, "revert restores staged style pins");
  assert.match(bench, /engine\.captureStaging\(\)/, "the bench snapshots staging before an immediate apply");
  assert.match(bench, /engine\.restoreStaging\(change\.snapshot\)/, "the Revert button restores the exact pre-apply snapshot");
  assert.match(bench, /lastApplied/, "the bench tracks the last applied change");
  assert.match(bench, /lastReverted/, "the bench reports the reverted state");
  assert.match(bench, /button\("Revert",/, "the inline Revert button is rendered");
  assert.match(bench, /revertButton\.set_visible\(lastApplied !== null/, "Revert appears after an applied change");
  assert.match(bench, /colorChangeStatus\(/, "status lines show drawing color before→after");
  assert.match(bench, /opacityChangeStatus\(/, "status lines show drawing opacity before→after");
  assert.match(bench, /styleColorChangeStatus\(/, "status lines show style color before→after");
  assert.match(bench, /styleOpacityChangeStatus\(/, "status lines show style opacity before→after");
  assert.match(bench, /revertedStatus\(/, "the status line reports the reverted state");
  assert.match(bench, /let applyScope: "drawing" \| "style" = "drawing";/, "drawing scope is the default");
  assert.doesNotMatch(bench, /applyButton|applyLabel|wb-pe-primary/, "the color/opacity editor has no Apply button");
  assert.doesNotMatch(bench, /After applying/, "the status line describes current/immediate state");
  assert.doesNotMatch(bench, /\{\{/, "the bench shows no {{TOKEN}} placeholder names");
  assert.doesNotMatch(
    bench,
    /Gtk\.DropDown|Gtk\.MenuButton|Gtk\.Popover|Gtk\.FileDialog/,
    "the bench never uses native GTK popups or dialogs",
  );
  assert.match(engine, /stylePin/, "the engine has a style-scope pin op");
  assert.match(engine, /stylePinUnset/, "the engine has a style-scope unset op");
  assert.match(engine, /style_mappings/, "the engine persists the style layer");
  assert.match(verbs, /style\?: string/, "the mapping argv carries an optional --style");
  assert.match(saveGio, /case "stylePin"/, "save runs the style-scope mapping set");
  assert.match(saveGio, /case "stylePinUnset"/, "save runs the style-scope mapping unset");
  assert.match(
    saveGio,
    /mappingSet\(\{[\s\S]*?group: write\.group,[\s\S]*?style: write\.style,[\s\S]*?placeholder: write\.token,[\s\S]*?token: write\.value,[\s\S]*?\}\)/,
    "the style pin passes --style",
  );
  assert.match(
    saveGio,
    /mappingUnset\(\{[\s\S]*?group: write\.group,[\s\S]*?style: write\.style,[\s\S]*?placeholder: write\.token,[\s\S]*?\}\)/,
    "the style unset passes --style",
  );
  assert.match(engine, /withOpacityPlaceholder/, "OPACITY_* insertion uses the shape writer");
  assert.match(engine, /opacityAttrs/, "the add form offers the opacity attributes");
  assert.doesNotMatch(engine, /OPACITY_BLOCKED/, "the retired OPACITY refusal is gone");
  assert.doesNotMatch(manager, /wiringWidget|WiringHint|consumerOf/, "the declaration wiring panel is gone");
  assert.doesNotMatch(manager, /Gtk\.Popover|popdown\(|popup\(\)/, "the manager does not pop up");
  assert.match(descriptor, /bar layout descriptor not found - start the bar/, "the honest missing notice is pinned");
  assert.match(css, /\.wb-inv-row\b/, "the library tree has its own row style");
  assert.match(css, /\.wb-inspector\b/, "the inspectors have a visible style");
  assert.match(css, /\.wb-tab\b/, "the library/consumers/manifest tabs are styled");
  assert.match(css, /\.wb-help\b/, "the help panel has its own style");
  assert.match(app, /css:\s*style,/, "the workbench uses the one app sheet");
});

test("the edit target is persistent, validated and named in the footer", () => {
  const inputs = stripComments(readText("lib", "inputs.ts"));
  const targets = stripComments(readText("lib", "targets.ts"));
  const store = stripComments(readText("lib", "target-store.ts"));
  const copy = stripComments(readText("lib", "workbench", "copy.ts"));
  const workbench = stripComments(readText("ui", "workbench", "Workbench.ts"));
  const editor = stripComments(readText("ui", "EditorWindow.tsx"));
  const route = stripComments(readText("lib", "workbench", "save-route.ts"));

  // The saved choice lives in XDG state: durable across tags and outside the
  // installed app unit (whose config dir is a symlink into the tag).
  assert.match(inputs, /targetSettingsPath\(/);
  assert.match(inputs, /legacyTargetSettingsPath\(/);
  assert.match(inputs, /get_user_state_dir\(\)/);
  assert.match(inputs, /get_user_config_dir\(\)/);
  assert.match(inputs, /stateTargetPath\(/);
  assert.match(inputs, /legacyTargetPath\(/);
  assert.match(inputs, /readSavedTarget\(/);
  assert.match(inputs, /writeSavedTarget\(/);
  assert.match(inputs, /chooseTarget\(/);
  assert.match(inputs, /isValidRepoRoot\(/);
  assert.match(targets, /parseSavedTarget/);
  assert.match(targets, /serializeSavedTarget/);
  assert.match(targets, /chooseTarget/);
  assert.match(targets, /isAssetsRepoRoot/);

  // The store writes state only, verifies the bytes and gates migration on a
  // real file in a real writable (non-symlink) directory.
  assert.match(store, /statePath/);
  assert.match(store, /legacyPath/);
  assert.match(store, /isSymlink\(/);
  assert.match(store, /isWritableDir\(/);
  assert.match(store, /could not write/);
  assert.match(store, /could not verify/);
  const writeBody = store.slice(store.indexOf("private write("));
  assert.match(writeBody, /statePath/);
  assert.doesNotMatch(writeBody, /legacy/, "a save never targets the legacy config path");

  // The footer always names the target; the control changes + persists it.
  assert.match(copy, /TARGET_EDIT_LABEL/);
  assert.match(copy, /TARGET_USE_SPINE_LABEL/);
  assert.match(copy, /installed spine \(temporary - provisioning reverts it\)/);
  assert.match(copy, /targetFooterLabel/);
  assert.match(
    copy,
    /Kept in the repo\. Package as release \(tag \+ pin\) is the step that makes it permanent\./,
    "the repo promotion note is the plain next step",
  );
  assert.match(
    copy,
    /Try it: Apply to desktop is live now and the next provision reverts it\./,
    "the temporary path says it reverts",
  );
  assert.match(copy, /savePromotionNote/);
  assert.match(workbench, /targetFooterLabel\(/);
  assert.match(workbench, /savePromotionNote\(/);
  assert.match(workbench, /TARGET_EDIT_LABEL/);
  assert.match(workbench, /TARGET_USE_SPINE_LABEL/);
  assert.match(workbench, /TARGET_CHOOSE_REPO_LABEL/);
  assert.match(workbench, /isValidRepoRoot\(/);
  assert.match(workbench, /select_folder\(/);
  assert.match(workbench, /onChangeTarget\(/);
  assert.match(editor, /writeSavedTarget\(/);
  assert.match(editor, /setRepoRoot\(/);

  // Durability: repo mirrors the spine; spine only warns.
  assert.match(route, /resolveSaveRoute/);
  assert.match(route, /SPINE_TARGET_WARNING/);
  assert.match(workbench, /resolveSaveRoute\(/);
  assert.match(workbench, /mirror: route\.mirror/);
  assert.match(
    workbench,
    /route\.warning === undefined \? \[\] : \[route\.warning\]/,
    "the spine warning reaches the save status",
  );
  // The legacy file-chooser/dialog state guard stays.
  assert.doesNotMatch(workbench, /Gtk\.FileChooser|choosePath|onDialogOpenChange/);
});

test("the workbench fills the window and scrolls the right pane and drawer", () => {
  const workbench = stripComments(readText("ui", "workbench", "Workbench.ts"));
  const css = stripComments(readText("style.css"));

  // The workbench root is the vexpand child of its window, and the body fills
  // it; both panes vexpand inside the body.
  assert.match(
    workbench,
    /const root = new Gtk\.Box\(\{[\s\S]*?vexpand: true,[\s\S]*?\}\)/,
    "the workbench root fills its window",
  );
  const body = workbench.slice(workbench.indexOf("const body = new Gtk.Box"), workbench.indexOf("const left = new Gtk.Box"));
  assert.match(body, /orientation: Gtk\.Orientation\.HORIZONTAL/, "the body is a horizontal split");
  assert.match(body, /vexpand: true/, "the body vexpands");
  assert.match(workbench, /const left = new Gtk\.Box\(\{[\s\S]*?vexpand: true/, "the left tree fills the body");
  assert.match(workbench, /treeScroll\.set_child\(treeHost\)/, "the left tree has its own scroll");
  assert.match(workbench, /css_classes: \["wb-inv-scroll"\]/, "the tree scroll carries its pane class");
  assert.match(workbench, /stack\.append\(body\)/, "the body is parented by the overlay stack once");
  assert.doesNotMatch(workbench, /root\.append\(body\)/, "the body is not also parented by the root");
  assert.match(workbench, /overlay\.set_child\(stack\)/, "the overlay hosts the body stack");

  // The right pane (inspector + drawing manager) scrolls inside the pane.
  const rightPane = workbench.slice(
    workbench.indexOf("const rightPane = new Gtk.ScrolledWindow"),
    workbench.indexOf("body.append(left)"),
  );
  assert.match(rightPane, /hscrollbar_policy: Gtk\.PolicyType\.NEVER/, "the right pane never scrolls sideways");
  assert.match(rightPane, /vscrollbar_policy: Gtk\.PolicyType\.AUTOMATIC/, "the right pane scrolls vertically when needed");
  assert.match(rightPane, /hexpand: true/, "the right pane expands horizontally");
  assert.match(rightPane, /vexpand: true/, "the right pane expands vertically");
  assert.match(rightPane, /css_classes: \["wb-manager-pane"\]/, "the right pane keeps its pane class");
  assert.match(workbench, /rightPane\.set_child\(right\)/, "the inspector/manager host is inside the scroller");
  assert.match(workbench, /body\.append\(rightPane\)/, "the right scroller is appended to the body");

  // The drawer is a hidden-by-default revealer with a capped scroller.
  assert.match(workbench, /const DRAWER_MAX_HEIGHT = \d+;/, "the drawer cap is a named constant");
  assert.match(
    workbench,
    /const drawerRevealer = new Gtk\.Revealer\(\{[\s\S]*?reveal_child: false/,
    "the drawer revealer starts hidden",
  );
  assert.match(workbench, /drawerRevealer\.set_child\(drawer\)/, "the drawer sits inside its revealer");
  assert.match(workbench, /max_content_height: DRAWER_MAX_HEIGHT/, "the drawer scroller is capped");
  assert.match(
    workbench,
    /reviewButton\.connect\("clicked", \(\) => \{[\s\S]*?drawerRevealer\.set_reveal_child/,
    "review changes toggles the revealer",
  );
  assert.match(workbench, /root\.append\(drawerRevealer\)/, "the drawer is a bottom panel before the footer");
  assert.match(workbench, /drawerRevealer\.set_reveal_child\(true\)/, "saving opens the drawer with the revealer");
  assert.doesNotMatch(
    workbench,
    /const rightPane = new Gtk\.ScrolledWindow\(\{[\s\S]*?height_request/,
    "the right pane has no fixed height",
  );

  // CSS: the panes fill and none of them reintroduces a fixed height gap.
  for (const rule of ["wb-inv-body", "wb-manager-pane", "wb-drawer"]) {
    const match = css.match(new RegExp(`\\.${rule}\\s*\\{[^}]*\\}`));
    assert.ok(match, `.${rule} has a rule`);
    assert.doesNotMatch(match[0], /min-height|height\s*:/, `.${rule} has no fixed height`);
  }
  assert.match(css, /\.wb-manager-inner\b/, "the right pane host is styled");
  assert.match(css, /\.wb-drawer-scroll\b/, "the capped drawer scroller is styled");
});

test("the right pane preserves scroll across in-place rebuilds and resets on navigation", () => {
  const bench = stripComments(readText("ui", "workbench", "Bench.tsx"));

  assert.match(bench, /const rightScroll = new Gtk\.ScrolledWindow\(/, "the right pane has its own scroller");
  assert.match(bench, /rightScroll\.set_child\(right\)/, "the pane host is the scrolled child");
  assert.match(bench, /function renderAll\(\): void \{[\s\S]*?renderPane\(\);/, "every rebuild goes through renderPane");
  assert.equal((bench.match(/clearHost\(right\)/g) ?? []).length, 1, "only renderPane clears the right pane");

  // Pane identity: New icon, icon group (state/style/drawing independent), or
  // place slot. In-icon interactions leave it unchanged; navigation changes it.
  assert.match(bench, /function rightPaneIdentity\(\): string \{/, "the pane has a documented identity helper");
  const identityFn = bench.slice(
    bench.indexOf("function rightPaneIdentity()"),
    bench.indexOf("function cancelPendingRightScroll()"),
  );
  assert.match(identityFn, /if \(newIconOpen\) return "new-icon";/, "New icon is its own pane identity");
  assert.match(identityFn, /if \(selectedGroup !== null\) return `icon\|\$\{selectedGroup\}`;/, "icon identity names only the group");
  assert.doesNotMatch(
    identityFn,
    /selectedStyle|selectedState|stylesOf|stateKeys|engine\./,
    "icon identity ignores state/style/drawing changes",
  );
  assert.match(
    identityFn,
    /`place\|\$\{slot\.consumer\}\|\$\{slot\.panel\}\|\$\{slot\.id\}`/,
    "place identity names consumer/panel/slot",
  );

  // Genuine context switches change the identity and reset the pane to top:
  // another sidebar icon/group, a place row, or the New icon wizard.
  assert.match(bench, /row\.connect\("clicked", \(\) => selectIcon\(groupId\)\)/, "sidebar icon row navigates via selectIcon");
  assert.match(bench, /selectedGroup = groupId;\s*selectedSlot = null;[\s\S]*?renderAll\(\)/, "selectIcon switches the pane identity");
  assert.match(bench, /row\.connect\("clicked", \(\) => selectPlace\(consumer, panelLabel, slot\)\)/, "sidebar place row navigates via selectPlace");
  assert.match(bench, /selectedSlot = slot;[\s\S]*?selectedGroup = null;[\s\S]*?renderAll\(\)/, "selectPlace switches to the place pane identity");
  assert.match(bench, /newIconOpen = true;\s*selectedGroup = null;[\s\S]*?renderAll\(\)/, "openNewIcon switches to the New icon identity");

  // In-icon controls (Its drawings cells, style/default/category overrides,
  // + Style form, state pills) rebuild through renderAll() while the
  // rightPaneIdentity() stays icon|<group>, so scroll is preserved.
  assert.equal(
    (bench.match(/selectedState = state;\s*selectedStyle = style;\s*renderAll\(\);/g) ?? []).length,
    2,
    "drawn and missing drawing cells select state/style in place through renderAll()",
  );
  assert.match(
    bench,
    /engine\.setDefaultStyle\(groupId, style\)[\s\S]*?renderAll\(\);/,
    "default drawing selection rebuilds in place",
  );
  assert.match(
    bench,
    /engine\.setCategoryStyle\(groupId, category, style\)[\s\S]*?renderAll\(\);/,
    "category style override rebuilds in place",
  );
  assert.match(
    bench,
    /engine\.unsetCategoryStyle\(groupId, category\);[\s\S]*?renderAll\(\);/,
    "category style reset rebuilds in place",
  );
  assert.match(bench, /button\("\+ Style", "wb-axisbtn", \(\) => openAddStyle\(groupId\)\)/, "+ Style opens the inline form");
  assert.match(bench, /function openAddStyle\(groupId: string\): void \{[\s\S]*?renderAll\(\);/, "openAddStyle rebuilds in place");
  assert.match(bench, /function addStyle\(groupId: string\): void \{[\s\S]*?selectedStyle = name;[\s\S]*?renderAll\(\);/, "addStyle changes style in place");
  assert.match(
    bench,
    /substitutionMenu\(groupId, state, style, info\.current, info\.explicit, renderAll\)/,
    "missing-cell dropdown changes use renderAll()",
  );
  assert.match(
    bench,
    /selectedState = candidate;\s*resetAddDraft\(\);\s*renderAll\(\);/,
    "state pill switches state in place without changing pane identity",
  );

  // renderPane captures the adjustment position before clearHost and only
  // restores it when the identity is unchanged; a navigation resets to top.
  assert.match(
    bench,
    /function renderPane\(\): void \{[\s\S]*?const identity = rightPaneIdentity\(\);[\s\S]*?const samePane = identity === rightPaneKey;[\s\S]*?const adjustment = rightScroll\.get_vadjustment\(\);[\s\S]*?const previousScroll =[\s\S]*?clearHost\(right\);/,
    "renderPane captures identity and scroll before clearing the host",
  );
  assert.match(
    bench,
    /clearHost\(right\);[\s\S]*?right\.append\([\s\S]*?rightPaneKey = identity;[\s\S]*?samePane && previousScroll > 0\) restoreRightScrollAfterLayout\(previousScroll\);[\s\S]*?else if \(!samePane\) postAdjustment\.set_value\(postAdjustment\.get_lower\(\)\);/,
    "renderPane restores same-pane scroll after append and resets other panes",
  );

  // Restoration waits for GTK layout to publish the new range and clamps to
  // the new maximum (setting value before allocation would clamp to 0).
  assert.match(
    bench,
    /function restoreRightScrollAfterLayout\(target: number\): void \{/,
    "scroll restoration has a named post-layout helper",
  );
  assert.match(
    bench,
    /adjustment\.connect\("changed", \(\) => apply\(false\)\)/,
    "restoration listens for the new adjustment range",
  );
  assert.match(
    bench,
    /GLib\.idle_add\(GLib\.PRIORITY_DEFAULT_IDLE,[\s\S]*?apply\(true\)/,
    "restoration settles on a post-layout idle fallback",
  );
  assert.match(bench, /if \(!final && max <= lower\) return;/, "restoration ignores the empty cleared range");
  assert.match(
    bench,
    /Math\.max\(lower, adjustment\.get_upper\(\) - adjustment\.get_page_size\(\)\)/,
    "restoration clamps to upper - page_size",
  );
  assert.match(bench, /adjustment\.set_value\(Math\.min\(target, max\)\)/, "restoration sets the clamped target");

  // The shape-click and palette-color paths rebuild through renderAll(), so
  // they inherit the preserving renderPane() path instead of clearing right.
  assert.match(
    bench,
    /shapeSelection = next;\s*addError = "";\s*renderAll\(\);/,
    "preview shape click selects and rebuilds in place",
  );
  assert.match(
    bench,
    /shapeSelection = shape\.id;\s*addError = "";\s*renderAll\(\);/,
    "shapes-list click selects and rebuilds in place",
  );
  assert.match(
    bench,
    /chooseColor = \(color: string\) => \{[\s\S]*?renderAll\(\);/,
    "palette color click applies and rebuilds in place",
  );
});

test("no user-facing workbench string carries developer jargon", () => {
  const banned = /phase 2|deferred|descriptive-only|honest structure note|HONEST_STRUCTURE_NOTE/i;
  for (const [name, source] of [
    ["lib/workbench/copy.ts", readText("lib", "workbench", "copy.ts")],
    ["lib/workbench/apply.ts", readText("lib", "workbench", "apply.ts")],
    ["lib/workbench/engine.ts", readText("lib", "workbench", "engine.ts")],
    ["ui/workbench/Workbench.ts", readText("ui", "workbench", "Workbench.ts")],
    ["ui/workbench/Inspector.ts", readText("ui", "workbench", "Inspector.ts")],
    ["ui/workbench/Manager.ts", readText("ui", "workbench", "Manager.ts")],
  ]) {
    const clean = stripComments(source);
    const literals = [...clean.matchAll(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g)].map(
      (match) => match[0],
    );
    assert.notEqual(literals.length, 0, `${name}: no UI strings found to scan`);
    assert.doesNotMatch(literals.join("\n"), banned, `${name}: developer jargon in a user-facing string`);
    assert.doesNotMatch(clean, /HONEST_STRUCTURE_NOTE/, `${name}: the old honest-note name is back`);
  }
});

test("the desktop mirror, its panel stack and zoom are deleted", () => {
  for (const gone of [
    ["ui", "workbench", "Canvas.ts"],
    ["ui", "workbench", "Popover.ts"],
    ["ui", "workbench", "icon-source.ts"],
    ["ui", "workbench", "Inventory.ts"],
    ["lib", "workbench", "panels.ts"],
    ["lib", "workbench", "inventory.ts"],
    ["lib", "workbench", "consumers.ts"],
  ]) {
    assert.equal(existsSync(join(ROOT, ...gone)), false, `${gone.join("/")} is dead canvas code`);
  }
  const layout = stripComments(readText("lib", "workbench", "layout.ts"));
  const engine = stripComments(readText("lib", "workbench", "engine.ts"));
  const css = stripComments(readText("style.css"));
  const window = stripComments(readText("ui", "EditorWindow.tsx"));
  assert.doesNotMatch(layout, /SCENE|ZOOM_MODES|zoomScale|ZoomMode/, "the scene/zoom geometry is gone");
  assert.doesNotMatch(engine, /setZoom|zoomMode|panelVisible|togglePanel|setPanelOpen/, "the canvas chrome state is gone");
  assert.doesNotMatch(css, /\.wb-stage\b|\.wb-wallpaper\b|\.wb-viewport\b|\.wb-host-surface\b|\.wb-zbtn\b/, "the canvas-only styles are gone");
  assert.doesNotMatch(window, /workbenchEscape|registerEscape/, "the window no longer routes Esc to a canvas");
  assert.match(window, /Gdk\.KEY_Escape[\s\S]*?self\.hide\(\)/, "Esc still hides the window");
});

test("the window size comes from the ags-icme layout tokens", () => {
  const window = readText("ui", "EditorWindow.tsx");
  assert.match(
    window,
    /appearance\.value\("layout\.ags-icme\.root-width", 1280\)/,
    "the root width token keeps the pre-v2 1280 fallback",
  );
  assert.match(
    window,
    /appearance\.value\("layout\.ags-icme\.root-height", 800\)/,
    "the root height token keeps the pre-v2 800 fallback",
  );
  assert.match(window, /default_width=\{rootWidth\.peek\(\)\}/);
  assert.match(window, /default_height=\{rootHeight\.peek\(\)\}/);
  assert.doesNotMatch(window, /default_width=\{1280\}|default_height=\{800\}/);
});

test("main registers the window before appearance work and fails closed", () => {
  // BUG-004: the AGS bus name is claimed before `main()`, so the window has
  // to be registered as early as possible. A construction throw must release
  // the bus name (quit) instead of leaving a windowless instance that answers
  // ToggleWindow with "no window registered".
  const main = stripComments(
    functionBody(readText("app.tsx"), "main()"),
  );
  const register = main.indexOf("addWindow(EditorWindow(monitor, appearance))");
  const apply = main.indexOf("appearance.apply()");
  assert.notEqual(register, -1, "main registers the one editor window");
  assert.notEqual(apply, -1, "main still applies the composed appearance");
  assert.ok(
    register < apply,
    "the window is registered before appearance.apply() can delay/throw",
  );
  assert.match(main, /catch\s*\(error\)[\s\S]*?app\.quit\(\)/, "a failed construction quits the instance");
});

// ── 4. The live handler is the v3 pending-preserving one ───────────────────

test("app.tsx registers the v3 appearance-refresh handler", () => {
  const app = readText("app.tsx");
  assert.match(app, /from\s+"ags-platform\/ports\/appearance-refresh"/);
  assert.match(app, /import\s+\{\s*APPEARANCE_REFRESH_COMMAND,\s*createAppearanceRefreshHandler\s*,?\s*\}/);
  assert.match(
    app,
    /const appearanceRefresh = createAppearanceRefreshHandler\(appearance,\s*async\s*\(\)\s*=>\s*\{[\s\S]*?await\s+refreshEditorPalette\(\)[\s\S]*?return\s+result;[\s\S]*?\}\);/,
    "the handler awaits the editor's refresh and returns its result",
  );
  assert.match(app, /requestHandler\(argv: string\[\], res: \(response: string\) => void\)/);
  assert.match(app, /argv\[0\] === APPEARANCE_REFRESH_COMMAND/);
  assert.match(app, /appearanceRefresh\(argv, res\)/);
  assert.match(app, /handleEditorRequest\(\s*argv,/);
  assert.doesNotMatch(
    app,
    /theme\.apply|skin\.apply/,
    "the platform helper re-applies the whole appearance",
  );
  assert.doesNotMatch(
    app,
    /wallpaper\.state|WALLPAPER_STATE_TOPIC/,
    "the runtime command is the only palette trigger",
  );
});

test("the v3 refresh defers during save and in-flight work, and is fingerprint-idempotent", () => {
  const window = readText("ui", "EditorWindow.tsx");
  const refresh = functionBody(window, "async function refreshEditorPaletteNow");

  assert.match(refresh, /if \(saving\(\)\) return \{ status: "deferred", reason: /);
  assert.match(refresh, /if \(schemeRefreshing\) \{/);
  assert.match(refresh, /return \{ status: "deferred", reason: "a show refresh is in progress" \}/);
  assert.doesNotMatch(refresh, /status: "busy"/);
  assert.match(refresh, /const roles = providerRoles\(\)/);
  assert.match(refresh, /const fp = paletteFingerprint\(roles\)/);
  assert.match(refresh, /if \(fp === paletteFp\) return \{ status: "applied" \}/);
  assert.match(refresh, /paletteFp = fp/);
  assert.match(refresh, /schemeRefreshing = true/);
  assert.match(refresh, /setPalette\(roles\)/);
  assert.match(refresh, /await refreshShow\(\)/);
  assert.match(refresh, /return \{ status: "applied" \}/);
  assert.match(refresh, /finally \{\s*schemeRefreshing = false/);
  assert.match(window, /refreshPalette = refreshEditorPaletteNow/);
});

test("the refresh never clears pending edits, selection or loaded inputs", () => {
  const window = readText("ui", "EditorWindow.tsx");
  const refresh = functionBody(window, "async function refreshEditorPaletteNow");
  const show = functionBody(window, "async function refreshShow");

  for (const [name, body] of [
    ["refreshEditorPaletteNow", refresh],
    ["refreshShow", show],
  ]) {
    assert.doesNotMatch(body, /setPending\(/, `${name} must not clear mapping pendings`);
    assert.doesNotMatch(body, /setVocabPending\(/, `${name} must not clear vocabulary pendings`);
    assert.doesNotMatch(body, /setTemplatePending\(/, `${name} must not clear template pendings`);
    assert.doesNotMatch(body, /setNewPlaceholders\(/, `${name} must not clear new placeholders`);
    assert.doesNotMatch(body, /setManifestPendings\(/, `${name} must not clear manifest pendings`);
    assert.doesNotMatch(body, /setSelection\(/, `${name} must not clear the selection`);
    assert.doesNotMatch(body, /setInputs\(/, `${name} must not switch inputs`);
    assert.doesNotMatch(body, /\bload\(/, `${name} must not run the destructive load path`);
  }

  // refreshShow swaps the loaded show (from cache or the CLI) and keeps the
  // workbench's staging. The cache path is the open-latency fix.
  assert.match(show, /showCache\.get\(key, Date\.now\(\)\)/);
  assert.match(show, /applyShow\(loaded\)/);
  const apply = functionBody(window, "function applyShow");
  assert.match(apply, /setShow\(loaded\)/);
});

test("the editor no longer follows wallpaper.state for palette", () => {
  const window = readText("ui", "EditorWindow.tsx");
  assert.doesNotMatch(window, /domainEvents\.subscribe/);
  assert.doesNotMatch(window, /WALLPAPER_STATE_TOPIC/);
  assert.match(window, /refreshEditorPaletteNow|appearance-refresh/);
});

test("the editor consumes the platform palette provider and offers palette.v1 roles", () => {
  const window = readText("ui", "EditorWindow.tsx");
  const manager = readText("ui", "workbench", "Manager.ts");
  const palette = readText("lib", "palette.ts");
  const art = readText("lib", "workbench", "art.ts");

  assert.match(window, /from\s+"ags-platform\/adapters\/theme"/);
  assert.match(window, /theme\.palette\(\)/);
  assert.match(window, /theme\.subscribe\(/);
  assert.match(palette, /PALETTE_V1_ROLES/);
  // The token-role dropdown is derived from the live skin palette, never the
  // retired curated PIN_ROLES subset (the corpus uses surface_container_high,
  // tertiary, on_primary, ... beyond it).
  assert.doesNotMatch(manager, /PIN_ROLES/);
  assert.doesNotMatch(art, /PIN_ROLES/);
  assert.match(manager, /roleOptions/);
  assert.match(art, /tokenRoleOptions/);
  assert.match(readText("lib", "workbench", "engine.ts"), /tokenRoleOptions/);
  assert.match(readText("lib", "workbench", "vocabulary.ts"), /parseVocabularyRoles/);
  assert.match(readText("ui", "workbench", "Workbench.ts"), /vocabularyPathFor/);
  assert.match(readText("ui", "workbench", "Workbench.ts"), /setRoleVocabulary/);
  assert.doesNotMatch(manager, /\^color\\d\+\$/);
  for (const [name, source] of [
    ["app.tsx", readText("app.tsx")],
    ["ui/EditorWindow.tsx", window],
    ["ui/workbench/Manager.ts", manager],
    ["ui/workbench/Workbench.ts", readText("ui", "workbench", "Workbench.ts")],
    ["lib/inputs.ts", readText("lib", "inputs.ts")],
    ["lib/itr.ts", readText("lib", "itr.ts")],
  ]) {
    // A direct artifact read is the defect this migration removes. The string
    // appears only in this gate; the app resolves roles through the provider.
    assert.doesNotMatch(
      source,
      /current\/colors\.yaml|colors\.yaml/,
      `${name} must not read the palette artifact directly`,
    );
  }
});

test("the chrome stylesheet uses palette.v1 roles only", () => {
  const css = readText("style.css");
  assert.doesNotMatch(css, /@color_/);
  for (const role of [
    "@surface",
    "@surface_container",
    "@on_surface",
    "@on_surface_variant",
    "@primary",
    "@on_primary",
    "@tertiary",
    "@error",
  ]) {
    assert.match(css, new RegExp(role.replace("@", "\\@")), `CSS must use ${role}`);
  }
});
