// The bar-layout descriptor bridge (REQ-014, inventory-only since REQ-016).
//
// `ags-bar` cannot be imported (no app depends on another app), so it emits its
// REAL layout as data to `$XDG_STATE_HOME/ags/bar-layout.json`. The workbench
// reads that artifact and derives:
//
//   emitted JSON (version 1, bar[] + panel.rows[] + panels[] + state)
//     -> the engine's icon call sites (`slotsFromBarLayout`)
//     -> the inventory hierarchy (`inventory.ts`)
//
// There is no platform-kit render path any more: the desktop mirror was
// replaced by the inventory (REQ-016). This file is the artifact reader and the
// one slot-address derivation; it never declares a second bar/panel table.
//
// The bar's artifact is FLAT (`bar[]` in render order). An icon row identifies
// itself by its stable descriptor `slot`; a panel trigger names the bar's
// layout-table id. `BAR_TRIGGER_SLOT_ALIASES` is that seam, copied from the
// ags-bar v0.6.43 `BAR_LAYOUT_TABLE` and pinned by the panel fixture. An
// unresolved trigger is REPORTED by the inventory, never guessed.
//
// Pure: no gi://*, no ags/* imports, so plain node runs it.

import type {
  DesktopPanelControl,
  DesktopPanelDefinition,
  DesktopPanelElement,
  DesktopPanelRow,
  DesktopState,
} from "ags-platform/kit/desktop/descriptor";
import { deriveSlots, type CallSite, type Slot, type Surface } from "./layout.ts";

/** The emitted artifact's schema version (ags-bar `DESCRIPTOR_VERSION`). */
export const BAR_LAYOUT_VERSION = 1 as const;

/** The panel-opener node kind: it opens a panel, it is not a plain slot click. */
export const PANEL_OPENER_KIND = "panel-opener";

/** The visible, honest notice when the bar has never written the artifact. */
export const MISSING_DESCRIPTOR_NOTICE =
  "bar layout descriptor not found - start the bar";

/**
 * The emitted bar entry kinds. The icon-level kinds carry the slot address the
 * workbench maps to `engine.slotBytes`.
 */
export type EmittedBarEntry =
  | { readonly kind: "workspaces"; readonly inert: true }
  | { readonly kind: "clock"; readonly text: string; readonly inert: true }
  | { readonly kind: "media"; readonly slot: string; readonly inert: true }
  | { readonly kind: "tray"; readonly slot: string; readonly inert: true }
  | { readonly kind: "recording"; readonly slot: string; readonly inert: true }
  | {
      readonly kind: "icon";
      readonly slot: string;
      readonly group: string;
      readonly surface: Surface;
      readonly stateKey: string;
      readonly iconSize: number;
    }
  | {
      readonly kind: "audio";
      readonly slot: string;
      readonly group: string;
      readonly surface: Surface;
      readonly stateKey: string;
    }
  | {
      readonly kind: "panel-opener";
      readonly slot: string;
      readonly target: string;
      readonly group: string;
      readonly surface: Surface;
      readonly stateKey: string;
    };

/** One emitted legacy settings-panel row (the real MainView order and groups). */
export interface EmittedPanelRow {
  readonly kind: "row";
  readonly slot: string;
  readonly group: string;
  readonly surface: Surface;
  readonly stateKey: string;
  readonly iconSize: number;
  readonly label: string;
  readonly sub: string;
}

/** The emitted artifact (`$XDG_STATE_HOME/ags/bar-layout.json`). */
export interface BarLayoutDescriptor {
  readonly version: typeof BAR_LAYOUT_VERSION;
  readonly bar: readonly EmittedBarEntry[];
  readonly panel: {
    readonly id: string;
    readonly title?: string;
    readonly rows: readonly EmittedPanelRow[];
  };
  /**
   * The full panel inventory (ags-bar v0.6.43 / ags-platform v1.6.0). Optional:
   * a v0.6.41/42 artifact carries only the legacy `panel`.
   */
  readonly panels?: readonly DesktopPanelDefinition[];
  /** The declarative snapshot the panels' conditions resolve against. */
  readonly state?: DesktopState;
}

