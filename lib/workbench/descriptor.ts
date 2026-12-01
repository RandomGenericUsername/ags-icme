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
  DesktopPanelSection,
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

/**
 * A declared panel that the reader could not fully shape. It is kept in the
 * inventory (with its id) and rendered as an unsupported node instead of
 * taking the whole app down.
 */
export interface EmittedPanelDefinition extends DesktopPanelDefinition {
  readonly malformed?: string;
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
  readonly panels?: readonly EmittedPanelDefinition[];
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
  return { ok: true, value: sanitizePanels(value as BarLayoutDescriptor) };
}

/**
 * Keep every declared panel addressable even when its contents are unusable.
 * A malformed panel becomes a minimal panel carrying a `malformed` reason; the
 * inventory renders it as an unsupported node. A malformed section/element is
 * dropped by the inventory builder, never allowed to throw.
 */
export function sanitizePanels(emitted: BarLayoutDescriptor): BarLayoutDescriptor {
  if (!Array.isArray(emitted.panels)) return emitted;
  const panels = emitted.panels.map((value, index): EmittedPanelDefinition => {
    const fallback = `panel[${index}]`;
    if (!isRecord(value) || typeof value.id !== "string" || value.id === "") {
      return malformedPanel(fallback, fallback, "panel is not an object with a string id");
    }
    const record = value as unknown as Record<string, unknown>;
    const problems: string[] = [];
    const sections = Array.isArray(record.sections) ? record.sections : [];
    if (!Array.isArray(record.sections)) problems.push("sections must be an array");
    const footer = Array.isArray(record.footer) ? record.footer : [];
    if (record.footer !== undefined && !Array.isArray(record.footer)) {
      problems.push("footer must be an array");
    }
    const header = isRecord(record.header) ? record.header : {};
    if (record.header !== undefined && !isRecord(record.header)) {
      problems.push("header must be an object");
    }
    const trigger = isRecord(record.trigger) ? record.trigger : undefined;
    if (record.trigger !== undefined && !isRecord(record.trigger)) {
      problems.push("trigger must be an object");
    }
    const title = typeof record.title === "string" ? record.title : value.id;
    const panel = {
      id: value.id,
      title,
      header,
      sections,
      footer,
      ...(trigger === undefined ? {} : { trigger }),
      ...(problems.length === 0 ? {} : { malformed: problems.join("; ") }),
    };
    return panel as unknown as EmittedPanelDefinition;
  });
  return { ...emitted, panels };
}

function malformedPanel(
  id: string,
  title: string,
  reason: string,
): EmittedPanelDefinition {
  return {
    id,
    title,
    header: {},
    sections: [],
    footer: [],
    malformed: reason,
  } as unknown as EmittedPanelDefinition;
}

/** The reason a declared panel cannot be rendered, or undefined. */
export function malformedReason(panel: unknown): string | undefined {
  return isRecord(panel) && typeof panel.malformed === "string" ? panel.malformed : undefined;
}

/** The user-facing notice for a descriptor that is absent or unusable. */
export function descriptorNotice(reason: "missing" | "unreadable" | "invalid", detail?: string): string {
  if (reason === "missing") return MISSING_DESCRIPTOR_NOTICE;
  if (reason === "unreadable") return "bar layout descriptor unreadable - start the bar";
  return `bar layout descriptor invalid${detail ? ` (${detail})` : ""} - start the bar`;
}

/** The declared panel inventory (empty for a pre-v0.6.43 artifact). */
export function panelInventory(emitted: BarLayoutDescriptor): readonly EmittedPanelDefinition[] {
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
  for (const entry of safeArray<EmittedBarEntry>(emitted.bar)) {
    if (!isRecord(entry) || typeof entry.kind !== "string") continue;
    if (entry.kind === "workspaces" || entry.kind === "clock") continue;
    if (typeof entry.slot === "string") slots.add(entry.slot);
  }
  const bySlot = new Map<string, string>();
  for (const panel of panelInventory(emitted)) {
    if (malformedReason(panel) !== undefined) continue;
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
  for (const entry of safeArray<EmittedBarEntry>(emitted.bar)) {
    if (!isRecord(entry) || typeof entry.kind !== "string") continue;
    if (entry.kind === "media" || entry.kind === "tray" || entry.kind === "recording") continue;
    if (entry.kind === "workspaces" || entry.kind === "clock") continue;
    if (!hasSlotFields(entry) || typeof entry.slot !== "string") continue;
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
  const legacy: Record<string, unknown> = isRecord(emitted.panel) ? emitted.panel : {};
  for (const row of safeArray<EmittedPanelRow>(legacy.rows)) {
    if (!hasSlotFields(row) || typeof row.slot !== "string") continue;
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
    if (!isRecord(panel) || typeof panel.id !== "string") continue;
    if (malformedReason(panel) !== undefined) continue;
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
    for (const section of safeArray<DesktopPanelSection>(panel.sections)) {
      if (!isRecord(section)) continue;
      for (const element of safeArray<DesktopPanelElement>(section.elements)) {
        sites.push(...elementSlotSites(panel.id, element));
      }
    }
    for (const element of safeArray<DesktopPanelElement>(panel.footer)) {
      sites.push(...elementSlotSites(panel.id, element));
    }
  }
  return sites;
}

function headerControls(panel: DesktopPanelDefinition): DesktopPanelControl[] {
  if (!isRecord(panel) || !isRecord(panel.header)) return [];
  const controls: DesktopPanelControl[] = [];
  if (isRecord(panel.header.control)) controls.push(panel.header.control as DesktopPanelControl);
  for (const control of safeArray<DesktopPanelControl>(panel.header.controls)) {
    if (isRecord(control)) controls.push(control);
  }
  return controls;
}

function controlSlotSites(panelId: string, control: DesktopPanelControl): CallSite[] {
  if (!isRecord(control) || typeof control.kind !== "string") return [];
  switch (control.kind) {
    case "slider":
    case "icon-toggle":
      if (!hasSlotFields(control)) return [];
      return [panelSlotSite(String(control.id), control, panelId)];
    case "switch":
    case "button":
      if (!isRecord(control.slot) || !hasSlotFields(control.slot)) return [];
      return [
        {
          id: String(control.id),
          marker: String(control.id),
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
  if (!isRecord(element) || typeof element.kind !== "string") return [];
  switch (element.kind) {
    case "row":
    case "audio":
    case "footer-row":
    case "slider":
    case "icon-toggle":
      if (!hasSlotFields(element)) return [];
      return [panelSlotSite(String(element.id), element, panelId)];
    case "switch":
    case "button":
    case "empty":
      if (!isRecord(element.slot) || !hasSlotFields(element.slot)) return [];
      return [
        {
          id: String(element.id),
          marker: String(element.id),
          group: element.slot.group,
          surface: element.slot.surface,
          stateKey: element.slot.stateKey,
          where: "panel row",
        },
      ];
    case "disclosure":
      return safeArray<DesktopPanelElement>(element.elements).flatMap((child) =>
        elementSlotSites(panelId, child),
      );
    default:
      return [];
  }
}

function hasSlotFields(value: unknown): value is Record<string, unknown> & {
  group: string;
  surface: Surface;
  stateKey: string;
} {
  if (!isRecord(value)) return false;
  return (
    typeof value.group === "string" &&
    typeof value.surface === "string" &&
    SURFACES.has(value.surface) &&
    typeof value.stateKey === "string"
  );
}

function safeArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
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
