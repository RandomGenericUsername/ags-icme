#!/usr/bin/env node
// The save-path and descriptor-safety suite (REQ-017).
//
// Pure node: every check drives the same engine / pure helpers the GTK app
// uses, with an injected writer and mtime reader. No GIO, no Python, no
// checkout writes.
//
// Run: node tests/workbench-save.mjs

import assert from "node:assert/strict";

import { Workbench } from "../lib/workbench/engine.ts";
import {
  changedSince,
  canonicalTemplateRel,
  isContained,
  isSafeTemplateRel,
  isValidName,
  resolveTemplateTarget,
  snapshotMtimes,
  templateOwners,
} from "../lib/workbench/save-plan.ts";
import { readManifestRows, ManifestReadError } from "../lib/workbench/manifest-read.ts";
import { extractShapes, isWellFormedSvg, withPaintPlaceholder } from "../lib/svg.ts";
import { tokenizeForeground } from "../lib/workbench/serialize.ts";
import { malformedReason, parseBarLayout } from "../lib/workbench/descriptor.ts";
import {
  resolveSaveRoute,
  SPINE_TARGET_WARNING,
} from "../lib/workbench/save-route.ts";
import { CORPUS, ROWS, SLOTS } from "./corpus-fixture.mjs";

let failures = 0;
function check(name, actual, expected) {
  try {
    assert.deepEqual(actual, expected);
    console.log(`ok ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name}\n  ${error.message}`);
  }
}
function ok(name, condition) {
  check(name, Boolean(condition), true);
}

const SVG = '<svg viewBox="0 0 24 24"><path d="M0 0h24v24H0z" fill="{{COLOR_FOREGROUND}}"/></svg>';
const bench = (options = {}) => new Workbench({ corpus: CORPUS, layout: SLOTS, ...options });

// ---- name grammar + path containment --------------------------------------
check("a corpus kebab name is valid", isValidName("battery-0-charging"), true);
for (const bad of ["", "..", "Network", "with_underscore", "with/slash", "with space", "-leading"]) {
  check(`name '${bad}' is refused`, isValidName(bad), false);
}
check("a template rel is safe", isSafeTemplateRel("status-bar/network/wifi/default/icon.svg"), true);
for (const bad of ["/abs/icon.svg", "../escape.svg", "a/../../b.svg", "a//b.svg", "a/b.txt", "a\\b.svg"]) {
  check(`template rel '${bad}' is refused`, isSafeTemplateRel(bad), false);
}
check("containment stays under the root", isContained("/tmp/templates", "a/b/icon.svg"), true);
check("containment rejects traversal", isContained("/tmp/templates", "../etc/icon.svg"), false);

// ---- copy-on-write --------------------------------------------------------
const owners = [
  { group: "wifi", variant: "high", templateRel: "status/wifi/icon.svg" },
  { group: "wifi", variant: "medium", templateRel: "status/wifi/icon.svg" },
];
check(
  "a shared template is copy-on-written to the row's canonical path",
  resolveTemplateTarget({
    requestedRel: "status/wifi/icon.svg",
    group: "wifi",
    rowName: "high",
    style: "default",
    owners,
  }),
  { kind: "copy", rel: "wifi/high/default/icon.svg" },
);
check(
  "a unique template is written in place",
  resolveTemplateTarget({
    requestedRel: "status/unique/icon.svg",
    group: "wifi",
    rowName: "high",
    style: "default",
    owners,
  }),
  { kind: "in-place", rel: "status/unique/icon.svg" },
);
check(
  "a shared canonical path is refused with a named reason",
  resolveTemplateTarget({
    requestedRel: "status/wifi/icon.svg",
    group: "wifi",
    rowName: "high",
    style: "default",
    owners: [...owners, { group: "wifi", variant: "other", templateRel: "wifi/high/default/icon.svg" }],
  }).kind,
  "refuse",
);
check("canonical path shape", canonicalTemplateRel("wifi", "high", "bold"), "wifi/high/bold/icon.svg");
check(
  "owner index counts every row",
  templateOwners(owners).get("status/wifi/icon.svg"),
  ["wifi/high", "wifi/medium"],
);