/**
 * The emitted slot -> bar-control id bridge (REQ-015).
 *
 * `bar[]` identifies a row by its stable descriptor `slot`; a panel trigger
 * names the bar's layout-table id. This is the complete set of rows a panel in
 * `ags-bar` v0.6.43 triggers, copied from `BAR_LAYOUT_TABLE` (Evidence:
 * ../ags-bar/bar/layout-table.ts:236-392 and the `trigger.nodeId` values in
 * ../ags-bar/bar/layout-table.ts PANEL_TABLE). A trigger that is already a bar
 * slot id resolves without an entry; anything else unresolved is reported by
 * `lib/workbench/inventory.ts`, never guessed.
 */
export const BAR_TRIGGER_SLOT_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  settings: "bar-settings",
  network: "bar-network",
  bluetooth: "bar-bluetooth",
  battery: "bar-battery",
  "audio-output": "bar-audio",
  "media-strip": "bar-media",
});

/** The legacy (v1) panel row id when the inventory is present. */
export const LEGACY_PANEL_ROW_PREFIX = "connectivity-";

/** The bar's artifact path, from the runtime state home. */
export function barLayoutPath(stateHome: string): string {
  return `${stateHome.replace(/\/+$/, "")}/ags/bar-layout.json`;
}

const SURFACES: ReadonlySet<string> = new Set(["wallpaper", "dark-glass", "solid"]);
const BAR_KINDS: ReadonlySet<string> = new Set([
  "workspaces",
  "clock",
  "media",
  "tray",
  "recording",
  "icon",
  "audio",
  "panel-opener",
]);

/** Every validation issue in an unknown emitted artifact (never throws). */
export function validateBarLayout(value: unknown): string[] {
  const issues: string[] = [];
  if (!isRecord(value)) return ["artifact must be an object"];
  if (value.version !== BAR_LAYOUT_VERSION) {
    issues.push(`version must be ${BAR_LAYOUT_VERSION}, got ${String(value.version)}`);
  }
  if (!Array.isArray(value.bar)) {
    issues.push("bar must be an array");
  } else {
    value.bar.forEach((entry, index) => validateBarEntry(entry, `bar[${index}]`, issues));
  }
  if (!isRecord(value.panel)) {
    issues.push("panel must be an object");
  } else {
    requireString(value.panel.id, "panel.id", issues);
    if (!Array.isArray(value.panel.rows)) {
      issues.push("panel.rows must be an array");
    } else {
      value.panel.rows.forEach((row, index) => validatePanelRow(row, `panel.rows[${index}]`, issues));
    }
  }
  if (value.panels !== undefined && !Array.isArray(value.panels)) {
    issues.push("panels must be an array when present");
  }
  if (value.state !== undefined && !isRecord(value.state)) {
    issues.push("state must be an object when present");
  }
  return issues;
}

/** Parse the emitted artifact text; returns issues instead of throwing. */
export function parseBarLayout(text: string): { ok: true; value: BarLayoutDescriptor } | { ok: false; issues: string[] } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, issues: [`not JSON: ${error instanceof Error ? error.message : String(error)}`] };
  }
  const issues = validateBarLayout(value);
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: value as BarLayoutDescriptor };
}

/** The user-facing notice for a descriptor that is absent or unusable. */
export function descriptorNotice(reason: "missing" | "unreadable" | "invalid", detail?: string): string {
  if (reason === "missing") return MISSING_DESCRIPTOR_NOTICE;
  if (reason === "unreadable") return "bar layout descriptor unreadable - start the bar";
  return `bar layout descriptor invalid${detail ? ` (${detail})` : ""} - start the bar`;
}

/** The declared panel inventory (empty for a pre-v0.6.43 artifact). */
export function panelInventory(emitted: BarLayoutDescriptor): readonly DesktopPanelDefinition[] {
  return emitted.panels ?? [];
}

/** The legacy panel row id: `connectivity-<slot>` once the inventory owns ids. */
export function legacyPanelRowId(slot: string, hasInventory: boolean): string {
  return hasInventory ? `${LEGACY_PANEL_ROW_PREFIX}${slot}` : slot;
}

