// Structural reader for the schema_major 2 `icons.yaml` group map.
//
// D5 keeps YAML writing in Python: every row edit goes through `itr manifest`
// (`lib/itr.ts`). Reads are split the same way where the CLI has an answer:
// art bodies, merged `color_mappings` (with origin) and the palette come from
// `itr mapping show`. The CLI cannot report three structural facts the
// workbench needs to resolve a state - the group's `surface` / `serves`, its
// `styles` axis and the fixed `bar_mappings.states` table - so this module
// reads exactly those row keys from the manifest text.
//
// It is deliberately a row reader, not a YAML parser: it walks the two-space
// block structure the schema fixes and ignores every key it does not know. It
// never rewrites the file, and it fails loudly (ManifestReadError) on a
// construct it cannot read instead of guessing.
//
// Pure: no gi://*, no ags/* imports, so plain node runs it.

import type { Surface } from "./layout.ts";
import { NAME_RE } from "./save-plan.ts";

export const SURFACE_CLASSES: ReadonlyArray<Surface> = ["wallpaper", "dark-glass", "solid"];

const SURFACES = new Set<string>(SURFACE_CLASSES);

/**
 * Top-level schema keys that are not groups. The corpus has no top-level
 * version (and this reader must not require one); known settings keys are
 * ignored. Anything else at top level must be a group mapping.
 */
const TOP_LEVEL_NON_GROUP = new Set(["template_dir", "output_dir", "unsafe"]);

/** `bar_mappings` keys that describe the widget, not a state. */
const BAR_MAPPING_SCALAR_KEYS = new Set(["widget", "icon_size"]);

export class ManifestReadError extends Error {
  readonly where: string;

  constructor(where: string, detail: string) {
    super(`${where}: ${detail}`);
    this.name = "ManifestReadError";
    this.where = where;
  }
}

/** One `variants:` row as the manifest states it. */
export interface ManifestVariantRow {
  name: string;
  /** The state key this row draws (schema default: the row name). */
  state: string;
  /** Declared style for a styled group (schema default: implicit `default`). */
  style?: string;
  template: string;
  output: string;
  /** Per-variant surface override (art painted on its own layer). */
  surface?: Surface;
  mappings: Record<string, string>;
}

/** One top-level group entry. */
export interface ManifestGroupRow {
  group: string;
  surface: Surface;
  serves: Surface[];
  /** Empty means the implicit single style `default`. */
  styles: string[];
  /** Per-surface style resolution (`surface_styles`, legacy optional). */
  surfaceStyles: Record<string, string>;
  /** schema_major 3: the default drawing (`default_style`, else styles[0]). */
  defaultStyle?: string;
  /** schema_major 3: the where-it-draws overrides (`bar` / `panel`). */
  categoryStyles: Record<string, string>;
  /** schema_major 3: explicit answers for missing `<state>/<style>` cells. */
  substitutions: Record<string, string>;
  mappings: Record<string, string>;
  /** schema_major 3: persistent per-style token layer, keyed by declared style. */
  styleMappings: Record<string, Record<string, string>>;
  /** The fixed `bar_mappings.states` table (state key -> variant name). */
  states: Record<string, string>;
  variants: ManifestVariantRow[];
}

export type ManifestRows = Record<string, ManifestGroupRow>;

function scalar(raw: string): string {
  const value = raw.trim();
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

const KEY_LINE = /^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/;
const ITEM_LINE = /^-\s*(.*)$/;

function keyValue(line: string): { key: string; value: string } | null {
  const match = KEY_LINE.exec(line);
  if (match === null) return null;
  return { key: match[1], value: (match[2] ?? "").trim() };
}

function inlineList(value: string): string[] | null {
  const text = value.trim();
  if (!text.startsWith("[") || !text.endsWith("]")) return null;
  const inner = text.slice(1, -1).trim();
  if (inner === "") return [];
  return inner.split(",").map((entry) => scalar(entry));
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/**
 * YAML inline comments are unsupported on value lines: the corpus reader is a
 * row walker, not a YAML parser, so `key: value # note` would otherwise be
 * read as part of the value. A `#` inside a quoted scalar is legal.
 */
function assertNoInlineComment(line: string, where: string): void {
  let quote: string | null = null;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote !== null) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "#") {
      throw new ManifestReadError(
        where,
        `inline comments on value lines are not supported: '${line.trim()}'`,
      );
    }
  }
}

