// The workbench corpus: the authoring checkout's `icons.yaml`, as the engine
// resolves it.
//
// Two sources, one model (REQ-011):
//   - STRUCTURE comes from `readManifestRows` (`manifest-read.ts`): surface,
//     serves, the styles axis, the fixed `bar_mappings.states` table and each
//     row's state/style/template/output.
//   - ART, merged `color_mappings` (with origin) and the palette come from the
//     pinned itr CLI through `itr mapping show` (`artFromShow`), so the GUI
//     never parses or renders a template itself.
//
// The inventory keeps the descriptor's declared call-site layout (`layout.ts`); every group,
// style, state key and row here is the real corpus, not a mockup subset.
//
// Pure: no gi://*, no ags/* imports.

import { tokenFamily } from "../substitute.ts";
import type { Surface } from "./layout.ts";
import type { ManifestGroupRow, ManifestRows, ManifestVariantRow } from "./manifest-read.ts";

/** The implicit style a group without a `styles:` axis carries. */
export const IMPLICIT_STYLE = "default";

/** Art + pins for one manifest row, keyed by template path at merge time. */
export interface CorpusArtRow {
  svg: string;
  /** Entries whose origin is the group's own `color_mappings`. */
  groupPins?: Record<string, string>;
  /** Entries whose origin is the variant's `color_mappings`. */
  variantPins?: Record<string, string>;
  /** Entries whose origin is the group's `style_mappings[<row style>]`. */
  stylePins?: Record<string, string>;
}

/** group -> variant name -> art. */
export type ArtTable = Record<string, Record<string, CorpusArtRow>>;

/** One resolved row: the manifest row plus the art it draws. */
export interface CorpusVariantDef {
  name: string;
  state: string;
  style: string;
  template: string;
  output: string;
  surface?: Surface;
  svg: string;
  /** `COLOR_*` row pins (genuine tints). */
  pins: Record<string, string>;
  /** `OPACITY_*` row params (the level ladders). */
  params: Record<string, string>;
}

/** One resolved group. */
export interface GroupDef {
  group: string;
  surface: Surface;
  serves: Surface[];
  /** Declared styles; empty means the implicit single style `default`. */
  styles: string[];
  /** Per-surface style resolution (the legacy `surface_styles`). */
  surfaceStyles: Record<string, string>;
  /** schema_major 3: the declared default drawing (`default_style`). */
  defaultStyle?: string;
  /** schema_major 3: where-it-draws overrides (`category_styles`). */
  categoryStyles: Record<string, string>;
  /** schema_major 3: explicit answers for missing `<state>/<style>` cells. */
  substitutions: Record<string, string>;
  /** The fixed state table (state key -> the row that draws it). */
  states: Record<string, string>;
  /** state -> style -> row name (one cell per declared style). */
  cells: Record<string, Record<string, string>>;
  /** Rows in manifest order. */
  variants: Record<string, CorpusVariantDef>;
  /** The group's own `color_mappings`. */
  groupPins: Record<string, string>;
  /** schema_major 3: persistent style-level token layer (`style_mappings`). */
  styleMappings: Record<string, Record<string, string>>;
  /** A staged new category has no corpus rows yet. */
  shell?: boolean;
}

export type Corpus = Record<string, GroupDef>;

/** No corpus loaded: every group read is a miss (and the view says so). */
export const EMPTY_CORPUS: Corpus = {};

function splitPins(mappings: Record<string, string>): {
  pins: Record<string, string>;
  params: Record<string, string>;
} {
  const pins: Record<string, string> = {};
  const params: Record<string, string> = {};
  for (const [token, value] of Object.entries(mappings)) {
    if (tokenFamily(token) === "opacity") params[token] = String(value);
    else pins[token] = String(value);
  }
  return { pins, params };
}

function variantDef(row: ManifestVariantRow, art: CorpusArtRow | undefined, styles: string[]): CorpusVariantDef {
  const merged = { ...row.mappings, ...(art?.variantPins ?? {}) };
  const { pins, params } = splitPins(merged);
  return {
    name: row.name,
    state: row.state,
    style: row.style ?? styles[0] ?? IMPLICIT_STYLE,
    template: row.template,
    output: row.output,
    surface: row.surface,
    svg: art?.svg ?? "",
    pins,
    params,
  };
}

function groupDef(row: ManifestGroupRow, art: Record<string, CorpusArtRow> | undefined): GroupDef {
  const styles = [...row.styles];
  const variants: Record<string, CorpusVariantDef> = {};
  const cells: Record<string, Record<string, string>> = {};
  const styleMappings: Record<string, Record<string, string>> = {};
  for (const [style, pins] of Object.entries(row.styleMappings ?? {})) {
    styleMappings[style] = { ...pins };
  }
  for (const variant of row.variants) {
    const resolved = variantDef(variant, art?.[variant.name], styles);
    variants[resolved.name] = resolved;
    cells[resolved.state] ??= {};
    cells[resolved.state][resolved.style] = resolved.name;
    const stylePins = art?.[resolved.name]?.stylePins;
    if (stylePins !== undefined && Object.keys(stylePins).length > 0) {
      styleMappings[resolved.style] = {
        ...(styleMappings[resolved.style] ?? {}),
        ...stylePins,
      };
    }
  }
  const states: Record<string, string> = {};
  for (const [state, name] of Object.entries(row.states)) {
    states[state] = name;
    // A bar_mappings state resolves to a row; keep the cell table honest even
    // for a group whose state table names a row under a different key.
    cells[state] ??= {};
    cells[state][variants[name]?.style ?? IMPLICIT_STYLE] = name;
  }
  const groupArt = art?.["*"]?.groupPins ?? {};
  const groupMappings = { ...row.mappings, ...groupArt };
  const groupPins: Record<string, string> = {};
  for (const [token, value] of Object.entries(groupMappings)) groupPins[token] = String(value);
  return {
    group: row.group,
    surface: row.surface,
    serves: [...row.serves],
    styles,
    surfaceStyles: { ...row.surfaceStyles },
    ...(row.defaultStyle === undefined ? {} : { defaultStyle: row.defaultStyle }),
    categoryStyles: { ...row.categoryStyles },
    substitutions: { ...row.substitutions },
    states,
    cells,
    variants,
    groupPins,
    styleMappings,
  };
}

