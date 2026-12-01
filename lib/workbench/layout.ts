// The workbench's slot addresses and icon sizes.
//
// Since REQ-016 there is no desktop mirror, so the scene/zoom geometry is gone.
// What remains is the one slot address: every icon call site is
// `(group, surface, state-key)` derived from the bar's emitted descriptor. There
// is no per-slot registry and no per-slot workbench code (REQ-014).
//
// Pure: no gi://*, no ags/* imports, so plain node runs it.

export type Surface = "wallpaper" | "dark-glass" | "solid";

/** The two true icon sizes the inventory previews and the manager share. */
export const CHROME = {
  /** A bar icon's true size (the inventory previews it at a smaller row size). */
  barIcon: 28,
  /** A panel icon's true size. */
  panelIcon: 20,
  /** The manager pane's content width. */
  popoverWidth: 300,
} as const;

export type SlotWhere = "bar slot" | "panel row";

/** One icon call site in the real bar/panel. */
export interface CallSite {
  /** Stable layout id (the emitted slot / panel element id). */
  id: string;
  /** The rendered/address marker; kept equal to `id` for emitted panel sites. */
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

/** Derive every slot from the descriptor-derived call sites, with its true size. */
export function deriveSlots(layout: ReadonlyArray<CallSite>): Slot[] {
  return layout.map((site) => ({
    ...site,
    size: site.where === "bar slot" ? CHROME.barIcon : CHROME.panelIcon,
  }));
}