/** Record one `bar_mappings.states` cell; a duplicate key is an error. */
function setState(
  row: ManifestGroupRow,
  key: string,
  value: string,
  where: string,
): void {
  if (Object.prototype.hasOwnProperty.call(row.states, key)) {
    throw new ManifestReadError(where, `duplicate state key '${key}'`);
  }
  row.states[key] = scalar(value);
}

function surfaceOf(value: string, where: string): Surface {
  if (!SURFACES.has(value)) {
    throw new ManifestReadError(where, `'${value}' is not one of ${SURFACE_CLASSES.join(", ")}`);
  }
  return value as Surface;
}

type Section =
  | "none"
  | "group"
  | "serves"
  | "styles"
  | "surfaceStyles"
  | "categoryStyles"
  | "substitutions"
  | "groupPins"
  | "styleMappings"
  | "styleMapPins"
  | "barMappings"
  | "states"
  | "variants"
  | "variantPins";

/**
 * Read the structural rows of an `icons.yaml` document.
 *
 * Unknown keys are skipped, the `defaults:` vocabulary block (a different
 * file's shape) is skipped, and a duplicate group / variant / malformed row is
 * an error rather than silent data loss.
 */
export function readManifestRows(text: string): ManifestRows {
  const rows: ManifestRows = {};
  let group: ManifestGroupRow | null = null;
  let variant: ManifestVariantRow | null = null;
  let styleMapName: string | null = null;
  let section: Section = "none";

  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index];
    const where = `icons.yaml:${index + 1}`;
    if (raw.includes("\t")) throw new ManifestReadError(where, "tab indentation is not supported");
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    assertNoInlineComment(raw, where);
    const indent = indentOf(raw);

    if (indent === 0) {
      const entry = keyValue(line);
      if (entry === null) {
        throw new ManifestReadError(where, `expected a top-level group key: '${line}'`);
      }
      if (TOP_LEVEL_NON_GROUP.has(entry.key)) {
        group = null;
        variant = null;
        styleMapName = null;
        section = "none";
        continue;
      }
      if (entry.value !== "") {
        throw new ManifestReadError(
          where,
          `top-level key '${entry.key}' is not a group (expected a '<group>:' mapping)`,
        );
      }
      if (entry.key === "defaults") {
        // `defaults.yaml` shape pasted into a group map: not a group.
        group = null;
        variant = null;
        styleMapName = null;
        section = "none";
        continue;
      }
      if (!NAME_RE.test(entry.key)) {
        throw new ManifestReadError(
          where,
          `'${entry.key}' is neither a known top-level key nor a group name (^[a-z0-9][a-z0-9-]*$)`,
        );
      }
      if (rows[entry.key] !== undefined) {
        throw new ManifestReadError(where, `duplicate group '${entry.key}'`);
      }
      group = {
        group: entry.key,
        surface: "wallpaper",
        serves: [],
        styles: [],
        surfaceStyles: {},
        categoryStyles: {},
        substitutions: {},
        mappings: {},
        styleMappings: {},
        states: {},
        variants: [],
      };
      rows[entry.key] = group;
      variant = null;
      styleMapName = null;
      section = "group";
      continue;
    }

    if (group === null) continue; // inside a skipped block
    const current: ManifestGroupRow = group;

    if (indent === 2) {
      const entry = keyValue(line);
      if (entry === null) throw new ManifestReadError(where, `unreadable group row '${line}'`);
      variant = null;
      styleMapName = null;
      switch (entry.key) {
        case "surface":
          current.surface = surfaceOf(scalar(entry.value), where);
          section = "group";
          break;
        case "serves": {
          const inline = inlineList(entry.value);
          if (inline !== null) {
            current.serves = inline.map((value) => surfaceOf(value, where));
            section = "group";
          } else {
            section = "serves";
          }
          break;
        }
        case "styles": {
          const inline = inlineList(entry.value);
          if (inline !== null) {
            current.styles = inline;
            section = "group";
          } else {
            section = "styles";
          }
          break;
        }
        case "default_style":
          if (entry.value === "") {
            throw new ManifestReadError(where, "'default_style' must be a scalar style name");
          }
          group.defaultStyle = scalar(entry.value);
          section = "group";
          break;
        case "category_styles":
          if (entry.value === "{}") {
            section = "group";
            break;
          }
          if (entry.value !== "") {
            throw new ManifestReadError(where, "'category_styles' must be a block mapping");
          }
          section = "categoryStyles";
          break;
        case "substitutions":
          if (entry.value === "{}") {
            section = "group";
            break;
          }
          if (entry.value !== "") {
            throw new ManifestReadError(where, "'substitutions' must be a block mapping");
          }
          section = "substitutions";
          break;
        case "surface_styles":
          if (entry.value === "{}") {
            section = "group";
            break;
          }
          if (entry.value !== "") {
            throw new ManifestReadError(where, "'surface_styles' must be a block mapping");
          }
          section = "surfaceStyles";
          break;
        case "color_mappings":
          if (entry.value === "{}") {
            section = "group";
            break;
          }
          if (entry.value !== "") {
            throw new ManifestReadError(where, "'color_mappings' must be a block mapping");
          }
          section = "groupPins";
          break;
        case "style_mappings":
          if (entry.value === "{}") {
            section = "group";
            break;
          }
          if (entry.value !== "") {
            throw new ManifestReadError(where, "'style_mappings' must be a block mapping");
          }
          section = "styleMappings";
          break;
        case "bar_mappings":
          section = "barMappings";
          break;
        case "variants":
          if (entry.value !== "") {
            throw new ManifestReadError(where, "'variants' must be a block sequence");
          }
          section = "variants";
          break;
        default:
          section = "group";
          break;
      }
      continue;
    }

    if (indent === 4) {
      if (section === "styleMappings" || section === "styleMapPins") {
        const entry = keyValue(line);
        if (entry === null) throw new ManifestReadError(where, `unreadable style_mappings row '${line}'`);
        if (entry.value !== "") {
          throw new ManifestReadError(where, "'style_mappings' entries must be block mappings");
        }
        styleMapName = entry.key;
        current.styleMappings[styleMapName] ??= {};
        section = "styleMapPins";
        continue;
      }
      const item = ITEM_LINE.exec(line);
      if (item !== null) {
        const rest = item[1].trim();
        if (section === "serves") {
          current.serves.push(surfaceOf(scalar(rest), where));
          continue;
        }
        if (section === "styles") {
          current.styles.push(scalar(rest));
          continue;
        }
        if (rest.startsWith("{")) {
          throw new ManifestReadError(where, "flow-style variant rows are not supported");
        }
        variant = {
          name: "",
          state: "",
          template: "",
          output: "",
          mappings: {},
        };
        current.variants.push(variant);
        const entry = keyValue(rest);
        if (entry !== null) applyVariantKey(variant, entry.key, entry.value, where);
        section = "variants";
        continue;
      }
      const entry = keyValue(line);
      if (entry === null) throw new ManifestReadError(where, `unreadable group row '${line}'`);
      if (section === "surfaceStyles") {
        current.surfaceStyles[entry.key] = scalar(entry.value);
        continue;
      }
      if (section === "categoryStyles") {
        current.categoryStyles[entry.key] = scalar(entry.value);
        continue;
      }
      if (section === "substitutions") {
        current.substitutions[entry.key] = scalar(entry.value);
        continue;
      }
      if (section === "groupPins") {
        current.mappings[entry.key] = scalar(entry.value);
        continue;
      }
      if (section === "barMappings") {
        if (entry.key === "states") {
          section = "states";
          continue;
        }
        // A `bar_mappings` sibling key (widget/icon_size/…) is descriptor
        // data, never a state. The old reader let any key after `states`
        // become a state; this keeps the block key-order independent.
        continue;
      }
      if (section === "states") {
        if (entry.key === "states") {
          throw new ManifestReadError(where, "duplicate 'bar_mappings.states' block");
        }
        if (BAR_MAPPING_SCALAR_KEYS.has(entry.key)) {
          section = "barMappings";
          continue;
        }
        throw new ManifestReadError(
          where,
          `key '${entry.key}' after bar_mappings.states is not a state`,
        );
      }
      continue;
    }

    if (indent === 6) {
      const entry = keyValue(line);
      if (entry === null) throw new ManifestReadError(where, `unreadable variant row '${line}'`);
      if (section === "styleMapPins") {
        if (styleMapName === null) {
          throw new ManifestReadError(where, "style mapping row outside a style");
        }
        current.styleMappings[styleMapName][entry.key] = scalar(entry.value);
        continue;
      }
      if (section === "states" && variant === null) {
        if (entry.value === "") {
          throw new ManifestReadError(where, `state '${entry.key}' has no variant`);
        }
        setState(current, entry.key, entry.value, where);
        continue;
      }
      if (variant === null) {
        throw new ManifestReadError(where, `row outside a variant: '${line}'`);
      }
      if (entry.key === "color_mappings") {
        if (entry.value === "{}") {
          section = "variants";
          continue;
        }
        if (entry.value !== "") {
          throw new ManifestReadError(where, "'color_mappings' must be a block mapping");
        }
        section = "variantPins";
        continue;
      }
      applyVariantKey(variant, entry.key, entry.value, where);
      section = "variants";
      continue;
    }

    if (indent === 8) {
      if (variant === null || section !== "variantPins") {
        throw new ManifestReadError(where, `row outside a variant mapping: '${line}'`);
      }
      const entry = keyValue(line);
      if (entry === null) throw new ManifestReadError(where, `unreadable mapping row '${line}'`);
      variant.mappings[entry.key] = scalar(entry.value);
      continue;
    }

    throw new ManifestReadError(where, `unexpected indentation (${indent})`);
  }

  for (const row of Object.values(rows)) finalizeGroup(row);
  return rows;
}

