// Canonical tokenized art for the workbench groups (schema_major 2 grammar).
//
// The art is the corpus contract, not invented for the tool: level families
// draw ALL strips and dim them from the outside in (volume/network/signal);
// toggles stay shape-distinct (slash, X); muted/not-connected is the X. That
// is today's live art (REQ-149 design §2), fixture-pinned.
//
// Art is data: one template string per (state, style), tokens `{{COLOR_*}}`
// (palette roles) and `{{OPACITY_*}}` (numerics 0..1). The tool files art, it
// never draws for you.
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
 * Placeholder roles carried by the canonical art.
 *
 * Variant-level pins (the corpus `color_mappings`) override these; an empty
 * pin means the computed surface ink wins (`COLOR_FOREGROUND`).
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

function speakerPath(): string {
  return '<path d="M3 9h4l5-4.5v15L7 15H3z" fill="{{COLOR_FOREGROUND}}"/>';
}

function slash(sw: number): string {
  return (
    `<line x1="4" y1="21" x2="20" y2="3" stroke="{{COLOR_FOREGROUND}}" ` +
    `stroke-width="${sw}" stroke-linecap="round"/>`
  );
}

function volArc(sw: number, r: number, index: number, cap: string): string {
  return (
    `<g opacity="{{OPACITY_ARC_${index}}}">` +
    `<path d="M13.5 ${12 - r} a ${r} ${r} 0 0 1 0 ${2 * r}" ` +
    `stroke="{{COLOR_FOREGROUND}}" stroke-width="${sw}" fill="none" stroke-linecap="${cap}"/></g>`
  );
}

/** Volume: ONE canonical strips template; the state dims the outer arcs. */
export function volumeTemplate(sw: number, cap: string): string {
  return svgWrap(speakerPath() + volArc(sw, 2.5, 1, cap) + volArc(sw, 5.5, 2, cap) + volArc(sw, 8.5, 3, cap));
}

export function muteTemplate(): string {
  return svgWrap(
    speakerPath() +
      '<line x1="5" y1="20" x2="19" y2="4" stroke="{{COLOR_FOREGROUND}}" stroke-width="2.1" stroke-linecap="round"/>' +
      '<line x1="5" y1="4" x2="19" y2="20" stroke="{{COLOR_FOREGROUND}}" stroke-width="2.1" stroke-linecap="round"/>',
  );
}

export function runeTemplate(off: boolean): string {
  return svgWrap(
    '<path d="M7 6.5 17 16.5 12 21V3l5 4.5L7 17.5" fill="none" stroke="{{COLOR_FOREGROUND}}" ' +
      'stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>' +
      (off ? slash(2.1) : ""),
  );
}

export function badgeTemplate(off: boolean): string {
  return svgWrap(
    '<circle cx="12" cy="12" r="10.5" fill="{{COLOR_BADGE_BG}}"/>' +
      '<path d="M8.5 8.5 15.5 15.5 12 19V5l3.5 3.5L8.5 15.5" fill="none" stroke="{{COLOR_ON_BADGE}}" ' +
      'stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      (off
        ? '<line x1="6" y1="19" x2="18" y2="5" stroke="{{COLOR_ON_BADGE}}" stroke-width="1.6" stroke-linecap="round"/>'
        : ""),
  );
}

function wifiArc(sw: number, r: number, index: number, cap: string): string {
  return (
    `<g opacity="{{OPACITY_ARC_${index}}}">` +
    `<path d="M${12 - r * 0.55} ${18.5 - r} a ${r} ${r} 0 0 1 ${2 * r * 0.55} 0" ` +
    `stroke="{{COLOR_FOREGROUND}}" stroke-width="${sw}" fill="none" stroke-linecap="${cap}"/></g>`
  );
}

/** Network: dot + 3 arcs always present; the level dims from the outside in. */
export function networkTemplate(sw: number, cap: string): string {
  return svgWrap(
    '<circle cx="12" cy="18.5" r="1.7" fill="{{COLOR_FOREGROUND}}"/>' +
      wifiArc(sw, 3, 1, cap) +
      wifiArc(sw, 6, 2, cap) +
      wifiArc(sw, 9, 3, cap),
  );
}

export function networkOffTemplate(): string {
  return svgWrap(
    '<circle cx="12" cy="18.5" r="1.7" fill="{{COLOR_FOREGROUND}}"/>' +
      '<line x1="5" y1="20" x2="19" y2="4" stroke="{{COLOR_FOREGROUND}}" stroke-width="2.1" stroke-linecap="round"/>' +
      '<line x1="5" y1="4" x2="19" y2="20" stroke="{{COLOR_FOREGROUND}}" stroke-width="2.1" stroke-linecap="round"/>',
  );
}

