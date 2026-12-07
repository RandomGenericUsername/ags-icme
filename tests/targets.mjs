// Edit-target path model: the installed spine vs a dotfiles-assets checkout
// (and the legacy dotfiles-v3 composition root), the persisted choice and the
// resolution precedence (REQ-028). Run with plain node:
// `node tests/targets.mjs` from the repo root.
import {
  chooseTarget,
  installedPaths,
  isAssetsRepoRoot,
  legacyRepoPaths,
  legacyTargetPath,
  normalizeRoot,
  parseSavedTarget,
  preferredTarget,
  repoPaths,
  savedRepoRoot,
  serializeSavedTarget,
  stateTargetPath,
} from "../lib/targets.ts";
import { TARGET_SPINE_FOOTER, targetFooterLabel } from "../lib/workbench/copy.ts";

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

const spine = "/home/u/.local/share/dotfiles";
check("installed paths resolve under the spine", installedPaths(spine), {
  templateRoot: `${spine}/icon-templates`,
  iconsYaml: `${spine}/icon-mappings/icons.yaml`,
});

const assets = "/src/dotfiles-assets";
check("repo paths resolve under a dotfiles-assets checkout", repoPaths(assets), {
  templateRoot: `${assets}/icons/templates`,
  iconsYaml: `${assets}/icons/mappings/icons.yaml`,
});
check(
  "repo paths tolerate a trailing slash without doubling separators",
  repoPaths(`${assets}/`),
  {
    templateRoot: `${assets}/icons/templates`,
    iconsYaml: `${assets}/icons/mappings/icons.yaml`,
  },
);
check(
  "repo paths never contain a doubled slash",
  JSON.stringify([repoPaths(`${assets}/`), repoPaths(`${assets}//`)].map((p) => `${p.templateRoot} ${p.iconsYaml}`)).includes("//"),
  false,
);

const legacy = "/src/dotfiles-v3";
check("legacy repo paths resolve the v3 composition root", legacyRepoPaths(legacy), {
  templateRoot: `${legacy}/dotfiles/assets/icon-templates`,
  iconsYaml: `${legacy}/dotfiles/config/icon-template-color-scheme-mappings/icons.yaml`,
});

check("no repo detected defaults to installed", preferredTarget(null), "installed");
check("a detected repo is preferred", preferredTarget(repoPaths(assets)), "repo");

// ---- persisted target path: XDG state, legacy config is read-only ----------
check(
  "the saved target resolves under the XDG state dir",
  stateTargetPath("/home/u/.local/state"),
  "/home/u/.local/state/ags-icme/target.json",
);
check(
  "the legacy config path is separate from the state path",
  legacyTargetPath("/home/u/.config"),
  "/home/u/.config/ags-icme/target.json",
);

// ---- persisted target: parse + round-trip ---------------------------------
check("a missing target file parses to null", parseSavedTarget(null), null);
check("malformed JSON parses to null", parseSavedTarget("{ nope"), null);
check("an unknown kind parses to null", parseSavedTarget('{"kind":"desktop"}'), null);
check("a repo without a root parses to null", parseSavedTarget('{"kind":"repo"}'), null);
check("a repo with an empty root parses to null", parseSavedTarget('{"kind":"repo","root":"  "}'), null);
check("a spine choice parses", parseSavedTarget('{"kind":"spine"}'), { kind: "spine" });
check("a repo choice parses", parseSavedTarget(`{"kind":"repo","root":"${assets}"}`), {
  kind: "repo",
  root: assets,
});

const repoChoice = { kind: "repo", root: assets };
const repoText = serializeSavedTarget(repoChoice);
check("serialized repo choice round-trips", parseSavedTarget(repoText), repoChoice);
check("serialized spine choice round-trips", parseSavedTarget(serializeSavedTarget({ kind: "spine" })), {
  kind: "spine",
});
check("a trailing-slash root is normalized on write", parseSavedTarget(serializeSavedTarget({ kind: "repo", root: `${assets}/` })), repoChoice);
check("savedRepoRoot names the repo root", savedRepoRoot(repoChoice), assets);
check("savedRepoRoot is null for the spine", savedRepoRoot({ kind: "spine" }), null);
check("normalizeRoot strips trailing slashes", normalizeRoot(`${assets}//`), assets);

// ---- repo root validation -------------------------------------------------
const probe = (files, dirs) => ({
  file: (path) => files.includes(path),
  dir: (path) => dirs.includes(path),
});
check(
  "a complete assets root is accepted",
  isAssetsRepoRoot(assets, probe([repoPaths(assets).iconsYaml], [repoPaths(assets).templateRoot])),
  true,
);
check(
  "a root missing icons.yaml is refused",
  isAssetsRepoRoot(assets, probe([], [repoPaths(assets).templateRoot])),
  false,
);
check(
  "a root missing icons/templates is refused",
  isAssetsRepoRoot(assets, probe([repoPaths(assets).iconsYaml], [])),
  false,
);
check("an empty root is refused", isAssetsRepoRoot("", probe([], [])), false);

// ---- resolution precedence: saved -> detection -> spine -------------------
const detected = { paths: repoPaths("/detected/assets"), root: "/detected/assets" };
check(
  "a valid saved repo wins over detection",
  chooseTarget({ saved: repoChoice, detected, savedRepoValid: true }),
  {
    target: "repo",
    repo: repoPaths(assets),
    repoRoot: assets,
    source: "saved",
  },
);
check(
  "a saved spine wins over detection",
  chooseTarget({ saved: { kind: "spine" }, detected, savedRepoValid: false }),
  { target: "installed", repo: null, repoRoot: null, source: "saved" },
);
check(
  "an invalid saved repo falls through to detection",
  chooseTarget({ saved: repoChoice, detected, savedRepoValid: false }),
  {
    target: "repo",
    repo: repoPaths("/detected/assets"),
    repoRoot: "/detected/assets",
    source: "detected",
  },
);
check(
  "detection is used when nothing is saved",
  chooseTarget({ saved: null, detected, savedRepoValid: false }),
  {
    target: "repo",
    repo: repoPaths("/detected/assets"),
    repoRoot: "/detected/assets",
    source: "detected",
  },
);
check(
  "the spine is the last resort",
  chooseTarget({ saved: null, detected: null, savedRepoValid: false }),
  { target: "installed", repo: null, repoRoot: null, source: "spine" },
);
check(
  "an invalid saved repo with no detection ends on the spine",
  chooseTarget({ saved: repoChoice, detected: null, savedRepoValid: false }),
  { target: "installed", repo: null, repoRoot: null, source: "spine" },
);

// ---- footer text names the target -----------------------------------------
check("the repo footer names the checkout", targetFooterLabel("repo", assets), `repo: ${assets}`);
check("the spine footer is explicit about being temporary", targetFooterLabel("installed", null), TARGET_SPINE_FOOTER);
check(
  "the spine footer reads as the temporary installed target",
  TARGET_SPINE_FOOTER,
  "installed spine (temporary - provisioning reverts it)",
);
check("a repo target without a root falls back to the spine label", targetFooterLabel("repo", null), TARGET_SPINE_FOOTER);

if (failures > 0) {
  console.error(`${failures} case(s) mismatched`);
  process.exitCode = 1;
} else {
  console.log("target cases agree");
}