function applyVariantKey(
  variant: ManifestVariantRow,
  key: string,
  value: string,
  where: string,
): void {
  switch (key) {
    case "name":
      variant.name = scalar(value);
      break;
    case "state":
      variant.state = scalar(value);
      break;
    case "style":
      variant.style = scalar(value);
      break;
    case "template":
      variant.template = scalar(value);
      break;
    case "output":
      variant.output = scalar(value);
      break;
    case "surface":
      variant.surface = surfaceOf(scalar(value), where);
      break;
    default:
      break;
  }
}

function finalizeGroup(row: ManifestGroupRow): void {
  const where = `group '${row.group}'`;
  if (row.serves.length === 0) row.serves = [row.surface];
  if (!row.serves.includes(row.surface)) {
    throw new ManifestReadError(where, `serves ${row.serves.join(", ")} omits ${row.surface}`);
  }
  if (row.variants.length === 0) {
    throw new ManifestReadError(where, "declares no variants");
  }
  const names = new Set<string>();
  const cells = new Set<string>();
  const defaultStyle = row.styles[0] ?? "default";
  for (const variant of row.variants) {
    const at = `${where}.${variant.name || "?"}`;
    if (variant.name === "") throw new ManifestReadError(at, "row has no name");
    if (names.has(variant.name)) throw new ManifestReadError(at, "duplicate variant name");
    names.add(variant.name);
    if (variant.template === "") throw new ManifestReadError(at, "row has no template");
    if (variant.output === "") throw new ManifestReadError(at, "row has no output");
    if (variant.state === "") variant.state = variant.name;
    if (variant.style !== undefined && !row.styles.includes(variant.style)) {
      throw new ManifestReadError(at, `style '${variant.style}' is not declared on the group`);
    }
    const cell = `${variant.state}\u0000${variant.style ?? defaultStyle}`;
    if (cells.has(cell)) {
      throw new ManifestReadError(
        at,
        `duplicate (state, style) cell (${variant.state}, ${variant.style ?? defaultStyle})`,
      );
    }
    cells.add(cell);
  }
  for (const [style] of Object.entries(row.styleMappings)) {
    if (!row.styles.includes(style)) {
      throw new ManifestReadError(
        `${where}.style_mappings.${style}`,
        `names undeclared style '${style}'`,
      );
    }
  }
  for (const [surface, style] of Object.entries(row.surfaceStyles)) {
    if (!row.styles.includes(style)) {
      throw new ManifestReadError(`${where}.surface_styles.${surface}`, `names undeclared style '${style}'`);
    }
    if (!row.serves.includes(surface as Surface)) {
      throw new ManifestReadError(`${where}.surface_styles.${surface}`, "names a surface the group does not serve");
    }
  }
  for (const [state, name] of Object.entries(row.states)) {
    if (!names.has(name)) {
      throw new ManifestReadError(`${where}.states.${state}`, `names unknown variant '${name}'`);
    }
  }
}
