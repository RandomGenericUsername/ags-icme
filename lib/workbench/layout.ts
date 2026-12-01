// The workbench's geometry and the declared app layout.
//
// The canvas is a mirror of the real desktop at TRUE sizes (design §4, canvas
// spec "the canvas is the desktop"): scene 1920x1080, a 48px transparent bar
// with 28px icons, a 340px panel with 44px rows and 20px icons, a 300px slot
// popover. Every number here is a contract the paint fixture pins.
//
// A slot is one icon call site in the bar or in an open panel. Slots are
// DERIVED from the bar's emitted layout descriptor (`descriptor.ts`) and are
// identified by `(group, surface, state-key)`. There is no per-slot registry
// and no per-slot workbench code: the bar's descriptor is the one call-site
// list (REQ-014).
//
// Pure: no gi://*, no ags/* imports, so plain node runs it.

export type Surface = "wallpaper" | "dark-glass" | "solid";

/** The scene, in desktop pixels. */
export const SCENE = { width: 1920, height: 1080 } as const;

/** Chrome metrics, in desktop pixels (canvas spec, DESIGN §1). */
export const CHROME = {
  barHeight: 48,
  barIcon: 28,
  panelWidth: 340,
  rowHeight: 44,
  panelIcon: 20,
  /** One chevron glyph size for every panel row (never row-dependent). */
  rowChevron: 10,
  popoverWidth: 300,
  footerHeight: 44,
  panelTop: 62,
  panelRight: 14,
} as const;

/** Labeled zoom modes: one context view plus one inspection mode. */
export type ZoomMode = "fit" | "1" | "2";

export const ZOOM_MODES: ReadonlyArray<{ mode: ZoomMode; label: string }> = [
  { mode: "fit", label: "fit" },
  { mode: "1", label: "1:1" },
  { mode: "2", label: "2x inspection" },
];

/** Scale for a labeled zoom mode inside a viewport (fit is computed, 1/2 fixed). */
export function zoomScale(mode: ZoomMode, viewportWidth: number, viewportHeight: number): number {
  if (mode === "1") return 1;
  if (mode === "2") return 2;
  const byWidth = viewportWidth / SCENE.width;
  const byHeight = viewportHeight / SCENE.height;
  const fit = Math.min(byWidth, byHeight);
  return fit > 0 ? fit : 1;
}

export type SlotWhere = "bar slot" | "panel row";

/** One icon call site in the real bar/panel. */
export interface CallSite {
  /** Stable layout id (a DOM/data id in the mirror, never a registry key). */
  id: string;
  /**
   * The rendered kit node id the GTK controller attaches to. Defaults to `id`;
   * a bar control a panel trigger names carries the trigger's id (REQ-015)
   * while its engine identity stays the emitted slot.
   */
  marker?: string;
  group: string;
  surface: Surface;
  /** The app's state key at this call site (`iconByStateKey`'s first argument). */
  stateKey: string;
  where: SlotWhere;
}

/** A derived slot: the call site plus the true icon size for its chrome. */
export interface Slot extends CallSite {
  size: number;
}

/** Derive every slot from the descriptor-derived call sites, with its true chrome size. */
export function deriveSlots(layout: ReadonlyArray<CallSite>): Slot[] {
  return layout.map((site) => ({
    ...site,
    size: site.where === "bar slot" ? CHROME.barIcon : CHROME.panelIcon,
  }));
}
