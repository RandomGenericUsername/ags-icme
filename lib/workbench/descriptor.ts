// The bar-layout descriptor bridge (REQ-014).
//
// `ags-bar` v0.6.41 cannot be imported (no app depends on another app), so it
// emits its REAL layout as data to `$XDG_STATE_HOME/ags/bar-layout.json`. This
// module is the workbench side of that seam:
//
//   emitted JSON (version 1, bar[] + panel.rows[])
//     -> a platform `DesktopBarDescriptor` (sections + typed items)
//     -> `renderDesktopBar` (platform kit; `inert: true` for the mirror)
//     -> `DesktopNodeView` (the one GTK host adapter).
//
// The bar's artifact is FLAT (`bar[]` in render order); the platform descriptor
// is sectioned. The section is structural, so the adapter derives it from the
// node kind exactly as the bar's table places it: workspaces in `start`, clock
// in `center`, every icon-level widget in `end`. Order inside a section is the
// emitted order, never a second table.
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
  type DesktopPanelRow,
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
}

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
 * `workspaces`/`clock`), so the rendered `nodeId` IS the emitted node identity.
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

  for (const entry of emitted.bar) {
    if (entry.kind === "media" || entry.kind === "tray" || entry.kind === "recording") {
      unsupported.push(entry.slot);
      continue;
    }
    const item = desktopBarItem(entry);
    if (item === null) {
      unsupported.push(entry.kind);
      continue;
    }
    sectionsByKind[sectionForKind(entry.kind)].push(item);
  }

  const sections: DesktopBarSections = { start, center, end };
  const rows: DesktopPanelRow[] = emitted.panel.rows.map((row) => ({
    kind: "row",
    id: row.slot,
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
  };

  return { descriptor, unsupported };
}

/**
 * The descriptor's icon call sites, as the engine's layout. One row per
 * address-bearing node: bar slots, panel rows, and the panel opener (it paints
 * like a slot but its click toggles the panel). Workspaces/clock have no icon
 * address and are not slots.
 */
export function callSitesFromBarLayout(emitted: BarLayoutDescriptor): CallSite[] {
  const sites: CallSite[] = [];
  for (const entry of emitted.bar) {
    if (entry.kind === "media" || entry.kind === "tray" || entry.kind === "recording") continue;
    if (entry.kind === "workspaces" || entry.kind === "clock") continue;
    sites.push({
      id: entry.slot,
      group: entry.group,
      surface: entry.surface,
      stateKey: entry.stateKey,
      where: "bar slot",
    });
  }
  for (const row of emitted.panel.rows) {
    sites.push({
      id: row.slot,
      group: row.group,
      surface: row.surface,
      stateKey: row.stateKey,
      where: "panel row",
    });
  }
  return sites;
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
  };
}

function desktopBarItem(entry: EmittedBarEntry): DesktopBarItem | null {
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
        id: entry.slot,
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
        id: entry.slot,
        group: entry.group,
        surface: entry.surface,
        stateKey: entry.stateKey,
        value: 0,
        muted: false,
      };
    case "panel-opener":
      return {
        kind: PANEL_OPENER_KIND,
        id: entry.slot,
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
  }
}