// ---- mtime guard ----------------------------------------------------------
{
  const mtimes = {
    "/repo/icons.yaml": 10,
    "/repo/templates/a/icon.svg": 20,
    "/repo/templates/b/icon.svg": 30,
  };
  const read = (path) => mtimes[path] ?? null;
  const snap = snapshotMtimes("/repo/icons.yaml", "/repo/templates/", ["a/icon.svg", "b/icon.svg"], read);
  check("unchanged snapshot has no changes", changedSince(snap, read), []);
  mtimes["/repo/templates/b/icon.svg"] = 31;
  check("a template mtime change is detected", changedSince(snap, read), ["/repo/templates/b/icon.svg"]);
  mtimes["/repo/templates/b/icon.svg"] = 30;
  mtimes["/repo/icons.yaml"] = 11;
  check("an icons.yaml mtime change is detected", changedSince(snap, read), ["/repo/icons.yaml"]);
}

// ---- save routing: repo mirrors, spine warns ------------------------------
{
  const installed = {
    iconsYaml: "/home/u/.local/share/dotfiles/icon-mappings/icons.yaml",
    templateRoot: "/home/u/.local/share/dotfiles/icon-templates",
  };
  check("a repo target routes a spine mirror", resolveSaveRoute({ target: "repo", installed }), {
    mirror: { ...installed },
  });
  check("a spine target carries the overwrite warning", resolveSaveRoute({ target: "installed", installed }), {
    warning: SPINE_TARGET_WARNING,
  });
  ok(
    "a spine target never routes a repo mirror",
    resolveSaveRoute({ target: "installed", installed }).mirror === undefined,
  );
  ok(
    "a repo target never carries the spine warning",
    resolveSaveRoute({ target: "repo", installed }).warning === undefined,
  );
  ok(
    "the spine warning names provisioning",
    SPINE_TARGET_WARNING.includes("overwritten on the next provision"),
  );
}

// ---- engine preflight -----------------------------------------------------
{
  const engine = bench();
  engine.importVariant("volume", "zz-save-test", SVG);
  const writes = engine.writeInstructions();
  check("a clean import plan passes preflight", engine.preflight(writes, "/repo/templates"), []);
  const templateAt = writes.findIndex((write) => write.kind === "template");
  const lastVariant = writes.map((write) => write.kind).lastIndexOf("variant");
  ok("template files are written after the variant verbs", templateAt > lastVariant);
}
{
  const engine = bench();
  check("an unsafe import name is refused at staging", engine.importVariant("volume", "../escape", SVG), false);
  const issues = engine.preflight(
    [
      {
        kind: "variant",
        group: "../evil",
        variant: "../escape",
        state: "../state",
        templateRel: "../escape.svg",
        outputRel: "../escape.svg",
        mappings: {},
      },
    ],
    "/repo/templates",
  );
  ok("an unsafe group name is refused", issues.some((issue) => issue.includes("unsafe group name")));
  ok("an unsafe variant name is refused", issues.some((issue) => issue.includes("unsafe variant name")));
  ok("an unsafe state name is refused", issues.some((issue) => issue.includes("unsafe state name")));
  ok("an unsafe template path is refused", issues.some((issue) => issue.includes("unsafe template path")));
  ok("an unsafe output name is refused", issues.some((issue) => issue.includes("unsafe output name")));
}
{
  const engine = bench();
  engine.importVariant("volume", "low", SVG);
  const issues = engine.preflight(engine.writeInstructions(), "/repo/templates");
  ok("a duplicate corpus variant is refused", issues.some((issue) => issue.includes("already exists")));
}
{
  const engine = bench();
  // Find a corpus row whose template is shared by more than one row.
  const counts = new Map();
  for (const group of Object.values(ROWS)) {
    for (const row of group.variants) counts.set(row.template, (counts.get(row.template) ?? 0) + 1);
  }
  const shared = [...counts.entries()].find(([, count]) => count > 1);
  ok("the fixture corpus has a shared template", shared !== undefined);
  const [rel] = shared;
  const [groupName] = Object.entries(ROWS).find(([, group]) =>
    group.variants.some((row) => row.template === rel),
  );
  const rowName = ROWS[groupName].variants.find((row) => row.template === rel).name;
  const style = ROWS[groupName].styles?.[0] ?? "default";
  void style;
  engine.addPlaceholder({ group: groupName, variant: rowName, shapeId: null, token: "COLOR_ACCENT" });
  const issues = engine.preflight(engine.writeInstructions(), "/repo/templates");
  ok(
    "an in-place edit of a shared template is refused",
    issues.some((issue) => issue.includes("shared template")),
  );
}