/**
 * The bar-control id each emitted slot answers to. A panel trigger names the
 * bar's layout-table id; the emitted artifact names the stable slot. Resolve a
 * trigger through the alias table (or directly when it already is a bar slot)
 * so the inventory nests panels under the icon the bar really opens.
 */
export function triggerNodeBySlot(emitted: BarLayoutDescriptor): Map<string, string> {
  const slots = new Set<string>();
  for (const entry of emitted.bar) {
    if (entry.kind === "workspaces" || entry.kind === "clock") continue;
    slots.add(entry.slot);
  }
  const bySlot = new Map<string, string>();
  for (const panel of panelInventory(emitted)) {
    const trigger = panel.trigger?.nodeId;
    if (trigger === undefined) continue;
    const slot = slots.has(trigger) ? trigger : BAR_TRIGGER_SLOT_ALIASES[trigger];
    if (slot === undefined || !slots.has(slot) || bySlot.has(slot)) continue;
    bySlot.set(slot, trigger);
  }
  return bySlot;
}

/**
 * The descriptor's icon call sites, as the engine's layout. One row per
 * address-bearing node: bar slots, legacy panel rows, and panel-inventory
 * slots. Workspaces/clock have no icon address and are not slots.
 *
 * `marker` is kept for address identity with the emitted panel element id;
 * the inventory uses `id` as the engine slot id and the manager address.
 */
export function callSitesFromBarLayout(emitted: BarLayoutDescriptor): CallSite[] {
  const sites: CallSite[] = [];
  const triggerBySlot = triggerNodeBySlot(emitted);
  for (const entry of emitted.bar) {
    if (entry.kind === "media" || entry.kind === "tray" || entry.kind === "recording") continue;
    if (entry.kind === "workspaces" || entry.kind === "clock") continue;
    sites.push({
      id: entry.slot,
      ...(triggerBySlot.has(entry.slot) ? { marker: triggerBySlot.get(entry.slot) } : {}),
      group: entry.group,
      surface: entry.surface,
      stateKey: entry.stateKey,
      where: "bar slot",
    });
  }
  const hasInventory = panelInventory(emitted).length > 0;
  for (const row of emitted.panel.rows) {
    const id = legacyPanelRowId(row.slot, hasInventory);
    sites.push({
      id,
      group: row.group,
      surface: row.surface,
      stateKey: row.stateKey,
      where: "panel row",
    });
  }
  sites.push(...panelSlotSites(panelInventory(emitted)));
  return sites;
}

/**
 * Every icon slot a panel inventory declares, in the panel's declared order:
 * the header glyph, its trailing controls, then each section's elements
 * depth-first and the pinned footer.
 */
export function panelSlotSites(
  panels: readonly DesktopPanelDefinition[],
): CallSite[] {
  const sites: CallSite[] = [];
  for (const panel of panels) {
    if (panel.header?.slot !== undefined) {
      sites.push({
        id: `${panel.id}:header`,
        marker: `${panel.id}:header`,
        group: panel.header.slot.group,
        surface: panel.header.slot.surface,
        stateKey: panel.header.slot.stateKey,
        where: "panel row",
      });
    }
    for (const control of headerControls(panel)) {
      sites.push(...controlSlotSites(panel.id, control));
    }
    for (const section of panel.sections) {
      for (const element of section.elements) {
        sites.push(...elementSlotSites(panel.id, element));
      }
    }
    for (const element of panel.footer ?? []) {
      sites.push(...elementSlotSites(panel.id, element));
    }
  }
  return sites;
}

function headerControls(panel: DesktopPanelDefinition): DesktopPanelControl[] {
  return [
    ...(panel.header?.control === undefined ? [] : [panel.header.control]),
    ...(panel.header?.controls ?? []),
  ];
}

