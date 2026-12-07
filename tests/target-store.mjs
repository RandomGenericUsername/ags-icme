// Saved edit target: state-dir path, round-trip, verified writes, no config
// writes, legacy migration gating and a simulated relaunch (BUG-009).
// Run with plain node: `node tests/target-store.mjs` from the repo root.
import {
  legacyTargetDir,
  legacyTargetPath,
  parseSavedTarget,
  serializeSavedTarget,
  stateTargetDir,
  stateTargetPath,
} from "../lib/targets.ts";
import { TargetStore, targetStorePaths } from "../lib/target-store.ts";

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

function throwsWith(name, fn, pattern) {
  try {
    fn();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (pattern.test(message)) {
      console.log(`ok ${name}`);
      return;
    }
    failures += 1;
    console.error(`FAIL ${name}\n  error did not match ${pattern}: ${message}`);
    return;
  }
  failures += 1;
  console.error(`FAIL ${name}\n  expected a throw matching ${pattern}`);
}

/**
 * In-memory filesystem. `dirs` are real directories, `symlinks` exist but are
 * symlinks (rejected by the store), and `writableDirs` controls the write
 * probe. `failWrites` makes writeText return false; `corruptWrites` writes
 * different bytes so the read-back verification fails.
 */
function createIo(options = {}) {
  const files = new Map(Object.entries(options.files ?? {}));
  const dirs = new Set(options.dirs ?? []);
  const writableDirs = new Set(options.writableDirs ?? options.dirs ?? []);
  const symlinks = new Set(options.symlinks ?? []);
  const writes = [];
  const mkdirs = [];
  const failWrites = options.failWrites ?? false;
  const corruptWrites = options.corruptWrites ?? false;
  return {
    files,
    dirs,
    writableDirs,
    symlinks,
    writes,
    mkdirs,
    exists: (path) => files.has(path) || dirs.has(path) || symlinks.has(path),
    isFile: (path) => files.has(path),
    isDir: (path) => dirs.has(path),
    isSymlink: (path) => symlinks.has(path),
    isWritableDir: (path) => writableDirs.has(path),
    readText: (path) => (files.has(path) ? files.get(path) : null),
    writeText: (path, text) => {
      writes.push(path);
      if (failWrites) return false;
      files.set(path, corruptWrites ? "corrupt" : text);
      return true;
    },
    mkdirp: (path) => {
      mkdirs.push(path);
      dirs.add(path);
    },
  };
}

const stateHome = "/home/u/.local/state";
const configHome = "/home/u/.config";
const paths = targetStorePaths(stateHome, configHome);
const stateDir = stateTargetDir(stateHome);
const statePath = stateTargetPath(stateHome);
const legacyDir = legacyTargetDir(configHome);
const legacyPath = legacyTargetPath(configHome);
const repoChoice = { kind: "repo", root: "/src/dotfiles-assets" };

// ---- path: state, not the symlinked config dir -----------------------------
check("the state dir is <XDG_STATE_HOME>/ags-icme", stateDir, `${stateHome}/ags-icme`);
check("the saved target is <XDG_STATE_HOME>/ags-icme/target.json", statePath, `${stateHome}/ags-icme/target.json`);
check("the legacy path is <XDG_CONFIG_HOME>/ags-icme/target.json", legacyPath, `${configHome}/ags-icme/target.json`);
check("the legacy dir is <XDG_CONFIG_HOME>/ags-icme", legacyDir, `${configHome}/ags-icme`);
check("the state path is outside the config dir", statePath.startsWith(`${configHome}/`), false);
check("the store paths carry both candidates", paths, { stateDir, statePath, legacyDir, legacyPath });

// ---- round-trip -----------------------------------------------------------
{
  const io = createIo({ dirs: [stateDir] });
  const store = new TargetStore(io, paths);
  store.save(repoChoice);
  check("a repo choice round-trips through the state file", store.load(), repoChoice);
  check("the save writes only the state path", io.writes, [statePath]);
  check("the state dir is created on demand", io.mkdirs, [stateDir]);
  check("the state file holds the serialized choice", parseSavedTarget(io.files.get(statePath)), repoChoice);
}
{
  const io = createIo({ dirs: [stateDir] });
  const store = new TargetStore(io, paths);
  store.save({ kind: "spine" });
  check("a spine choice round-trips through the state file", store.load(), { kind: "spine" });
}