// ---- style-layer write preflight (REQ-029) --------------------------------
{
  const engine = bench();
  check(
    "a valid style pin passes preflight",
    engine.preflight(
      [{ kind: "stylePin", group: "network", style: "default", token: "COLOR_PRIMARY", value: "primary" }],
      "/repo/templates",
    ),
    [],
  );
  const reserved = engine.preflight(
    [{ kind: "stylePin", group: "network", style: "default", token: "COLOR_FOREGROUND", value: "primary" }],
    "/repo/templates",
  );
  ok("a reserved-ink style pin is refused", reserved.some((issue) => issue.includes("automatic surface ink")));
  const unknown = engine.preflight(
    [{ kind: "stylePin", group: "network", style: "ghost", token: "COLOR_PRIMARY", value: "primary" }],
    "/repo/templates",
  );
  ok("an undeclared style pin is refused", unknown.some((issue) => issue.includes("not declared")));
  const badValue = engine.preflight(
    [{ kind: "stylePin", group: "network", style: "default", token: "OPACITY_ARC_1", value: "2" }],
    "/repo/templates",
  );
  ok("an out-of-range style opacity is refused", badValue.some((issue) => issue.includes("0 to 1")));
}

// ---- save behaviour -------------------------------------------------------
{
  const engine = bench();
  const result = await engine.save(undefined);
  check("a missing writer is an explicit failure", result.ok, false);
  ok("the missing-writer error is named", result.error.includes("no write executor"));
}
{
  const engine = bench();
  engine.importVariant("volume", "zz-partial", SVG);
  let steps = 0;
  const writer = {
    async apply(plan, onStep) {
      for (const write of plan.writes) {
        if (steps === 1) throw new Error("simulated refusal");
        onStep?.({ index: steps, kind: write.kind, label: "x" });
        steps += 1;
      }
      return {};
    },
  };
  const result = await engine.save(writer, { templateRoot: "/repo/templates" });
  check("a writer refusal is a failure", result.ok, false);
  ok("the refusal error is surfaced", result.error.includes("simulated refusal"));
  check("exactly the applied steps are reported", result.applied?.length, 1);
  ok("staging survives the refusal", engine.stagedCount() > 0);
}
{
  const mtimes = {};
  const mtimeOf = (path) => mtimes[path] ?? null;
  const engine = bench({ mtimeOf });
  engine.captureSnapshot("/repo/icons.yaml", "/repo/templates");
  engine.importVariant("volume", "zz-stale", SVG);
  const firstRel = engine.templateRels()[0];
  mtimes[`/repo/templates/${firstRel}`] = 99;
  let called = false;
  const result = await engine.save(
    {
      async apply() {
        called = true;
        return {};
      },
    },
    { iconsYaml: "/repo/icons.yaml", templateRoot: "/repo/templates" },
  );
  check("a stale template refuses the save", result.ok, false);
  ok("the stale error names reload", result.error.includes("changed on disk"));
  ok("the writer is never called on a stale target", called === false);
}

