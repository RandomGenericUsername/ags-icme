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
  on_surface_variant: "#d7c1c6",
  surface: "#191114",
  surface_variant: "#524347",
  surface_container: "#261d20",
  surface_container_high: "#31282b",
  surface_container_highest: "#3c3235",
  surface_container_low: "#21191c",
  surface_container_lowest: "#140b0f",
  primary: "#feb0d2",
  on_primary: "#5c1136",
  primary_container: "#6d3350",
  on_primary_container: "#ffd8e7",
  secondary: "#e8bccf",
  on_secondary: "#452935",
  secondary_container: "#5c3f4c",
  on_secondary_container: "#ffd8e7",
  tertiary: "#f3b7c8",
  on_tertiary: "#4a2533",
  tertiary_container: "#633b4a",
  on_tertiary_container: "#ffd8e4",
  error: "#ffb4ab",
  error_container: "#93000a",
  on_error: "#690005",
  on_error_container: "#ffdad6",
  outline: "#9d8d92",
  outline_variant: "#524347",
  inverse_surface: "#eedfe3",
  inverse_on_surface: "#362d30",
  inverse_primary: "#8b4f6c",
  scrim: "#000000",
  shadow: "#000000",
  surface_tint: "#feb0d2",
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

/**
 * One role in a token's pin dropdown.
 *
 * The role list is derived from the live skin palette (the Theme provider's
 * role -> hex map), never a hardcoded subset: the corpus uses roles outside any
 * short list (`surface_container_high`, `tertiary`, `on_primary`, ...).
 */
export interface TokenRoleOption {
  /** Palette role name; "" is the computed surface ink (no pin). */
  role: string;
  /** Text shown in the dropdown (role name plus availability/color). */
  label: string;
  /** The skin hex for the role, or null when the skin does not carry it. */
  color: string | null;
  /** True when the skin palette resolves this role. */
  available: boolean;
  /** True when the corpus vocabulary declares the role (skin or not). */
  declared: boolean;
}

export const COMPUTED_ROLE_LABEL = "Computed - no pin";

/**
 * Derive the pin dropdown from the skin palette, sorted, never a curated list.
 *
 * The computed (unpinned) entry is always first. The skin's roles follow by
 * name. A role declared by the corpus vocabulary (`vocabulary.json` `roles`) or
 * the current pin that the skin does not resolve is kept and marked
 * unavailable: dropping it would hide a pin the corpus already carries, and
 * selecting it would render `icme-unresolved`.
 */
export function tokenRoleOptions(
  palette: Palette,
  currentPin = "",
  vocabularyRoles: readonly string[] = [],
): TokenRoleOption[] {
  const declared = new Set(vocabularyRoles);
  const computed: TokenRoleOption = {
    role: "",
    label: COMPUTED_ROLE_LABEL,
    color: null,
    available: true,
    declared: false,
  };
  const available = Object.keys(palette)
    .filter((role) => role !== "" && typeof palette[role] === "string")
    .sort();
  const unavailable = new Set<string>();
  for (const role of vocabularyRoles) {
    if (role !== "" && typeof palette[role] !== "string") unavailable.add(role);
  }
  if (currentPin !== "" && typeof palette[currentPin] !== "string") unavailable.add(currentPin);

  const availableOptions: TokenRoleOption[] = available.map((role) => ({
    role,
    label: `${role} (${palette[role]})`,
    color: palette[role] ?? null,
    available: true,
    declared: declared.has(role),
  }));
  const unavailableOptions: TokenRoleOption[] = [...unavailable].sort().map((role) => ({
    role,
    label: `${role} - not in skin palette${declared.has(role) ? " (declared)" : ""}`,
    color: null,
    available: false,
    declared: declared.has(role),
  }));
  return [computed, ...availableOptions, ...unavailableOptions];
}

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
