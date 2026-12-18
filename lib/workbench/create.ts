// Pure validation/normalisation for the two authoring flows the bench owns:
// a brand-new icon family (2a) and a new style on an existing icon (3a).
//
// Kept framework-free so `tests/workbench.mjs` can pin the same rules the GTK
// pane enforces (slug derivation, duplicate/grammar refusal, SVG normalisation
// and the family-typed import env) without a display.

import type { Corpus } from "./corpus.ts";
import type { Surface } from "./layout.ts";
import { analyzeFiles } from "./import.ts";
import { isWellFormedSvg } from "../svg.ts";
import { isValidName } from "./save-plan.ts";

const SURFACE_ORDER: ReadonlyArray<Surface> = ["wallpaper", "dark-glass", "solid"];

/** Derive the manifest group id from a human icon name. */
export function iconIdFromName(name: string): string {
  return String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface SvgImportReady {
  ok: true;
  /** Normalised SVG source (as `parseArt`/legacy import proposes it). */
  svg: string;
  /** Family-typed token proposal used by `importVariant`/`loadStyleArt`. */
  env: Record<string, string>;
}

export interface SvgImportRefused {
  ok: false;
  reason: string;
}

/**
 * Parse one chosen SVG the same way the import proposal does: normalise it,
 * reject malformed source, and build the env that tokenises literal paints
 * into `{{COLOR_FOREGROUND}}` while keeping opacity/ladder tokens family-typed.
 */
export function prepareSvgImport(raw: string): SvgImportReady | SvgImportRefused {
  const text = String(raw ?? "");
  if (text.trim() === "") return { ok: false, reason: "Choose an SVG file first." };
  const proposal = analyzeFiles([text]);
  const file = proposal.files[0];
  if (file === undefined || !isWellFormedSvg(file.svg)) {
    return { ok: false, reason: "That file is not a readable SVG." };
  }
  const env: Record<string, string> = {};
  for (const [token, value] of Object.entries(proposal.tokens)) env[token] = value;
  return { ok: true, svg: file.svg, env };
}

export interface NewIconDrawingInput {
  state: string;
  svg: string;
}

export type NewIconValidation =
  | { ok: true; id: string; primarySurface: Surface; serves: Surface[] }
  | { ok: false; reason: string };

/**
 * Validate a new icon draft before anything is staged. The grammar matches
 * `engine.createGroup`/`importVariant` (`NAME_RE`); the primary surface is the
 * first chosen surface in the composer's stable order (wallpaper if the bar
 * is on, else dark-glass if panels are on, else solid).
 */
export function validateNewIcon(
  corpus: Corpus,
  name: string,
  surfaces: readonly Surface[],
  drawings: readonly NewIconDrawingInput[],
): NewIconValidation {
  const trimmed = String(name ?? "").trim();
  if (trimmed === "") return { ok: false, reason: "Name the icon first." };
  const id = iconIdFromName(trimmed);
  if (id === "" || !isValidName(id)) {
    return { ok: false, reason: "Use at least one letter or number for the icon name." };
  }
  if (corpus[id] !== undefined) {
    return { ok: false, reason: `An icon named ${id} already exists.` };
  }
  const serves = SURFACE_ORDER.filter((surface) => surfaces.includes(surface));
  if (serves.length === 0) {
    return { ok: false, reason: "Choose at least one place it can draw: the bar, panels or solid backgrounds." };
  }
  if (drawings.length === 0) {
    return { ok: false, reason: "Add at least one drawing." };
  }
  const seen = new Set<string>();
  for (const row of drawings) {
    const state = String(row.state ?? "").trim();
    if (state === "") return { ok: false, reason: "Give every drawing a state name." };
    if (!isValidName(state)) {
      return {
        ok: false,
        reason: `State names use lowercase letters, numbers and hyphens only (got '${state}').`,
      };
    }
    if (seen.has(state)) {
      return { ok: false, reason: `Each drawing needs its own state name (duplicate '${state}').` };
    }
    seen.add(state);
    if (String(row.svg ?? "").trim() === "") {
      return { ok: false, reason: `Choose an SVG for the ${state} drawing.` };
    }
    const prepared = prepareSvgImport(row.svg);
    if (!prepared.ok) return { ok: false, reason: prepared.reason };
  }
  const primarySurface: Surface = serves.includes("wallpaper")
    ? "wallpaper"
    : serves.includes("dark-glass")
      ? "dark-glass"
      : "solid";
  return { ok: true, id, primarySurface, serves };
}

/** Refusal text for a new style name, or null when `engine.createStyle` will accept it. */
export function styleNameError(value: string, existingStyles: readonly string[]): string | null {
  const trimmed = String(value ?? "").trim();
  if (trimmed === "") return "Name the style first.";
  if (!isValidName(trimmed)) {
    return "Style names use lowercase letters, numbers and hyphens only.";
  }
  if (existingStyles.includes(trimmed)) return `A style named ${trimmed} already exists.`;
  return null;
}

/** The engine surface needed to map a state row to a representative variant. */
export interface StateVariantLookup {
  groups: Corpus;
  defaultStyleOf(groupId: string): string;
  tilesForStyle(
    groupId: string,
    style: string,
  ): Array<{ state: string; variant: string; hasRow: boolean }>;
}

/**
 * Pick an existing row for `state` so `loadStyleArt` can resolve the state
 * through `stateOf` (row state -> fallback to its own name). A corpus row wins,
 * then the fixed state table, then the current style's grid; a brand-new
 * variant-only icon can still map through its staged state name.
 */
export function representativeVariantForState(
  engine: StateVariantLookup,
  groupId: string,
  state: string,
): string {
  const group = engine.groups[groupId];
  if (group === undefined) return state;
  const direct = Object.values(group.variants).find((row) => row.state === state)?.name;
  if (direct !== undefined) return direct;
  const mapped = group.states[state];
  if (mapped !== undefined) return mapped;
  const tile = engine
    .tilesForStyle(groupId, engine.defaultStyleOf(groupId))
    .find((entry) => entry.state === state && entry.hasRow);
  return tile?.variant ?? state;
}