// ---- write verification surfaces ------------------------------------------
{
  const io = createIo({ dirs: [stateDir], failWrites: true });
  const store = new TargetStore(io, paths);
  throwsWith("a refused write throws", () => store.save(repoChoice), /could not write .*target\.json/);
  check("a refused write is not reported as saved", store.load(), null);
}
{
  const io = createIo({ dirs: [stateDir], corruptWrites: true });
  const store = new TargetStore(io, paths);
  throwsWith("an unverified write throws", () => store.save(repoChoice), /could not verify .*target\.json/);
}

// ---- no write ever lands in the config dir --------------------------------
{
  const io = createIo({
    files: { [legacyPath]: serializeSavedTarget(repoChoice) },
    dirs: [legacyDir],
  });
  const store = new TargetStore(io, paths);
  store.save({ kind: "spine" });
  check("no save writes the legacy config path", io.writes.includes(legacyPath), false);
  check("the legacy file is untouched by a save", io.files.get(legacyPath), serializeSavedTarget(repoChoice));
  check(
    "every write is under the state dir",
    io.writes.every((path) => path === statePath),
    true,
  );
}

// ---- legacy migration gates ------------------------------------------------
{
  const legacyText = serializeSavedTarget(repoChoice);
  const io = createIo({ files: { [legacyPath]: legacyText }, dirs: [legacyDir], writableDirs: [legacyDir] });
  const store = new TargetStore(io, paths);
  check("a real legacy file in a real writable dir is migrated", store.load(), repoChoice);
  check("migration writes only the state path", io.writes, [statePath]);
  check("migration leaves the legacy file untouched", io.files.get(legacyPath), legacyText);
  check("the migrated choice is now in state", parseSavedTarget(io.files.get(statePath)), repoChoice);
  const relaunched = new TargetStore(io, paths);
  check("the migrated choice survives a simulated relaunch", relaunched.load(), repoChoice);
  check("the relaunch reads state without another migration write", io.writes, [statePath]);
}
{
  const io = createIo({
    files: { [legacyPath]: serializeSavedTarget(repoChoice) },
    symlinks: [legacyDir],
  });
  const store = new TargetStore(io, paths);
  check("a config dir that is a symlink is never treated as config", store.load(), null);
  check("a symlinked config dir is never migrated/written", io.writes, []);
}
{
  const io = createIo({
    files: { [legacyPath]: serializeSavedTarget(repoChoice) },
    dirs: [legacyDir],
    symlinks: [legacyPath],
  });
  const store = new TargetStore(io, paths);
  check("a symlinked legacy file is not migrated", store.load(), null);
  check("a symlinked legacy file is never written", io.writes, []);
}
{
  const io = createIo({
    files: { [legacyPath]: serializeSavedTarget(repoChoice) },
    dirs: [legacyDir],
    writableDirs: [],
  });
  const store = new TargetStore(io, paths);
  check("a non-writable legacy dir is not migrated", store.load(), null);
  check("a non-writable legacy dir is never written", io.writes, []);
}
{
  const io = createIo({ dirs: [legacyDir] });
  const store = new TargetStore(io, paths);
  check("a missing legacy file is not migrated", store.load(), null);
  check("no migration write happens without a legacy file", io.writes, []);
}
{
  const io = createIo({ files: { [legacyPath]: "{ nope" }, dirs: [legacyDir] });
  const store = new TargetStore(io, paths);
  check("a malformed legacy file is not migrated", store.load(), null);
  check("a malformed legacy file triggers no write", io.writes, []);
}

// ---- state wins; a present state file is authoritative ---------------------
{
  const io = createIo({
    files: {
      [statePath]: serializeSavedTarget({ kind: "spine" }),
      [legacyPath]: serializeSavedTarget(repoChoice),
    },
    dirs: [stateDir, legacyDir],
  });
  const store = new TargetStore(io, paths);
  check("the state file wins over a legacy file", store.load(), { kind: "spine" });
  check("the legacy file is ignored when state is present", io.writes, []);
}
{
  const io = createIo({
    files: {
      [statePath]: "{ nope",
      [legacyPath]: serializeSavedTarget(repoChoice),
    },
    dirs: [stateDir, legacyDir],
  });
  const store = new TargetStore(io, paths);
  check("a present malformed state file falls back to null", store.load(), null);
  check("a present (even malformed) state file does not resurrect legacy", io.writes, []);
}

// ---- simulated relaunch after an explicit save ----------------------------
{
  const io = createIo({ dirs: [stateDir] });
  new TargetStore(io, paths).save(repoChoice);
  const relaunched = new TargetStore(io, paths);
  check("the saved target survives a simulated relaunch", relaunched.load(), repoChoice);
}

if (failures > 0) {
  console.error(`${failures} case(s) mismatched`);
  process.exitCode = 1;
} else {
  console.log("target-store cases agree");
}