// ---- manifest reader ------------------------------------------------------
const GROUP = (extra = "", states = "      a: one\n      b: two\n") => `foo:
  surface: wallpaper
  serves:
    - wallpaper
  bar_mappings:
    widget: foo
    states:
${states}    icon_size: 24
${extra}  variants:
    - name: one
      template: foo/default/one.svg
      output: one.svg
    - name: two
      template: foo/default/two.svg
      output: two.svg
`;
{
  const rows = readManifestRows(GROUP());
  check("bar_mappings keys after states are not states", Object.keys(rows.foo.states), ["a", "b"]);
  check("the states table values are read", rows.foo.states, { a: "one", b: "two" });
}
{
  let error = null;
  try {
    readManifestRows(GROUP("", "      a: one\n      a: two\n"));
  } catch (caught) {
    error = caught;
  }
  ok("a duplicate state key is a named error", error instanceof ManifestReadError && error.message.includes("duplicate state key"));
}
{
  let error = null;
  try {
    readManifestRows(`foo:
  surface: wallpaper
  variants:
    - name: one
      state: same
      template: foo/default/one.svg
      output: one.svg
    - name: two
      state: same
      template: foo/default/two.svg
      output: two.svg
`);
  } catch (caught) {
    error = caught;
  }
  ok("a duplicate (state, style) cell is a named error", error instanceof ManifestReadError && error.message.includes("duplicate (state, style) cell"));
}
{
  let error = null;
  try {
    readManifestRows(GROUP().replace("surface: wallpaper", "surface: wallpaper # nope"));
  } catch (caught) {
    error = caught;
  }
  ok("an inline comment is a named error", error instanceof ManifestReadError && error.message.includes("inline comments"));
}
{
  const rows = readManifestRows(`template_dir: icons/templates
output_dir: icons
unsafe: false
${GROUP()}`);
  ok("known non-group top-level keys are ignored", rows.foo !== undefined);
}
{
  let error = null;
  try {
    readManifestRows(`version: 2\n${GROUP()}`);
  } catch (caught) {
    error = caught;
  }
  ok("an unknown top-level key is a named error", error instanceof ManifestReadError && error.message.includes("not a group"));
}

// ---- SVG edit safety ------------------------------------------------------
{
  const single = '<svg viewBox="0 0 24 24"><path d="M0 0h1" fill=\'#abcdef\'/></svg>';
  const edited = withPaintPlaceholder(single, 1, "COLOR_ACCENT");
  ok("a single-quoted fill is rewritten once", edited.includes('fill="{{COLOR_ACCENT}}"'));
  ok("the single-quoted attribute is not duplicated", !edited.includes("fill='#abcdef'"));
  ok("the edited SVG stays well-formed", isWellFormedSvg(edited));
}
{
  const defs =
    '<svg viewBox="0 0 24 24"><defs><path d="M0 0h1" fill="#fff"/></defs>' +
    '<clipPath id="c"><rect width="1" height="1"/></clipPath>' +
    '<path d="M0 0h2" fill="#000"/></svg>';
  const shapes = extractShapes(defs);
  check("defs/clipPath shapes are not targets", shapes.length, 1);
  check("the target keeps a stable id", shapes[0].id, 1);
}
{
  const gradient =
    '<svg><linearGradient id="g"><stop offset="0" stop-color="#ff0000"/></linearGradient>' +
    '<path d="M0 0h1" fill="url(#g)" stroke=\'#00ff00\'/></svg>';
  const tokenized = tokenizeForeground(gradient);
  ok("paint-server references are preserved", tokenized.includes('fill="url(#g)"'));
  ok("gradient stop-color is tokenized", tokenized.includes('stop-color="{{COLOR_FOREGROUND}}"'));
  ok("single-quoted stroke is tokenized", tokenized.includes("stroke='{{COLOR_FOREGROUND}}'"));
}
{
  const inherited = '<svg><g fill="#abcdef"><path d="M0 0h1"/></g></svg>';
  const [shape] = extractShapes(inherited);
  check("ancestor <g fill> is detected", shape.inheritedFromGroup, "fill");
  check("overriding an inherited paint is refused", withPaintPlaceholder(inherited, 1, "COLOR_ACCENT"), null);
}
check("a truncated SVG is not well-formed", isWellFormedSvg("<svg><path d='M0 0h1'></svg>"), false);
check("a normal icon is well-formed", isWellFormedSvg(SVG), true);

// ---- descriptor robustness ------------------------------------------------
{
  const emitted = {
    version: 1,
    bar: [],
    panel: { id: "legacy", rows: [] },
    panels: [
      {
        id: "broken",
        title: "Broken panel",
        header: null,
        sections: "not-an-array",
        footer: [null],
        trigger: { nodeId: "bar-missing" },
      },
    ],
  };
  const parsed = parseBarLayout(JSON.stringify(emitted));
  check("the descriptor parses instead of rejecting", parsed.ok, true);
  ok("the malformed reason is preserved", malformedReason(parsed.value.panels[0]) !== undefined);
}

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nworkbench-save: PASS");
