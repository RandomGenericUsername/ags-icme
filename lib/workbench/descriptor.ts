// The bar-layout descriptor bridge (REQ-014, extended by REQ-015).
//
// `ags-bar` cannot be imported (no app depends on another app), so it emits its
// REAL layout as data to `$XDG_STATE_HOME/ags/bar-layout.json`. This module is
// the workbench side of that seam:
//
//   emitted JSON (version 1, bar[] + panel.rows[] + panels[] + state)
//     -> a platform `DesktopBarDescriptor` (sections, legacy panel, inventory)
//     -> `renderDesktopBar` + `renderDesktopPanels` (platform kit; inert)
//     -> `DesktopNodeView` (the one GTK host adapter).
//
// The bar's artifact is FLAT (`bar[]` in render order); the platform descriptor
// is sectioned. The section is structural, so the adapter derives it from the
// node kind exactly as the bar's table places it: workspaces in `start`, clock
// in `center`, every icon-level widget in `end`. Order inside a section is the
// emitted order, never a second table.
//
// REQ-015: the artifact also carries the full panel inventory (`panels`, the
// platform's `DesktopPanelDefinition[]`) and the declarative `state` snapshot.
// The inventory is passed through unchanged: the kit renders it, the workbench
// never re-declares a panel. The legacy `panel` (v1's "open now connectivity
// panel") stays for a descriptor without an inventory; when the inventory is
// present its rows take the bar's own `connectivity-*` ids so the merged
// descriptor stays id-unique.
//
// The one thing the emitted artifact cannot carry is the bar control id that a
// panel trigger names. `bar[]` entries identify a row by its stable descriptor
// `slot` (`bar-network`), while `panels[].trigger.nodeId` names the layout-table
// id (`network`). `BAR_TRIGGER_SLOT_ALIASES` is that seam, copied from the
// ags-bar v0.6.43 `BAR_LAYOUT_TABLE` and pinned by the panel fixture. An
// unresolved trigger is REPORTED, never guessed.
//
// What the emitted artifact does NOT carry is stated instead of invented:
//   - workspaces count/active: the bar emits an inert marker only. The mirror
//     uses the workbench's scene default (4 workspaces, the first active).
//   - clock date: the bar emits only the time text, so the date label stays
//     empty instead of showing a fabricated date.
//   - media/tray/recording chrome: the shared kit has no component for these
//     bar-owned widgets, so they are reported as `unsupported` (never silently
//     dropped and never re-implemented here).
//
// Pure: no gi://*, no ags/* imports, so plain node runs it.

import {
  DESKTOP_DESCRIPTOR_SCHEMA_VERSION,
  desktopMetrics,
  validateDesktopDescriptor,
  type DesktopBarDescriptor,
  type DesktopBarItem,
  type DesktopBarSections,
  type DesktopMetrics,
  type DesktopPanelControl,
  type DesktopPanelDefinition,
  type DesktopPanelElement,
  type DesktopPanelRow,
  type DesktopPanelSection,
  type DesktopState,
} from "ags-platform/kit/desktop/descriptor";
import type { DesktopNode, DesktopValue } from "ags-platform/kit/desktop/views";
import { deriveSlots, type CallSite, type Slot, type Surface } from "./layout.ts";

/** The emitted artifact's schema version (ags-bar `DESCRIPTOR_VERSION`). */
export const BAR_LAYOUT_VERSION = 1 as const;

/** The panel-opener node kind: it toggles the panel, it is not a slot click. */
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

/** One emitted settings-panel row (the real MainView order and groups). */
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
 * `ui/workbench/Canvas.ts`, never guessed.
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

/**
 * The workbench's scene default for the workspaces indicator. The emitted
 * artifact names the widget but not its live count; this is the mirror's own
 * scene value, pinned so the fixture can state it.
 */
export const WORKBENCH_WORKSPACES = { count: 4, active: 1 } as const;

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

/** The section the bar's table places a node in (structural, not a second list). */
export function sectionForKind(kind: EmittedBarEntry["kind"]): keyof DesktopBarSections {
  if (kind === "workspaces") return "start";
  if (kind === "clock") return "center";
  return "end";
}

/**
 * Adapt the emitted artifact to the platform descriptor. The mapping is
 * one-to-one for every kit-renderable node: ids are the emitted `slot` (or
 * `workspaces`/`clock`) unless a panel trigger names that bar control, in
 * which case the id is the trigger's node id (the bar's layout-table id). The
 * panel inventory and state are passed through untouched.
 */