export function microphoneTemplate(off: boolean): string {
  return svgWrap(
    '<rect x="9" y="3" width="6" height="11" rx="3" fill="{{COLOR_FOREGROUND}}"/>' +
      '<path d="M6 11.5a6 6 0 0 0 12 0" stroke="{{COLOR_FOREGROUND}}" stroke-width="2" fill="none" stroke-linecap="round"/>' +
      '<line x1="12" y1="17.5" x2="12" y2="21" stroke="{{COLOR_FOREGROUND}}" stroke-width="2" stroke-linecap="round"/>' +
      (off ? slash(2) : ""),
  );
}

export function batteryTemplate(level: number): string {
  return svgWrap(
    '<rect x="3" y="7" width="16" height="10" rx="2" fill="none" stroke="{{COLOR_FOREGROUND}}" stroke-width="2"/>' +
      '<rect x="20.5" y="10" width="2.6" height="4" rx="1" fill="{{COLOR_FOREGROUND}}"/>' +
      `<rect x="5" y="9" width="${(12.4 * level).toFixed(2)}" height="6" rx="1" fill="{{COLOR_FOREGROUND}}"/>`,
  );
}

export function powerTemplate(withBackground: boolean): string {
  const ink = withBackground ? "{{COLOR_ON_BADGE}}" : "{{COLOR_FOREGROUND}}";
  return svgWrap(
    (withBackground ? '<circle cx="12" cy="12" r="10.5" fill="{{COLOR_BADGE_BG}}"/>' : "") +
      `<path d="M12 2.5v8" stroke="${ink}" stroke-width="2.4" stroke-linecap="round"/>` +
      `<path d="M6.6 6.1a8 8 0 1 0 10.8 0" stroke="${ink}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`,
  );
}

/** A style whose art for this state is not loaded yet (honest, dashed). */
export function emptyTemplate(): string {
  return svgWrap(
    '<rect x="4" y="4" width="16" height="16" rx="3" fill="none" ' +
      'stroke="{{COLOR_FOREGROUND}}" stroke-width="1.5" stroke-dasharray="4 3"/>',
  );
}

export interface StyleArt {
  sw: number;
  cap: string;
}

/** One group: art axes + the fixed state->variant resolution table. */
export interface GroupDef {
  group: string;
  surface: Surface;
  serves: ReadonlyArray<Surface>;
  styles: string[];
  /** A group that draws different art per surface (bluetooth: rune/badge). */
  surfaceStyle?: Record<string, string>;
  /** Fixed resolution data: state key -> the variant whose art it draws. */
  states: Record<string, string>;
  /** Variant params: the OPACITY_* values that make a level ladder. */
  params: Record<string, Record<string, string>>;
  styleArt: Record<string, StyleArt>;
  template(state: string, style: string): string;
  /** A staged new category has no corpus art yet. */
  shell?: boolean;
}

