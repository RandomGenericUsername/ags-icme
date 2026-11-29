// Display-only {{PLACEHOLDER}} substitution for icon previews.
//
// Mirrors PlaceholderSubstitutionService from itr v0.3.2. Two deliberate
// differences keep the preview from ever crashing:
//   - the default "preview" mode renders UNRESOLVED_FILL instead of raising for
//     an unresolvable placeholder (today's display contract);
//   - the "safe"/"unsafe" modes are the faithful itr mirror, used by the
//     fidelity fixture and the parity harness.
// Agreement between the two implementations is pinned by
// tests/fixtures/substitution.json (see tests/contract.mjs,
// tests/substitution.mjs and itr's tests/unit/domain/test_substitution_agreement.py).
//
// Token families (schema_major 2, itr domain/tokens.py):
//   COLOR_*   a declared role resolved through the scheme, or a #hex literal
//   OPACITY_* a numeric literal in [0, 1], emitted verbatim
//   other     the pre-v2 rule (role or #hex literal)
//
// Kept dependency-free with erasable types only so plain node can run it.

export const UNRESOLVED_FILL = "url(#icme-unresolved)";

export interface MappingTable {
  [placeholder: string]: string;
}

export interface SchemeTable {
  [token: string]: string;
}

/**
 * Substitution policy.
 *
 * - "preview" (default): display-only. An unresolvable or invalid placeholder
 *   renders UNRESOLVED_FILL; the preview never raises.
 * - "safe": itr's default render mode. Missing mappings, missing scheme keys
 *   and invalid OPACITY values raise the matching error.
 * - "unsafe": itr's `--unsafe` mode. Every unresolvable or invalid token is
 *   left verbatim, so an out-of-range opacity is never emitted.
 */
export type SubstitutionMode = "preview" | "safe" | "unsafe";

export class MissingMappingError extends Error {
  constructor(placeholder: string) {
    super(`Placeholder '{{${placeholder}}}' has no entry in color_mappings`);
    this.name = "MissingMappingError";
  }
}

export class ColorSchemeKeyNotFoundError extends Error {
  constructor(placeholder: string, schemeKey: string) {
    super(
      `color_mappings entry for '${placeholder}' references color scheme key '${schemeKey}' which does not exist`,
    );
    this.name = "ColorSchemeKeyNotFoundError";
  }
}

export class InvalidOpacityValueError extends Error {
  constructor(placeholder: string, value: string) {
    super(`Mapping for '${placeholder}' must be a numeric literal in [0, 1], got '${value}'`);
    this.name = "InvalidOpacityValueError";
  }
}

const PLACEHOLDER_RE = /\{\{(\w+)\}\}/g;
const COLOR_TOKEN_RE = /^COLOR_[A-Z0-9_]+$/;
const OPACITY_TOKEN_RE = /^OPACITY_[A-Z0-9_]+$/;
// Byte-for-byte the itr domain/tokens.py literal grammar.
const NUMERIC_LITERAL_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Classify a placeholder by the schema_major 2 token grammar. */
export function tokenFamily(placeholder: string): "color" | "opacity" | "other" {
  if (COLOR_TOKEN_RE.test(placeholder)) return "color";
  if (OPACITY_TOKEN_RE.test(placeholder)) return "opacity";
  return "other";
}

/** Whether `value` is a numeric literal inside [0, 1] (itr's parse_opacity_literal). */
export function isValidOpacityLiteral(value: string): boolean {
  if (!NUMERIC_LITERAL_RE.test(value)) return false;
  const number = Number(value);
  return number >= 0 && number <= 1;
}

function resolveToken(
  key: string,
  mappings: MappingTable,
  scheme: SchemeTable,
): string | Error {
  const value = mappings[key];
  if (value === undefined) return new MissingMappingError(key);

  if (tokenFamily(key) === "opacity") {
    return isValidOpacityLiteral(value) ? value : new InvalidOpacityValueError(key, value);
  }

  if (value.startsWith("#")) return value;

  const resolved = scheme[value];
  return resolved === undefined ? new ColorSchemeKeyNotFoundError(key, value) : resolved;
}

export function substitute(
  svg: string,
  mappings: MappingTable,
  scheme: SchemeTable,
  mode: SubstitutionMode = "preview",
): string {
  return svg.replace(PLACEHOLDER_RE, (match: string, name: string) => {
    const resolved = resolveToken(name, mappings, scheme);
    if (resolved instanceof Error) {
      if (mode === "unsafe") return match;
      if (mode === "safe") throw resolved;
      return UNRESOLVED_FILL;
    }
    return resolved;
  });
}
