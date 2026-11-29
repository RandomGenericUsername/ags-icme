// Contract runner: asserts lib/substitute.ts produces the shared fixtures'
// expected outputs in all three modes. Run with plain node (type stripping
// handles the .ts import): `node tests/contract.mjs` from this directory.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { UNRESOLVED_FILL, substitute } from "../lib/substitute.ts";

const root = dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(
  readFileSync(join(root, "fixtures", "substitution.json"), "utf-8"),
);

let failures = 0;

function fail(kase, label, detail) {
  failures += 1;
  console.error(`FAIL ${kase.name} [${label}]\n${detail}`);
}

function checkOutput(kase, label, actual, expected) {
  if (actual !== expected) {
    fail(kase, label, `  expected: ${expected}\n  actual:   ${actual}`);
    return false;
  }
  return true;
}

for (const kase of fixtures.cases) {
  // 1. Preview mode: today's display contract. Unresolvable and invalid
  //    placeholders render the marker; everything else matches itr.
  checkOutput(kase, "preview", substitute(kase.svg, kase.mappings, kase.scheme), kase.expected);

  // 2. Safe mode: the faithful itr mirror. An unresolved case must raise the
  //    Python error it names (and the pinned message when the fixture has one).
  if (kase.unresolved) {
    try {
      const actual = substitute(kase.svg, kase.mappings, kase.scheme, "safe");
      fail(kase, "safe", `  expected ${kase.python_error}, got output: ${actual}`);
    } catch (error) {
      if (error.name !== kase.python_error) {
        fail(kase, "safe", `  expected ${kase.python_error}, got ${error.name}: ${error.message}`);
      } else if (kase.message !== undefined && error.message !== kase.message) {
        fail(kase, "safe", `  expected message: ${kase.message}\n  actual message:   ${error.message}`);
      }
    }
  } else {
    checkOutput(kase, "safe", substitute(kase.svg, kase.mappings, kase.scheme, "safe"), kase.expected);
    // A valid token resolves identically with leave-token semantics enabled.
    checkOutput(kase, "unsafe", substitute(kase.svg, kase.mappings, kase.scheme, "unsafe"), kase.expected);
  }

  // 3. Unsafe mode: pinned explicitly for cases whose safe behavior differs.
  if (kase.unsafe_expected !== undefined) {
    checkOutput(
      kase,
      "unsafe",
      substitute(kase.svg, kase.mappings, kase.scheme, "unsafe"),
      kase.unsafe_expected,
    );
  }
}

if (failures > 0) {
  console.error(`${failures} case(s) mismatched`);
  process.exitCode = 1;
} else {
  console.log(`${fixtures.cases.length} cases agree (preview + safe + unsafe)`);
  console.log(`unresolved marker: ${UNRESOLVED_FILL}`);
}