export function desktopFromBarLayout(emitted: BarLayoutDescriptor): {
  descriptor: DesktopBarDescriptor;
  unsupported: string[];
} {
  const start: DesktopBarItem[] = [];
  const center: DesktopBarItem[] = [];
  const end: DesktopBarItem[] = [];
  const sectionsByKind = { start, center, end };
  const unsupported: string[] = [];
  const triggerBySlot = triggerNodeBySlot(emitted);

  for (const entry of emitted.bar) {
    if (entry.kind === "media" || entry.kind === "tray" || entry.kind === "recording") {
      unsupported.push(entry.slot);
      continue;
    }
    const nodeId = "slot" in entry ? triggerBySlot.get(entry.slot) : undefined;
    const item = desktopBarItem(entry, nodeId);
    if (item === null) {
      unsupported.push(entry.kind);
      continue;
    }
    sectionsByKind[sectionForKind(entry.kind)].push(item);
  }

  const sections: DesktopBarSections = { start, center, end };
  const hasInventory = panelInventory(emitted).length > 0;
  const rows: DesktopPanelRow[] = emitted.panel.rows.map((row) => ({
    kind: "row",
    id: legacyPanelRowId(row.slot, hasInventory),
    group: row.group,
    surface: row.surface,
    stateKey: row.stateKey,
    iconSize: row.iconSize,
    title: row.label,
    subtitle: row.sub === "" ? undefined : row.sub,
    chevron: true,
  }));

  const descriptor: DesktopBarDescriptor = {
    schemaVersion: DESKTOP_DESCRIPTOR_SCHEMA_VERSION,
    sections,
    panel: {
      id: emitted.panel.id,
      rows,
    },
    ...(hasInventory ? { panels: emitted.panels } : {}),
    ...(emitted.state === undefined ? {} : { state: emitted.state }),
  };

  return { descriptor, unsupported };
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
 * so the rendered bar node carries the id the panel's trigger names.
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
 * address-bearing node: bar slots, legacy panel rows, panel-inventory slots,
 * and the panel opener (it paints like a slot but its click opens its panel).
 * Workspaces/clock have no icon address and are not slots.
 *
 * `marker` is the rendered kit node id the GTK side attaches the controller to;
 * `id` stays the engine identity (the emitted slot / panel element id).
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
      marker: id,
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
 * Every icon slot a panel inventory declares, in the renderer's order: the
 * header glyph, its trailing controls, then each section's elements depth-first
 * and the pinned footer. `marker` is the kit node id that paints the slot (the
 * element root, except the header glyph which is the header's image node).
 */
export function panelSlotSites(
  panels: readonly DesktopPanelDefinition[],
): CallSite[] {
  const sites: CallSite[] = [];
  for (const panel of panels) {
    if (panel.header?.slot !== undefined) {
      sites.push({
        id: `${panel.id}:header`,
        marker: `${panel.id}:header:icon`,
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


/** The descriptor's slots, with their true chrome sizes. */
export function slotsFromBarLayout(emitted: BarLayoutDescriptor): Slot[] {
  return deriveSlots(callSitesFromBarLayout(emitted));
}

/** The node kind by id, for the canvas to wire the panel opener (not a slot click). */
export function nodeKinds(emitted: BarLayoutDescriptor): Map<string, string> {
  const kinds = new Map<string, string>();
  for (const entry of emitted.bar) {
    if (entry.kind === "workspaces" || entry.kind === "clock") {
      kinds.set(entry.kind, entry.kind);
      continue;
    }
    if (entry.kind === "media" || entry.kind === "tray" || entry.kind === "recording") continue;
    kinds.set(entry.slot, entry.kind);
  }
  for (const row of emitted.panel.rows) kinds.set(row.slot, row.kind);
  return kinds;
}

/**
 * Re-render at a zoom scale: the shared components read their size from the
 * descriptor/metrics, so scaling the metrics and every per-item icon size is
 * the kit-pure way to render 1:1 / 2x without a second widget path.
 */
export function scaleDesktopDescriptor(
  descriptor: DesktopBarDescriptor,
  scale: number,
): DesktopBarDescriptor {
  if (!(scale > 0) || scale === 1) return descriptor;
  const metrics = desktopMetrics(descriptor);
  const scaled = Object.fromEntries(
    Object.entries(metrics).map(([key, value]) => [key, Math.max(1, Math.round(value * scale))]),
  ) as unknown as DesktopMetrics;
  const scaleItem = <T extends DesktopBarItem | DesktopPanelRow>(item: T): T => {
    if (!("iconSize" in item) || typeof item.iconSize !== "number") return item;
    return { ...item, iconSize: Math.max(1, Math.round(item.iconSize * scale)) } as unknown as T;
  };
  const scaleElement = (element: DesktopPanelElement): DesktopPanelElement => {
    const sized =
      "iconSize" in element && typeof element.iconSize === "number"
        ? { ...element, iconSize: Math.max(1, Math.round(element.iconSize * scale)) }
        : element;
    if (sized.kind === "disclosure") {
      return { ...sized, elements: sized.elements.map(scaleElement) };
    }
    return sized;
  };
  const scaleControl = (control: DesktopPanelControl): DesktopPanelControl =>
    "iconSize" in control && typeof control.iconSize === "number"
      ? { ...control, iconSize: Math.max(1, Math.round(control.iconSize * scale)) }
      : control;
  const scaleSection = (section: DesktopPanelSection): DesktopPanelSection => ({
    ...section,
    elements: section.elements.map(scaleElement),
  });
  const scalePanel = (panel: DesktopPanelDefinition): DesktopPanelDefinition => ({
    ...panel,
    ...(panel.width === undefined ? {} : { width: Math.max(1, Math.round(panel.width * scale)) }),
    ...(panel.header === undefined
      ? {}
      : {
          header: {
            ...panel.header,
            ...(panel.header.control === undefined ? {} : { control: scaleControl(panel.header.control) }),
            ...(panel.header.controls === undefined
              ? {}
              : { controls: panel.header.controls.map(scaleControl) }),
          },
        }),
    sections: panel.sections.map(scaleSection),
    ...(panel.footer === undefined ? {} : { footer: panel.footer.map(scaleElement) }),
  });
  return {
    ...descriptor,
    metrics: scaled,
    sections: {
      start: descriptor.sections.start.map(scaleItem),
      center: descriptor.sections.center.map(scaleItem),
      end: descriptor.sections.end.map(scaleItem),
    },
    panel: {
      ...descriptor.panel,
      rows: descriptor.panel.rows.map((row) => scaleItem(row)),
    },
    ...(descriptor.panels === undefined ? {} : { panels: descriptor.panels.map(scalePanel) }),
  };
}

function desktopBarItem(entry: EmittedBarEntry, nodeId?: string): DesktopBarItem | null {
  const id = nodeId ?? ("slot" in entry ? entry.slot : entry.kind);
  switch (entry.kind) {
    case "workspaces":
      return {
        kind: "workspaces",
        id: "workspaces",
        count: WORKBENCH_WORKSPACES.count,
        active: WORKBENCH_WORKSPACES.active,
      };
    case "clock":
      // The emitted text is HH:MM; the date is not in the artifact.
      return { kind: "clock", id: "clock", date: "", time: entry.text };
    case "icon":
      return {
        kind: "icon",
        id,
        group: entry.group,
        surface: entry.surface,
        stateKey: entry.stateKey,
        iconSize: entry.iconSize,
      };
    case "audio":
      // The real bar audio is the icon-only indicator (`showSlider` unset):
      // the kit renders the same IconSlot the bar does. The artifact carries no
      // level/mute, so no slider value is invented.
      return {
        kind: "audio",
        id,
        group: entry.group,
        surface: entry.surface,
        stateKey: entry.stateKey,
        value: 0,
        muted: false,
      };
    case "panel-opener":
      return {
        kind: PANEL_OPENER_KIND,
        id,
        group: entry.group,
        surface: entry.surface,
        stateKey: entry.stateKey,
      };
    default:
      return null;
  }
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

/** Validate the adapted descriptor too; a mismatch is a bug, not a fallback. */
export function assertDesktopDescriptor(descriptor: DesktopBarDescriptor): DesktopBarDescriptor {
  const issues = validateDesktopDescriptor(descriptor);
  if (issues.length > 0) {
    throw new Error(`adapted desktop descriptor is invalid: ${issues.join("; ")}`);
  }
  return descriptor;
}

/** The CSS-class prefix a marked kit node carries: `wb-node-<nodeId>`. */
export const NODE_MARKER_PREFIX = "wb-node-";

/** The marker token for a node id (the canvas looks this class up on GTK). */
export function nodeMarker(nodeId: string): string {
  return `${NODE_MARKER_PREFIX}${nodeId}`;
}

function withMarker(
  value: DesktopValue<string> | undefined,
  nodeId: string | undefined,
): DesktopValue<string> | undefined {
  if (nodeId === undefined) return value;
  const marker = nodeMarker(nodeId);
  if (value === undefined) return marker;
  if (typeof value === "function") {
    return () => `${value() ?? ""} ${marker}`.trim();
  }
  return `${value} ${marker}`.trim();
}

/**
 * Append a stable `wb-node-<id>` class to every kit node that has a `nodeId`.
 * The host renderer ignores `nodeId`; this pure transform is how the GTK side
 * finds a node's widget without guessing the container child order, so the
 * slot controller is attached by ID (never by widget position). The class is
 * an inert marker: no rule styles it.
 */
export function markNodeIds(node: DesktopNode): DesktopNode {
  switch (node.kind) {
    case "centerbox":
      return {
        ...node,
        props: { ...node.props, class: withMarker(node.props.class, node.nodeId) },
        start: node.start.map(markNodeIds),
        center: node.center.map(markNodeIds),
        end: node.end.map(markNodeIds),
      };
    case "box":
      return {
        ...node,
        props: { ...node.props, class: withMarker(node.props.class, node.nodeId) },
        children: node.children.map(markNodeIds),
      };
    case "button":
      return {
        ...node,
        props: { ...node.props, class: withMarker(node.props.class, node.nodeId) },
        children: node.children.map(markNodeIds),
      };
    case "label":
      return { ...node, props: { ...node.props, class: withMarker(node.props.class, node.nodeId) } };
    case "image":
      return { ...node, props: { ...node.props, class: withMarker(node.props.class, node.nodeId) } };
    case "slider":
      return { ...node, props: { ...node.props, class: withMarker(node.props.class, node.nodeId) } };
    case "switch":
      return { ...node, props: { ...node.props, class: withMarker(node.props.class, node.nodeId) } };
    case "scroll":
      return {
        ...node,
        props: { ...node.props, class: withMarker(node.props.class, node.nodeId) },
        child: markNodeIds(node.child),
      };
  }
}
