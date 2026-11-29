// Family-typed substitution: the itr v0.3.2 mirror semantics. Run with plain
// node: `node tests/substitution.mjs` from the repo root.
import {
  ColorSchemeKeyNotFoundError,
  InvalidOpacityValueError,
  MissingMappingError,
  isValidOpacityLiteral,
  substitute,
  tokenFamily,
  UNRESOLVED_FILL,
} from "../lib/substitute.ts";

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

function checkThrows(name, fn, errorName, message) {
  try {
    fn();
    check(name, "no error", errorName);
  } catch (error) {
    const actual = message === undefined ? [error.name] : [error.name, error.message];
    const expected = message === undefined ? [errorName] : [errorName, message];
    check(name, actual, expected);
  }
}

const scheme = { foreground: "#e0e0e0", background: "#1a1a2e" };
const svg = (value) => `<path fill-opacity="${value}"/>`;

// --- family grammar -------------------------------------------------------
check("COLOR_* is the color family", tokenFamily("COLOR_ACCENT"), "color");
check("OPACITY_* is the opacity family", tokenFamily("OPACITY_BAR_1"), "opacity");
check("a non-family name is other", tokenFamily("FG"), "other");
check("lowercase is not an OPACITY_* name", tokenFamily("OPACITY_bar"), "other");
check("a bare OPACITY_ prefix is not a family name", tokenFamily("OPACITY_"), "other");
check("COLOR_foo is not a COLOR_* name", tokenFamily("COLOR_foo"), "other");

// --- opacity value space ---------------------------------------------------
for (const literal of ["1", "0.5", "0.50", ".5", "5e-1", "+0.5", "0.", "1e-1"]) {
  check(`valid opacity literal ${JSON.stringify(literal)}`, isValidOpacityLiteral(literal), true);
  check(
    `valid opacity ${JSON.stringify(literal)} is emitted verbatim`,
    substitute(svg(`{{OPACITY_BAR_1}}`), { OPACITY_BAR_1: literal }, scheme),
    svg(literal),
  );
}
for (const literal of ["-0.1", "1.5", "nan", "inf", "half", "", "1_0", "0x1", "1 ", " 1"]) {
  check(`invalid opacity literal ${JSON.stringify(literal)}`, isValidOpacityLiteral(literal), false);
}

// --- safe mode (the itr default) ------------------------------------------
checkThrows(
  "out-of-range opacity raises the itr message",
  () => substitute(svg("{{OPACITY_BAR_1}}"), { OPACITY_BAR_1: "1.5" }, scheme, "safe"),
  "InvalidOpacityValueError",
  "Mapping for 'OPACITY_BAR_1' must be a numeric literal in [0, 1], got '1.5'",
);
checkThrows(
  "non-numeric opacity raises the itr message",
  () => substitute(svg("{{OPACITY_BAR_1}}"), { OPACITY_BAR_1: "half" }, scheme, "safe"),
  "InvalidOpacityValueError",
  "Mapping for 'OPACITY_BAR_1' must be a numeric literal in [0, 1], got 'half'",
);
checkThrows(
  "hex is not an opacity value",
  () => substitute(svg("{{OPACITY_BAR_1}}"), { OPACITY_BAR_1: "#ff0066" }, scheme, "safe"),
  "InvalidOpacityValueError",
);
checkThrows(
  "missing mapping raises in safe mode",
  () => substitute(svg("{{GHOST}}"), {}, scheme, "safe"),
  "MissingMappingError",
  "Placeholder '{{GHOST}}' has no entry in color_mappings",
);
checkThrows(
  "missing scheme key raises in safe mode",
  () => substitute('<path fill="{{COLOR_ACCENT}}"/>', { COLOR_ACCENT: "surface" }, scheme, "safe"),
  "ColorSchemeKeyNotFoundError",
  "color_mappings entry for 'COLOR_ACCENT' references color scheme key 'surface' which does not exist",
);
checkThrows(
  "COLOR_* still rejects an opacity number",
  () => substitute('<path fill="{{COLOR_ACCENT}}"/>', { COLOR_ACCENT: "0.5" }, scheme, "safe"),
  "ColorSchemeKeyNotFoundError",
);
check(
  "an OPACITY_* number never consults the scheme",
  substitute(svg("{{OPACITY_BAR_1}}"), { OPACITY_BAR_1: "0.5" }, { "0.5": "#123456" }, "safe"),
  svg("0.5"),
);