/** Build the engine corpus from the manifest rows plus the CLI's art table. */
export function buildCorpus(rows: ManifestRows, art: ArtTable = {}): Corpus {
  const corpus: Corpus = {};
  for (const row of Object.values(rows)) {
    corpus[row.group] = groupDef(row, art[row.group]);
  }
  return corpus;
}

/** The itr `mapping show` payload this module reads (structural, no import). */
export interface ShowLike {
  groups: ReadonlyArray<{
    group: string;
    variants: ReadonlyArray<{
      variant: string;
      svg_body: string;
      mappings: ReadonlyArray<{ placeholder: string; token: string; origin: string }>;
    }>;
  }>;
}

/**
 * Convert `itr mapping show` into the art table.
 *
 * `groupPins` is stored under the reserved `*` key: a group has one
 * `color_mappings` block, so it cannot collide with a variant name (schema:
 * variant names have no `*`).
 */
export function artFromShow(show: ShowLike): ArtTable {
  const art: ArtTable = {};
  for (const group of show.groups) {
    const table: Record<string, CorpusArtRow> = {};
    const groupPins: Record<string, string> = {};
    for (const view of group.variants) {
      const variantPins: Record<string, string> = {};
      const stylePins: Record<string, string> = {};
      for (const entry of view.mappings) {
        if (entry.origin === "group") groupPins[entry.placeholder] = entry.token;
        else if (entry.origin === "style") stylePins[entry.placeholder] = entry.token;
        else if (entry.origin === "variant") variantPins[entry.placeholder] = entry.token;
      }
      table[view.variant] = {
        svg: view.svg_body,
        groupPins: { ...groupPins },
        variantPins,
        ...(Object.keys(stylePins).length === 0 ? {} : { stylePins }),
      };
    }
    table["*"] = { svg: "", groupPins };
    art[group.group] = table;
  }
  return art;
}

/** Row names in manifest order. */
export function variantsOf(group: GroupDef): string[] {
  return Object.keys(group.variants);
}

/** The consumer category a surface sits in (schema_major 3). */
export function categoryForSurface(surface?: string): "bar" | "panel" {
  return surface === "wallpaper" ? "bar" : "panel";
}

/** The style a category renders: `category_styles`, else the default drawing. */
export function styleForCategory(group: GroupDef, category: "bar" | "panel"): string {
  const declared = group.categoryStyles[category];
  if (declared !== undefined) return declared;
  return group.defaultStyle ?? stylesOf(group)[0];
}

/**
 * What a missing `(state, style)` cell shows (schema_major 3):
 * a valid explicit override, the automatic default drawing, or the internal
 * missing marker (`not_drawn`) when no style draws the state. Legacy persisted
 * `not_drawn` substitutions are treated as no override (the option is retired).
 */
export function substituteFor(
  group: GroupDef,
  state: string,
  style: string,
): { kind: "drawn" } | { kind: "not_drawn" } | { kind: "style"; style: string } {
  if (group.cells[state]?.[style] !== undefined) return { kind: "drawn" };
  const styles = stylesOf(group);
  const explicit = group.substitutions[`${state}/${style}`];
  if (
    explicit !== undefined &&
    explicit !== "not_drawn" &&
    explicit !== style &&
    styles.includes(explicit) &&
    group.cells[state]?.[explicit] !== undefined
  ) {
    return { kind: "style", style: explicit };
  }
  const fallback = group.defaultStyle ?? styles[0];
  if (fallback !== undefined && fallback !== style && group.cells[state]?.[fallback] !== undefined) {
    return { kind: "style", style: fallback };
  }
  return { kind: "not_drawn" };
}

/** The style a surface renders: category rule, else the legacy surface map. */
export function styleForSurface(group: GroupDef, surface?: string): string {
  if (surface !== undefined) {
    const category = group.categoryStyles[categoryForSurface(surface)];
    if (category !== undefined) return category;
    if (group.surfaceStyles[surface] !== undefined) {
      return group.surfaceStyles[surface];
    }
  }
  if (group.defaultStyle !== undefined) return group.defaultStyle;
  return stylesOf(group)[0];
}

/** The style list a group offers (declared or the implicit default). */
export function stylesOf(group: GroupDef): string[] {
  return group.styles.length > 0 ? [...group.styles] : [IMPLICIT_STYLE];
}

/** True when the group declares a `styles:` axis (not the implicit default). */
export function declaresStyles(group: GroupDef): boolean {
  return group.styles.length > 0;
}

/** The row that draws `state` under `style` (falls back to the state table). */
export function rowForState(group: GroupDef, state: string, style?: string): string | undefined {
  const resolvedStyle = style ?? stylesOf(group)[0];
  return group.cells[state]?.[resolvedStyle] ?? group.states[state] ?? group.variants[state]?.name;
}