export const GROUPS: Record<string, GroupDef> = {
  volume: {
    group: "volume",
    surface: "wallpaper",
    serves: ["wallpaper", "dark-glass"],
    styles: ["default"],
    styleArt: { default: { sw: 2, cap: "round" } },
    states: {
      "volume-muted": "muted",
      "volume-low": "low",
      "volume-medium": "medium",
      "volume-max": "max",
    },
    params: {
      low: { OPACITY_ARC_1: "1", OPACITY_ARC_2: "0.5", OPACITY_ARC_3: "0.5" },
      medium: { OPACITY_ARC_1: "1", OPACITY_ARC_2: "1", OPACITY_ARC_3: "0.5" },
      max: { OPACITY_ARC_1: "1", OPACITY_ARC_2: "1", OPACITY_ARC_3: "1" },
    },
    template(state, style) {
      const art = this.styleArt[style] ?? this.styleArt.default;
      return state === "muted" ? muteTemplate() : volumeTemplate(art.sw, art.cap);
    },
  },
  network: {
    group: "network",
    surface: "wallpaper",
    serves: ["wallpaper", "dark-glass"],
    styles: ["default", "bold", "rounded"],
    styleArt: {
      default: { sw: 2, cap: "round" },
      bold: { sw: 3.4, cap: "round" },
      rounded: { sw: 2.4, cap: "round" },
    },
    states: {
      "wifi-full": "full",
      "wifi-high": "high",
      "wifi-medium": "medium",
      "wifi-low": "low",
      "wifi-not-connected": "not-connected",
    },
    params: {
      full: { OPACITY_ARC_1: "1", OPACITY_ARC_2: "1", OPACITY_ARC_3: "1" },
      high: { OPACITY_ARC_1: "1", OPACITY_ARC_2: "1", OPACITY_ARC_3: "0.5" },
      medium: { OPACITY_ARC_1: "1", OPACITY_ARC_2: "0.5", OPACITY_ARC_3: "0.5" },
      low: { OPACITY_ARC_1: "0.5", OPACITY_ARC_2: "0.5", OPACITY_ARC_3: "0.5" },
    },
    template(state, style) {
      const art = this.styleArt[style] ?? this.styleArt.default;
      return state === "not-connected" ? networkOffTemplate() : networkTemplate(art.sw, art.cap);
    },
  },
  bluetooth: {
    group: "bluetooth",
    surface: "wallpaper",
    serves: ["wallpaper", "dark-glass"],
    styles: ["rune", "badge"],
    surfaceStyle: { wallpaper: "rune", "dark-glass": "badge" },
    states: { "bluetooth-on": "on", "bluetooth-off": "off" },
    params: {},
    styleArt: { rune: { sw: 2, cap: "round" }, badge: { sw: 2, cap: "round" } },
    template(state, style) {
      return style === "badge" ? badgeTemplate(state === "off") : runeTemplate(state === "off");
    },
  },
  microphone: {
    group: "microphone",
    surface: "wallpaper",
    serves: ["wallpaper", "dark-glass"],
    styles: ["default"],
    styleArt: { default: { sw: 2, cap: "round" } },
    states: { "microphone-mic-on": "on", "microphone-mic-off": "off" },
    params: {},
    template(state) {
      return microphoneTemplate(state === "off");
    },
  },
  battery: {
    group: "battery",
    surface: "wallpaper",
    serves: ["wallpaper", "dark-glass"],
    styles: ["default"],
    styleArt: { default: { sw: 2, cap: "round" } },
    states: {
      "discharging-87": "87",
      "discharging-50": "50",
      "discharging-25": "25",
      "discharging-100": "100",
    },
    params: {},
    template(state) {
      return batteryTemplate((Number(state) || 0) / 100);
    },
  },
  "power-menu": {
    group: "power-menu",
    surface: "wallpaper",
    serves: ["wallpaper"],
    styles: ["default", "modern-gradient", "modern-with-background"],
    styleArt: {
      default: { sw: 2.4, cap: "round" },
      "modern-gradient": { sw: 2.4, cap: "round" },
      "modern-with-background": { sw: 2.4, cap: "round" },
    },
    states: { default: "default" },
    params: {},
    template(_state, style) {
      return powerTemplate(style === "modern-with-background");
    },
  },
};

/**
 * The corpus index the import flow searches first (reuse before introduce).
 * Names/descriptions only: a hit means "bind it in code", never "import it".
 */
export const CORPUS_INDEX: ReadonlyArray<{ group: string; description: string }> = [
  { group: "app-icons", description: "8 app glyphs" },
  { group: "battery", description: "levels + charging" },
  { group: "bluetooth", description: "on / off rune + badge" },
  { group: "brightness", description: "default" },
  { group: "btop", description: "btop" },
  { group: "capture-tool", description: "17 glyphs" },
  { group: "email-client", description: "email-client" },
  { group: "media-controls", description: "shuffle / repeat" },
  { group: "media-transport", description: "play / pause / next" },
  { group: "microphone", description: "mic on / off" },
  { group: "network", description: "wifi outside-in dimming ladder + ethernet, 3 styles" },
  { group: "power-menu", description: "default / modern" },
  { group: "power-mode", description: "powersave / balanced / performance" },
  { group: "settings", description: "default" },
  { group: "settings-panel", description: "21 panel glyphs + signal ladders" },
  { group: "thunderbird", description: "thunderbird" },
  { group: "tray", description: "tidal" },
  { group: "ui", description: "search / text / image / link / code" },
  { group: "volume", description: "muted X + same-strip dimming ladder" },
  { group: "wallpaper-progress", description: "picture / check" },
  { group: "wallpaper-selector", description: "wallpaper-selector" },
  { group: "wlogout", description: "hibernate - shutdown" },
];
