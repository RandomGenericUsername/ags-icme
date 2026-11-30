// The workbench's geometry and the declared app layout.
//
// The canvas is a mirror of the real desktop at TRUE sizes (design §4, canvas
// spec "the canvas is the desktop"): scene 1920x1080, a 48px transparent bar
// with 28px icons, a 340px panel with 44px rows and 20px icons, a 300px slot
// popover. Every number here is a contract the paint fixture pins.
//
// A slot is one icon call site in the bar or in an open panel. Slots are
// DERIVED from `APP_LAYOUT` - the declarative table of call sites - and are
// identified by `(group, surface, state-key)`. There is no per-slot registry
// and no per-slot workbench code: a new binding is one layout row.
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

/**
 * The declared layout of the live bar + connectivity panel.
 *
 * This table is the app layout, not a workbench registry: it lists the same
 * call sites the bar and panel bind, in render order. Adding a widget means
 * adding its row here (and one `iconByStateKey` line in the consumer).
 */
export const APP_LAYOUT: ReadonlyArray<CallSite> = [
  { id: "bar-battery", group: "battery", surface: "wallpaper", stateKey: "discharging-75", where: "bar slot" },
  { id: "bar-network", group: "network", surface: "wallpaper", stateKey: "wifi-full", where: "bar slot" },
  { id: "bar-volume", group: "volume", surface: "wallpaper", stateKey: "volume-medium", where: "bar slot" },
  { id: "bar-bluetooth", group: "bluetooth", surface: "wallpaper", stateKey: "bluetooth-on", where: "bar slot" },
  { id: "bar-microphone", group: "microphone", surface: "wallpaper", stateKey: "microphone-mic-on", where: "bar slot" },
  { id: "bar-power-menu", group: "power-menu", surface: "wallpaper", stateKey: "default", where: "bar slot" },
  { id: "panel-bluetooth", group: "bluetooth", surface: "dark-glass", stateKey: "bluetooth-on", where: "panel row" },
  { id: "panel-network", group: "network", surface: "dark-glass", stateKey: "wifi-full", where: "panel row" },
  { id: "panel-battery", group: "battery", surface: "dark-glass", stateKey: "discharging-75", where: "panel row" },
];

/** Derive every slot from the declared layout, with its true chrome size. */
export function deriveSlots(layout: ReadonlyArray<CallSite> = APP_LAYOUT): Slot[] {
  return layout.map((site) => ({
    ...site,
    size: site.where === "bar slot" ? CHROME.barIcon : CHROME.panelIcon,
  }));
}

/** The four connectivity rows in the mirrored panel (labels are inert chrome). */
export interface PanelRow {
  slotId: string;
  title: string;
  sub: string;
}

/**
 * The bar's dedicated panel control (a gear), NOT a slot: it has no category
 * manager of its own. Every slot - `bar-network` included - opens its manager;
 * only this control toggles the connectivity panel. The panel starts closed
 * (owner: no panel until the control is clicked) and the nine-slot call-site
 * table above is unchanged.
 */
export const PANEL_CONTROL_ID = "bar-panel-control";

export const PANEL_ROWS: ReadonlyArray<PanelRow> = [
  { slotId: "panel-bluetooth", title: "Bluetooth", sub: "Garuda Buds - connected" },
  { slotId: "panel-network", title: "Wi-Fi", sub: "garuda-5G - strong" },
  { slotId: "panel-battery", title: "Battery", sub: "75% - 3 h 10 m left" },
];
