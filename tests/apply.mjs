// The live-apply suite (REQ-021).
//
// Prepare writes the authored checkout; Apply additionally writes the
// validated manifest to the runtime projection and restarts the bar. These
// tests drive the pure module with a fake filesystem and a fake exec, so the
// exact write target, the validation refusal, the restart command and the
// plain-language notes are pinned without a desktop.
//
// Run with plain node: `node tests/apply.mjs` from the repo root.

import {
  applyMode,
  applyPreparedManifest,
  BAR_RESTART_COMMAND,
  validatePreparedManifest,
} from "../lib/workbench/apply.ts";
import {
  APPLY_LABEL,
  APPLY_NEXT_LAUNCH_NOTE,
  APPLY_NOTE,
  APPLY_RESTART_FAILED_NOTE,
  HELP_ACTIONS,
} from "../lib/workbench/copy.ts";
import {
  loadConsumerManifests,
  manifestYaml,
  prepareAddPanel,
  prepareSlotEdit,
} from "../lib/workbench/manifests.ts";
import { LIBRARY_CORPUS, MANIFEST_FILES } from "./corpus-fixture.mjs";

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

const APP_PATH = "/tmp/opencode/fake/dotfiles/icon-consumers/bar.json";

/** A fake fs/exec that records every call; `restart` controls the exec result. */
function fakeIo(options = {}) {
  const files = new Map();
  const calls = { ensureParent: [], writeFile: [], restartBar: 0 };
  return {
    files,
    calls,
    io: {
      ensureParent(path) {
        calls.ensureParent.push(path);
        return options.ensureParent ?? true;
      },
      writeFile(path, contents) {
        calls.writeFile.push(path);
        if (options.write === false) return false;
        files.set(path, contents);
        return true;
      },
      restartBar() {
        calls.restartBar += 1;
        return options.restart ?? { ok: true };
      },
    },
  };
}

const { manifests, registries } = loadConsumerManifests(MANIFEST_FILES);
const bar = manifests.find((entry) => entry.id === "bar");
ok("the bar fixture loads", bar !== undefined);

const prepared = prepareSlotEdit(bar, "bar-audio", "microphone", LIBRARY_CORPUS);
ok("a valid prepared edit exists", prepared.ok);
const edit = prepared.ok ? prepared.prepared : null;

// ---- the mode + the one restart command ---------------------------------
check("the bar restarts", applyMode("bar"), "restart");
check("a non-bar app waits for next launch", applyMode("notifications"), "next-launch");
check("the exact restart command is pinned", BAR_RESTART_COMMAND, "systemctl --user restart dotfiles-ags-bar");

// ---- bar apply: validates, writes JSON, restarts ------------------------
{
  const fake = fakeIo();
  const result = applyPreparedManifest("bar", edit, LIBRARY_CORPUS, APP_PATH, fake.io);
  ok("a valid edit applies", result.ok);
  check("apply reports restart mode", result.ok ? result.mode : null, "restart");
  check("apply reports the projection path", result.ok ? result.path : null, APP_PATH);
  check("apply creates the parent directory", fake.calls.ensureParent, [APP_PATH]);
  check("apply writes exactly the projection", fake.calls.writeFile, [APP_PATH]);
  check("apply restarts the bar once", fake.calls.restartBar, 1);
  ok("apply shows the permanence note", result.ok && result.note === APPLY_NOTE);
  ok("apply has no warning when the restart succeeds", result.ok && result.warning === undefined);

  const written = JSON.parse(fake.files.get(APP_PATH));
  check("the written JSON is the edited manifest", written.id, "bar");
  check(
    "the edited slot is in the written JSON",
    written.slots.find((slot) => slot.id === "bar-audio").group,
    "microphone",
  );
  check("the projection carries no derived fields", Object.keys(written).sort(), ["id", "panels", "slots", "surface", "version"]);
  ok("the written JSON is newline-terminated", fake.files.get(APP_PATH).endsWith("\n"));
  check(
    "the written JSON round-trips through the platform reader",
    validatePreparedManifest(
      "bar",
      { ...edit, yaml: JSON.stringify(written) },
      LIBRARY_CORPUS,
    ).ok,
    true,
  );
}

// ---- button action: apply validates the registry action (REQ-022) -------
{
  const registry = registries.bar;
  ok("the bar registry names its action", registry !== undefined && registry.actions.includes("devLaunch"));
  const panel = prepareAddPanel(
    bar,
    {
      id: "panel-apply-actions",
      label: "Apply actions",
      trigger: { kind: "existing", slot: "bar-btop" },
      elements: [
        { kind: "section-header", text: "Apply actions" },
        {
          kind: "button",
          group: "settings",
          surface: "dark-glass",
          variant: "default",
          text: "Launch dev",
          action: "devLaunch",
        },
      ],
    },
    LIBRARY_CORPUS,
    registry,
  );
  ok("a button panel prepares", panel.ok);
  const buttonEdit = panel.ok ? panel.prepared : null;
  const fake = fakeIo();
  const applied = applyPreparedManifest("bar", buttonEdit, LIBRARY_CORPUS, APP_PATH, fake.io, registry);
  ok("a registered button action applies", applied.ok);
  const written = applied.ok ? JSON.parse(fake.files.get(APP_PATH)) : null;
  const writtenButton = written?.panels
    .find((entry) => entry.id === "panel-apply-actions")
    ?.elements.find((entry) => entry.id === "panel-apply-actions-button");
  check("the applied JSON keeps the button action", writtenButton?.action, "devLaunch");

  const refusedFake = fakeIo();
  const unregistered = applyPreparedManifest(
    "bar",
    buttonEdit,
    LIBRARY_CORPUS,
    APP_PATH,
    refusedFake.io,
    { ...registry, actions: [] },
  );
  ok("an action the app did not register is refused", !unregistered.ok);
  ok(
    "the refusal names the action and the registry",
    !unregistered.ok &&
      unregistered.issues.some(
        (issue) => issue.includes("action") && issue.includes("devLaunch") && issue.includes("does not declare"),
      ),
  );
  check("a refused button apply writes nothing", refusedFake.calls.writeFile, []);
  check("a refused button apply never restarts", refusedFake.calls.restartBar, 0);
}

