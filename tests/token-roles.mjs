// The token-role dropdown: the skin palette is the source, never a curated
// subset. Run with plain node: `node tests/token-roles.mjs` from the repo root.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COMPUTED_ROLE_LABEL,
  FALLBACK_PALETTE,
  tokenRoleOptions,
} from "../lib/workbench/art.ts";
import { Workbench } from "../lib/workbench/engine.ts";
import { parseVocabularyRoles } from "../lib/workbench/vocabulary.ts";
import { CORPUS, SLOTS } from "./corpus-fixture.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));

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

const byRole = (options, role) => options.find((option) => option.role === role);

// ---- the palette is the role source --------------------------------------
const options = tokenRoleOptions(FALLBACK_PALETTE);
check("computed is first", options[0].role, "");
check("the computed entry is labelled", options[0].label, COMPUTED_ROLE_LABEL);
check("computed is always available", options[0].available, true);

const available = options.filter((option) => option.available && option.role !== "");
check(
  "every skin role is offered",
  available.map((option) => option.role),
  Object.keys(FALLBACK_PALETTE).sort(),
);
for (const role of ["surface_container_high", "tertiary", "on_backdrop", "on_primary"]) {
  const option = byRole(options, role);
  check(`the dropdown offers ${role}`, Boolean(option), true);
  check(`${role} is available from the skin`, option?.available, true);
  check(`${role} resolves to its skin hex`, option?.color, FALLBACK_PALETTE[role]);
  ok(`${role} names itself in the label`, option?.label.includes(role));
}
check(
  "the role list is sorted",
  available.map((option) => option.role),
  [...available.map((option) => option.role)].sort(),
);
check(
  "no literal color is offered as a role",
  options.every((option) => option.role === "" || !option.role.startsWith("#")),
  true,
);

// ---- a current pin outside the skin stays visible and unavailable --------
const smallSkin = { on_surface: "#eedfe3", primary: "#feb0d2" };
{
  const pinned = tokenRoleOptions(smallSkin, "surface_container_high");
  const option = byRole(pinned, "surface_container_high");
  check("a current pin outside the skin is still listed", Boolean(option), true);
  check("that pin is marked unavailable", [option?.available, option?.color], [false, null]);
  ok("that pin's label says it is not in the skin", option?.label.includes("not in skin palette"));
  check("the current pin is added once", pinned.filter((entry) => entry.role === "surface_container_high").length, 1);
}

// ---- declared vocabulary roles are marked, not dropped -------------------
{
  const vocab = tokenRoleOptions(
    smallSkin,
    "",
    ["background", "surface_container_high", "primary"],
  );
  const background = byRole(vocab, "background");
  check("a declared non-skin role is kept", Boolean(background), true);
  check("a declared non-skin role is unavailable", background?.available, false);
  check("a declared non-skin role is marked declared", background?.declared, true);
  const container = byRole(vocab, "surface_container_high");
  check("the vocabulary adds a role the current pin did not", container?.declared, true);
  check(
    "the vocabulary does not duplicate a skin role",
    vocab.filter((entry) => entry.role === "primary").length,
    1,
  );
  const option = byRole(vocab, "primary");
  check("a skin role stays available", option?.available, true);
}

// ---- vocabulary.json parsing --------------------------------------------
check(
  "vocabulary.json roles parse",
  parseVocabularyRoles('{"roles":["primary","surface_container_high","on_backdrop"]}'),
  ["primary", "surface_container_high", "on_backdrop"],
);
check("a non-vocabulary document parses to null", parseVocabularyRoles('{"defaults":{}}'), null);
check("malformed JSON parses to null", parseVocabularyRoles("not json"), null);
check("duplicate roles collapse", parseVocabularyRoles('{"roles":["primary","primary"]}'), ["primary"]);

// ---- the engine fields use the same source ------------------------------
{
  const bench = new Workbench({
    corpus: CORPUS,
    palette: FALLBACK_PALETTE,
    layout: SLOTS,
  });
  const field = bench
    .tokenFields("power-menu", "power-menu-modern-gradient", "wallpaper")
    .find((entry) => entry.token === "COLOR_ACCENT");
  check("the COLOR_ACCENT field carries role options", Boolean(field?.roleOptions), true);
  check("the field's current pin is its value", field?.value, "primary");
  const option = byRole(field?.roleOptions ?? [], "primary");
  check("the corpus role is selectable from the skin", option?.available, true);
  check(
    "the field offers every skin role",
    (field?.roleOptions ?? []).filter((entry) => entry.available && entry.role !== "").length,
    Object.keys(FALLBACK_PALETTE).length,
  );
  const foreground = bench
    .tokenFields("power-menu", "power-menu-modern-gradient", "wallpaper")
    .find((entry) => entry.token === "COLOR_FOREGROUND");
  check("a surface-owned token has no role options", foreground?.roleOptions, undefined);
}

// ---- an existing corpus pin outside the current skin stays listed --------
{
  const bench = new Workbench({
    corpus: CORPUS,
    palette: { on_surface: "#eedfe3", primary: "#feb0d2" },
    layout: SLOTS,
  });
  const field = bench
    .tokenFields("power-menu", "power-menu-modern-gradient", "wallpaper")
    .find((entry) => entry.token === "COLOR_SECONDARY");
  check("the field's current pin is the corpus role", field?.value, "secondary");
  const option = byRole(field?.roleOptions ?? [], "secondary");
  check("a corpus pin outside the skin is still listed", Boolean(option), true);
  check("a corpus pin outside the skin is unavailable", option?.available, false);
  check("the computed choice is still first", field?.roleOptions?.[0]?.role, "");
}

// ---- no curated subset remains ------------------------------------------
{
  const art = fs.readFileSync(path.join(ROOT, "..", "lib", "workbench", "art.ts"), "utf8");
  const engine = fs.readFileSync(path.join(ROOT, "..", "lib", "workbench", "engine.ts"), "utf8");
  const manager = fs.readFileSync(path.join(ROOT, "..", "ui", "workbench", "Manager.ts"), "utf8");
  for (const [name, source] of [
    ["art.ts", art],
    ["engine.ts", engine],
    ["Manager.ts", manager],
  ]) {
    ok(`${name} has no PIN_ROLES source`, !source.includes("PIN_ROLES"));
  }
  ok("art.ts derives options from tokenRoleOptions", art.includes("tokenRoleOptions"));
  ok("engine.ts derives options from tokenRoleOptions", engine.includes("tokenRoleOptions"));
  ok("Manager.ts renders field.roleOptions", manager.includes("field.roleOptions"));
  ok(
    "the old curated role array is gone",
    !/\[\s*""\s*,\s*"primary"\s*,\s*"error"/.test(art),
  );
}

if (failures > 0) {
  console.error(`${failures} case(s) mismatched`);
  process.exitCode = 1;
} else {
  console.log("token-role cases agree");
}
