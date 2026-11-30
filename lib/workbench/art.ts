// Palette, surface contract and the honest-placeholder art for the workbench.
//
// Since REQ-011 the glyphs themselves come from the authoring checkout's
// corpus (`corpus.ts` + the pinned itr `mapping show`), not from this file: the
// tool files art, it never draws for you. What stays here is the part that is
// contract rather than corpus art:
//
//   - the surface contract: which palette role a surface's ink derives;
//   - the token-role fallbacks a fixture and the pre-generation window need;
//   - the empty placeholder a style without loaded art shows (dashed, honest).
//
// Pure: no gi://*, no ags/* imports.

import type { Surface } from "./layout.ts";

export const PALETTE_ROLES = [
  "on_backdrop",
  "on_surface",
  "surface",
  "primary",
  "primary_container",
  "on_primary_container",
  "error",
  "outline",
] as const;

export type PaletteRole = (typeof PALETTE_ROLES)[number];

/** The role map shape the platform Theme provider hands the editor. */
export type Palette = Record<string, string>;

/**
 * Fallback palette for headless runs and the pre-generation window.
 *
 * The live app replaces this with the platform provider's role map; the values
 * are the REQ-149 reference palette (mockup `PAL`), so the fixture's ink
 * assertions name the same bytes the mockup proved.
 */
export const FALLBACK_PALETTE: Palette = {
  on_backdrop: "#130c0f",
  on_surface: "#eedfe3",
  surface: "#191114",
  primary: "#feb0d2",
  primary_container: "#6d3350",
  on_primary_container: "#ffd8e7",
  error: "#ffb4ab",
  outline: "#9d8d92",
};

/** The surface contract: which ink a surface derives (ink is a result). */
export interface SurfaceContract {
  surface: Surface;
  role: PaletteRole;
  /** Chip background shown next to the ink swatch. */
  band: string;
  /** One human sentence; the role name is secondary metadata only. */
  sentence: string;
}

export const SURFACES: Record<Surface, SurfaceContract> = {
  wallpaper: {
    surface: "wallpaper",
    role: "on_backdrop",
    band: "#e43e90",
    sentence: "Ink computed for your wallpaper's bar band - you never pick it.",
  },
  "dark-glass": {
    surface: "dark-glass",
    role: "on_surface",
    band: "rgba(255,255,255,0.03)",
    sentence: "Ink for dark panel surfaces - computed, not chosen.",
  },
  solid: {
    surface: "solid",
    role: "on_surface",
    band: "rgba(255,255,255,0.03)",
    sentence: "Ink for solid panel surfaces - computed, not chosen.",
  },
};

/**
 * Fallback values for the canonical placeholder names.
 *
 * The corpus declares its own `color_mappings`; this map only keeps a render
 * resolvable when a row leaves a token to the vocabulary (`defaults.yaml`).
 * An explicit pin always wins; an empty pin means the computed surface ink.
 */
export const TOKEN_ROLES: Record<string, PaletteRole> = {
  COLOR_FOREGROUND: "on_backdrop",
  COLOR_ACCENT: "primary",
  COLOR_CAUTION: "error",
  COLOR_BADGE_BG: "primary_container",
  COLOR_ON_BADGE: "on_primary_container",
};

/** Roles offered by the placeholder editor's COLOR_* pins ("" = computed). */
export const PIN_ROLES: ReadonlyArray<string> = [
  "",
  "primary",
  "error",
  "on_surface",
  "primary_container",
  "on_primary_container",
  "outline",
];

export function svgWrap(inner: string): string {
  return `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
}

/** A style whose art for this state is not loaded yet (honest, dashed). */
export function emptyTemplate(): string {
  return svgWrap(
    '<rect x="4" y="4" width="16" height="16" rx="3" fill="none" ' +
      'stroke="{{COLOR_FOREGROUND}}" stroke-width="1.5" stroke-dasharray="4 3"/>',
  );
}