// ---- non-bar apply: writes the same JSON, never restarts ----------------
{
  const fake = fakeIo();
  const consumer = manifests.find((entry) => entry.id === "notifications");
  const notificationEdit = {
    manifest: consumer,
    yaml: manifestYaml(consumer),
    slotId: "notification",
    change: "slot",
  };
  const path = "/tmp/opencode/fake/dotfiles/icon-consumers/notifications.json";
  const result = applyPreparedManifest("notifications", notificationEdit, LIBRARY_CORPUS, path, fake.io);
  ok("a non-bar edit applies", result.ok);
  check("a non-bar apply reports next launch", result.ok ? result.mode : null, "next-launch");
  check("a non-bar apply never restarts the bar", fake.calls.restartBar, 0);
  ok("the file is written for the non-bar app", fake.files.has(path));
  ok("a non-bar apply uses the next-launch note", result.ok && result.note === APPLY_NEXT_LAUNCH_NOTE);
}

// ---- validation refusal: named issues, nothing written ------------------
{
  const fake = fakeIo();
  const badYaml = [
    "version: 1",
    "id: bar",
    "slots:",
    "  - id: bar-audio",
    "    group: not-in-corpus",
    "    surface: wallpaper",
    "    state: volumeStateKey",
    "panels: []",
    "",
  ].join("\n");
  const result = applyPreparedManifest(
    "bar",
    { manifest: bar, yaml: badYaml, slotId: "bar-audio", change: "slot" },
    LIBRARY_CORPUS,
    APP_PATH,
    fake.io,
  );
  check("an invalid edit is refused", result.ok, false);
  ok(
    "the refusal names the unknown group",
    !result.ok && result.issues.some((issue) => issue.includes("not-in-corpus") && issue.includes("does not declare")),
  );
  check("a refused apply creates no directory", fake.calls.ensureParent, []);
  check("a refused apply writes nothing", fake.calls.writeFile, []);
  check("a refused apply never restarts", fake.calls.restartBar, 0);
}

// ---- id mismatch: the projection can never answer for another app -------
{
  const fake = fakeIo();
  const result = applyPreparedManifest("notifications", edit, LIBRARY_CORPUS, APP_PATH, fake.io);
  ok("a manifest id mismatch is refused", !result.ok);
  ok("the mismatch names the requested app", !result.ok && result.issues[0].includes("notifications"));
  check("a mismatch writes nothing", fake.calls.writeFile, []);
}

// ---- restart failure: reported, the file stays -------------------------
{
  const fake = fakeIo({ restart: { ok: false, error: "exit 1: no user session" } });
  const result = applyPreparedManifest("bar", edit, LIBRARY_CORPUS, APP_PATH, fake.io);
  ok("the file still applies when the bar restart fails", result.ok);
  ok("the restart failure is reported", result.ok && result.warning.includes("did not restart"));
  ok("the restart error is included", result.ok && result.warning.includes("exit 1: no user session"));
  ok("the failure keeps the permanence note", result.ok && result.note === APPLY_NOTE);
  ok("the file is left in place", fake.files.has(APP_PATH));
}

// ---- write failures: refused, no restart --------------------------------
{
  const fake = fakeIo({ ensureParent: false });
  const result = applyPreparedManifest("bar", edit, LIBRARY_CORPUS, APP_PATH, fake.io);
  ok("a directory failure refuses", !result.ok);
  ok("the directory failure names the path", !result.ok && result.issues[0].includes(APP_PATH));
  check("no write follows a directory failure", fake.calls.writeFile, []);
  check("no restart follows a directory failure", fake.calls.restartBar, 0);
}
{
  const fake = fakeIo({ write: false });
  const result = applyPreparedManifest("bar", edit, LIBRARY_CORPUS, APP_PATH, fake.io);
  ok("a write failure refuses", !result.ok);
  ok("the write failure names the path", !result.ok && result.issues[0].includes(APP_PATH));
  check("no restart follows a write failure", fake.calls.restartBar, 0);
}

// ---- the plain-language boundary ---------------------------------------
ok("the label names the action as temporary", APPLY_LABEL === "Apply to desktop (temporary)");
ok("the note says provisioning reverts the apply", APPLY_NOTE.includes("Provisioning reverts this"));
ok("the note keeps the authored manifest permanent", APPLY_NOTE.includes("keep the authored manifest to make it permanent"));
ok("the non-bar note says applies on next launch", APPLY_NEXT_LAUNCH_NOTE.includes("applies on next launch"));
ok("the failed-restart note says next bar start", APPLY_RESTART_FAILED_NOTE.includes("next bar start"));
ok("the help copy names apply", HELP_ACTIONS.some((line) => line.includes("Apply to desktop (temporary)")));

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nall apply checks passed");
