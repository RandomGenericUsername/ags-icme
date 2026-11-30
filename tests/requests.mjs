#!/usr/bin/env node
// The editor's `ags request` mapping (REQ-013 one-press open).
//
// Run from the repo root: node tests/requests.mjs

import { handleEditorRequest } from "../lib/requests.ts";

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

function run(argv) {
  const calls = [];
  let response = null;
  handleEditorRequest(argv, (value) => (response = value), {
    show: () => calls.push("show"),
    hide: () => calls.push("hide"),
  });
  return { calls, response };
}

check("toggle presents (never toggles off)", run(["toggle"]), { calls: ["show"], response: "ok" });
check("toggle is idempotent on a visible window", [run(["toggle"]), run(["toggle"])], [
  { calls: ["show"], response: "ok" },
  { calls: ["show"], response: "ok" },
]);
check("show presents", run(["show"]), { calls: ["show"], response: "ok" });
check("hide hides", run(["hide"]), { calls: ["hide"], response: "ok" });
check("popup-close hides", run(["popup-close"]), { calls: ["hide"], response: "ok" });
check("an unknown request is named back", run(["nope", "a"]), {
  calls: [],
  response: "unknown request: nope a",
});
// The hide/unmap path used to wedge the reply flush (BUG-002): after a hide,
// a show must still answer and present the same one window.
check("hide then show still answers both turns", [run(["hide"]), run(["show"])], [
  { calls: ["hide"], response: "ok" },
  { calls: ["show"], response: "ok" },
]);

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nrequest surface cases agree");
