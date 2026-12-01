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
  const inputs = readText("ui", "InputsPanel.tsx");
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
  // The active Inputs panel is dropdown/read-only: no file chooser or dialog state.
  assert.match(inputs, /Gtk\.DropDown/);
  assert.doesNotMatch(inputs, /Gtk\.FileChooser|choosePath|onDialogOpenChange/);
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

test("the Makefile pins the v1.6.0 desktop-panel kit and v0.14.0 contracts", () => {
  const makefile = readText("Makefile");
  assert.match(makefile, /^AGS_PLATFORM_VERSION := v1\.6\.0$/m);
  assert.match(makefile, /^CONTRACTS_VERSION := v0\.14\.0$/m);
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
  assert.match(app, /css:\s*`\$\{kitStyle\}/, "the kit sheet is included in app.start css");
  assert.match(app, /import style from "\.\/style\.css"/, "style.css stays the AGS fallback sheet");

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

test("the workbench cancels its tick callback with Gtk's tick API", () => {
  // Strip the explanatory comment: it names the forbidden call on purpose.
  const canvas = stripComments(readText("ui", "workbench", "Canvas.ts"));
  assert.match(canvas, /overlay\.add_tick_callback\(/, "the canvas arms a Gtk tick callback");
  assert.match(
    canvas,
    /overlay\.remove_tick_callback\(tickId\)/,
    "unmap must cancel the Gtk tick callback with Gtk's remover",
  );
  // A tick id is a Gtk callback id, not a GLib source id. Passing it to
  // `GLib.source_remove` can remove a recycled, unrelated source (REQ-013's
  // idle reply flush) and hang the `ags request` call.
  assert.doesNotMatch(
    canvas,
    /GLib\.source_remove\(\s*tickId\s*\)/,
    "a Gtk tick callback id must never go to GLib.source_remove",
  );
});

test("the canvas is the platform kit driven by the bar's emitted descriptor", () => {
  const canvas = stripComments(readText("ui", "workbench", "Canvas.ts"));
  const layout = stripComments(readText("lib", "workbench", "layout.ts"));
  const descriptor = stripComments(readText("lib", "workbench", "descriptor.ts"));
  const app = stripComments(readText("app.tsx"));
  const css = stripComments(readText("style.css"));
  const workbench = stripComments(readText("ui", "workbench", "Workbench.ts"));

  // No demo layout and no re-implemented bar/panel markup.
  assert.doesNotMatch(layout, /APP_LAYOUT|PANEL_ROWS|PANEL_CONTROL_ID/, "the demo tables are gone");
  assert.doesNotMatch(canvas, /wb-bar|wb-prow|wb-panel\b|wb-spot/, "the canvas owns no bar/panel markup");
  assert.match(canvas, /renderDesktopBar\(/, "the canvas renders through the shared kit");
  assert.match(canvas, /DesktopNodeView\b/, "the kit's one host adapter mounts the nodes");
  assert.match(canvas, /markNodeIds\(/, "node ids become stable widget markers");
  assert.match(canvas, /collectMarked\(/, "slot controllers attach by node id");
  assert.match(
    canvas,
    /secondary\.connect\("pressed", \(\) => props\.onSlot\(slot\.id, widget\)\)/,
    "every icon slot keeps a manager gesture (secondary when a trigger owns the primary)",
  );
  assert.match(canvas, /marker === openerId/, "only the v1 descriptor's panel-opener node toggles the legacy panel");
  assert.doesNotMatch(canvas, /slot\.id\s*===/, "no slot id is special-cased");
  assert.match(app, /ags-platform\/kit\/desktop\/style\.css/, "the app includes the kit stylesheet");
  assert.match(workbench, /barLayoutPath\(GLib\.get_user_state_dir\(\)\)/, "the descriptor is read from the XDG state home");
  assert.match(workbench, /desktopFromBarLayout\(/, "the emitted artifact is adapted, not re-declared");
  assert.match(descriptor, /bar layout descriptor not found - start the bar/, "the honest missing notice is pinned");
  assert.match(descriptor, /media.*tray.*recording|unsupported/, "unsupported chrome is reported, not faked");
  assert.doesNotMatch(css, /\.wb-bar\b|\.wb-prow\b|\.wb-panelctl\b|\.wb-spot\b/, "the workbench no longer copies the kit styling");
  assert.match(css, /\.wb-missing\b/, "the missing-descriptor notice has a visible style");
});

test("the panel inventory is descriptor data rendered through the kit", () => {
  const canvas = stripComments(readText("ui", "workbench", "Canvas.ts"));
  const descriptor = stripComments(readText("lib", "workbench", "descriptor.ts"));
  const panels = stripComments(readText("lib", "workbench", "panels.ts"));
  const workbench = stripComments(readText("ui", "workbench", "Workbench.ts"));
  const window = stripComments(readText("ui", "EditorWindow.tsx"));

  // The adapter reads the emitted inventory + state and carries them through.
  assert.match(descriptor, /readonly panels\?: readonly DesktopPanelDefinition\[\]/, "the artifact type carries the inventory");
  assert.match(descriptor, /readonly state\?: DesktopState/, "the artifact type carries the state snapshot");
  assert.match(descriptor, /panels: emitted\.panels/, "the inventory is passed through, not re-declared");
  assert.match(descriptor, /state: emitted\.state/, "the state snapshot is passed through");
  assert.match(descriptor, /BAR_TRIGGER_SLOT_ALIASES/, "the one bar-control/trigger seam is declared");
  assert.match(descriptor, /panelSlotSites\(/, "panel icon slots become engine call sites");

  // The canvas renders every panel through the kit's ONE entry point, inert.
  assert.match(canvas, /renderDesktopPanels\(/, "the canvas renders the inventory through the kit");
  assert.match(canvas, /inert: true/, "the panel tree is inert (the workbench attaches the only controllers)");
  assert.match(canvas, /indexPanels\(/, "triggers come from the descriptor's trigger/parent/role fields");
  assert.match(canvas, /openTrigger\(/, "trigger clicks open the named panel");
  assert.match(canvas, /closeAll\(/, "click-away/Esc close the stack");
  assert.match(canvas, /escape\(\): boolean/, "the canvas exposes the Esc close");
  assert.match(window, /workbenchEscape\?\.\(\) === true/, "the window routes Esc to the open panels before hiding");
  assert.match(canvas, /visiblePanels\(/, "the open state drives visibility");
  assert.match(panels, /panel\?\.role === "page"/, "the page/popover stacking rule is the descriptor's role");
  assert.doesNotMatch(workbench + canvas + panels, /panel-settings|panel-wifi-popup|panel-battery-popup/, "no panel id is invented in code");

  // The kit's inert mode is what drops handlers; the workbench never passes
  // panel handlers of its own.
  assert.doesNotMatch(canvas, /handlers:\s*\{/, "the canvas passes no kit panel handlers");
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

test("the canvas mounts after a real allocation, inside a reactive root", () => {
  // BUG-004 regression: a pre-map mount at scale 1 requested the full
  // 1920x1080 scene and grew the layer-shell window to 1920x1125, pushing the
  // footer off-screen. The canvas must defer the mount to the map tick, never
  // mount at a zero/unknown scale, and own the node effects in a root so a
  // remount disposes the previous tree.
  const canvas = stripComments(readText("ui", "workbench", "Canvas.ts"));
  assert.match(canvas, /let currentScale = 0;/, "the scale starts unknown, not 1");
  assert.match(canvas, /let dirty = true;/, "a pre-map repaint is deferred");
  assert.match(canvas, /createRoot\(/, "the kit subtree mounts inside a reactive root");

  const repaint = functionBody(canvas, "function repaint()");
  assert.doesNotMatch(repaint, /mount\(currentScale\)/, "repaint never mounts at the unknown scale");
  assert.match(repaint, /dirty = true;/, "repaint marks the canvas dirty");
  assert.match(
    repaint,
    /if \(overlay\.get_width\(\) > 0 && overlay\.get_height\(\) > 0\) applyLayout\(\);/,
    "repaint only applies once the overlay has an allocation",
  );

  const layout = functionBody(canvas, "function applyLayout()");
  assert.match(layout, /if \(width <= 0 \|\| height <= 0\) return;/, "no allocation, no mount");
  assert.match(layout, /if \(!dirty && mounted !== null && nextScale === currentScale\) return;/);
  assert.match(canvas, /overflow: Gtk\.Overflow\.HIDDEN/, "the stage clips the scaled scene");
  assert.match(canvas, /hexpand: true,\s*\n\s*vexpand: true,/, "the stage fills its window slot");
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
  // current group/variant. The cache path is the open-latency fix.
  assert.match(show, /showCache\.get\(key, Date\.now\(\)\)/);
  assert.match(show, /applyShow\(loaded, next\)/);
  const apply = functionBody(window, "function applyShow");
  assert.match(apply, /setShow\(loaded\)/);
  assert.match(apply, /const group = loaded\.groups\.find/);
});

test("the editor no longer follows wallpaper.state for palette", () => {
  const window = readText("ui", "EditorWindow.tsx");
  assert.doesNotMatch(window, /domainEvents\.subscribe/);
  assert.doesNotMatch(window, /WALLPAPER_STATE_TOPIC/);
  assert.match(window, /refreshEditorPaletteNow|appearance-refresh/);
});

test("the editor consumes the platform palette provider and offers palette.v1 roles", () => {
  const window = readText("ui", "EditorWindow.tsx");
  const picker = readText("ui", "TokenPicker.tsx");
  const palette = readText("lib", "palette.ts");
  const mini = readText("ui", "SelectionPanel.tsx");

  assert.match(window, /from\s+"ags-platform\/adapters\/theme"/);
  assert.match(window, /theme\.palette\(\)/);
  assert.match(window, /theme\.subscribe\(/);
  assert.match(palette, /PALETTE_V1_ROLES/);
  assert.match(picker, /ROLE_TOKENS/);
  assert.match(mini, /ROLE_TOKENS/);
  assert.doesNotMatch(picker, /\^color\\d\+\$/);
  assert.doesNotMatch(mini, /\^color\\d\+\$/);
  for (const [name, source] of [
    ["app.tsx", readText("app.tsx")],
    ["ui/EditorWindow.tsx", window],
    ["ui/TokenPicker.tsx", picker],
    ["ui/SelectionPanel.tsx", mini],
    ["ui/Preview.tsx", readText("ui", "Preview.tsx")],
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