function controlSlotSites(panelId: string, control: DesktopPanelControl): CallSite[] {
  switch (control.kind) {
    case "slider":
      return [panelSlotSite(control.id, control, panelId)];
    case "icon-toggle":
      return [panelSlotSite(control.id, control, panelId)];
    case "switch":
    case "button":
      return control.slot === undefined
        ? []
        : [
            {
              id: control.id,
              marker: control.id,
              group: control.slot.group,
              surface: control.slot.surface,
              stateKey: control.slot.stateKey,
              where: "panel row",
            },
          ];
    default:
      return [];
  }
}

function elementSlotSites(panelId: string, element: DesktopPanelElement): CallSite[] {
  switch (element.kind) {
    case "row":
    case "audio":
    case "footer-row":
    case "slider":
    case "icon-toggle":
      return [panelSlotSite(element.id, element, panelId)];
    case "switch":
    case "button":
    case "empty":
      return element.slot === undefined
        ? []
        : [
            {
              id: element.id,
              marker: element.id,
              group: element.slot.group,
              surface: element.slot.surface,
              stateKey: element.slot.stateKey,
              where: "panel row",
            },
          ];
    case "disclosure":
      return element.elements.flatMap((child) => elementSlotSites(panelId, child));
    default:
      return [];
  }
}

function panelSlotSite(
  id: string,
  slot: { readonly group: string; readonly surface: Surface; readonly stateKey: string },
  _panelId: string,
): CallSite {
  return {
    id,
    marker: id,
    group: slot.group,
    surface: slot.surface,
    stateKey: slot.stateKey,
    where: "panel row",
  };
}

/** The descriptor's slots, with their true icon sizes. */
export function slotsFromBarLayout(emitted: BarLayoutDescriptor): Slot[] {
  return deriveSlots(callSitesFromBarLayout(emitted));
}

function validateBarEntry(value: unknown, path: string, issues: string[]): void {
  if (!isRecord(value)) {
    issues.push(`${path} must be an object`);
    return;
  }
  if (typeof value.kind !== "string" || !BAR_KINDS.has(value.kind)) {
    issues.push(`${path}.kind is unknown: ${String(value.kind)}`);
    return;
  }
  switch (value.kind) {
    case "workspaces":
      return;
    case "clock":
      requireString(value.text, `${path}.text`, issues);
      return;
    case "media":
    case "tray":
    case "recording":
      requireString(value.slot, `${path}.slot`, issues);
      return;
    case "icon":
      requireString(value.slot, `${path}.slot`, issues);
      validateSlot(value, path, issues);
      if (typeof value.iconSize !== "number" || !Number.isFinite(value.iconSize) || value.iconSize <= 0) {
        issues.push(`${path}.iconSize must be a positive number`);
      }
      return;
    case "audio":
      requireString(value.slot, `${path}.slot`, issues);
      validateSlot(value, path, issues);
      return;
    case "panel-opener":
      requireString(value.slot, `${path}.slot`, issues);
      requireString(value.target, `${path}.target`, issues);
      validateSlot(value, path, issues);
      return;
  }
}

function validatePanelRow(value: unknown, path: string, issues: string[]): void {
  if (!isRecord(value)) {
    issues.push(`${path} must be an object`);
    return;
  }
  if (value.kind !== "row") {
    issues.push(`${path}.kind must be "row"`);
    return;
  }
  requireString(value.slot, `${path}.slot`, issues);
  validateSlot(value, path, issues);
  requireString(value.label, `${path}.label`, issues);
  requireString(value.sub, `${path}.sub`, issues);
  if (typeof value.iconSize !== "number" || !Number.isFinite(value.iconSize) || value.iconSize <= 0) {
    issues.push(`${path}.iconSize must be a positive number`);
  }
}

function validateSlot(value: Record<string, unknown>, path: string, issues: string[]): void {
  requireString(value.group, `${path}.group`, issues);
  if (typeof value.surface !== "string" || !SURFACES.has(value.surface)) {
    issues.push(`${path}.surface must be one of wallpaper, dark-glass, solid`);
  }
  requireString(value.stateKey, `${path}.stateKey`, issues);
}

function requireString(value: unknown, path: string, issues: string[]): void {
  if (typeof value !== "string") issues.push(`${path} must be a string`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