// --- preview mode (today's display contract) -------------------------------
check(
  "preview renders invalid opacity as the unresolved marker",
  substitute(svg("{{OPACITY_BAR_1}}"), { OPACITY_BAR_1: "1.5" }, scheme),
  svg(UNRESOLVED_FILL),
);
check(
  "preview renders a missing mapping as the unresolved marker",
  substitute(svg("{{GHOST}}"), {}, scheme),
  svg(UNRESOLVED_FILL),
);
check(
  "preview leaves valid families resolved",
  substitute(
    '<g fill="{{COLOR_ACCENT}}" fill-opacity="{{OPACITY_BAR_1}}"/>',
    { COLOR_ACCENT: "foreground", OPACITY_BAR_1: "0.25" },
    scheme,
  ),
  '<g fill="#e0e0e0" fill-opacity="0.25"/>',
);

// --- unsafe mode (itr --unsafe) --------------------------------------------
check(
  "unsafe leaves an invalid opacity verbatim",
  substitute(svg("{{OPACITY_BAR_1}}"), { OPACITY_BAR_1: "1.5" }, scheme, "unsafe"),
  svg("{{OPACITY_BAR_1}}"),
);
check(
  "unsafe leaves a missing mapping verbatim",
  substitute(svg("{{GHOST}}"), {}, scheme, "unsafe"),
  svg("{{GHOST}}"),
);
check(
  "unsafe leaves a missing scheme key verbatim",
  substitute('<path fill="{{COLOR_ACCENT}}"/>', { COLOR_ACCENT: "surface" }, scheme, "unsafe"),
  '<path fill="{{COLOR_ACCENT}}"/>',
);
check(
  "unsafe still resolves a valid opacity",
  substitute(svg("{{OPACITY_BAR_1}}"), { OPACITY_BAR_1: "0.5" }, scheme, "unsafe"),
  svg("0.5"),
);
check(
  "unsafe never emits an out-of-range number",
  substitute(svg("{{OPACITY_BAR_1}}"), { OPACITY_BAR_1: "1.5" }, scheme, "unsafe").includes("1.5"),
  false,
);

// --- color + other families stay v1 ---------------------------------------
check(
  "COLOR_* resolves a declared role through the scheme",
  substitute('<path fill="{{COLOR_ACCENT}}"/>', { COLOR_ACCENT: "foreground" }, scheme),
  '<path fill="#e0e0e0"/>',
);
check(
  "COLOR_* passes a hex literal through",
  substitute('<path fill="{{COLOR_ACCENT}}"/>', { COLOR_ACCENT: "#ff0066" }, scheme),
  '<path fill="#ff0066"/>',
);
check(
  "OTHER family keeps the v1 rule",
  substitute('<path fill="{{FG}}"/>', { FG: "foreground" }, scheme),
  '<path fill="#e0e0e0"/>',
);
check(
  "placeholders are replaced globally",
  substitute('<path fill="{{FG}}"/><path stroke="{{FG}}"/>', { FG: "foreground" }, scheme),
  '<path fill="#e0e0e0"/><path stroke="#e0e0e0"/>',
);

// --- error identities ------------------------------------------------------
check(
  "the error classes are exported for callers",
  [
    new InvalidOpacityValueError("OPACITY_BAR_1", "1.5").name,
    new MissingMappingError("GHOST").name,
    new ColorSchemeKeyNotFoundError("COLOR_ACCENT", "surface").name,
  ],
  ["InvalidOpacityValueError", "MissingMappingError", "ColorSchemeKeyNotFoundError"],
);

if (failures > 0) {
  console.error(`${failures} case(s) mismatched`);
  process.exitCode = 1;
} else {
  console.log("substitution cases agree");
}
