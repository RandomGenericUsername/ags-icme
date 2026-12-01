// The icon inventory (REQ-016).
//
// The owner rejected the desktop mirror: re-drawing the bar and its panels was
// more work than the tool is worth. This module turns the SAME emitted artifact
// (`$XDG_STATE_HOME/ags/bar-layout.json`) into an inventory instead:
//
//   consumer (Bar) -> its icon slots -> the panel an icon opens -> that
//   panel's sections/icons -> the panel a section/control opens -> ...
//
// Every icon row is still one call site `(group, surface, state-key)`, so the
// existing group-scoped manager opens from a tree click unchanged. Nothing is
// invented: a panel is nested under the control its `trigger.nodeId` names, an
// unsupported trigger is reported with its reason, and a corpus group that is
// not deployed by the descriptor never appears.
//
// Pure: no gi://*, no ags/* imports, so plain node runs it.

import type {
  DesktopPanelControl,
  DesktopPanelDefinition,
  DesktopPanelElement,
  DesktopPanelSection,
} from "ags-platform/kit/desktop/descriptor";
import {
  BAR_TRIGGER_SLOT_ALIASES,
  malformedReason,
  panelInventory,
  triggerNodeBySlot,
  type BarLayoutDescriptor,
} from "./descriptor.ts";
import type { Surface } from "./layout.ts";

export type InventoryNodeKind = "consumer" | "icon" | "panel" | "section" | "unsupported";

/** One icon call site, exactly the engine's address. */
export interface InventoryIcon {
  /** The engine slot id (the emitted slot / panel element id). */
  slotId: string;
  group: string;
  surface: Surface;
  stateKey: string;
  where: "bar slot" | "panel row";
}

export interface InventoryNode {
  /** Stable unique id (the slot id / `panel:<id>` / `section:<panel>:<id>`). */
  id: string;
  kind: InventoryNodeKind;
  /** Group name for icons; panel/section/consumer title otherwise. */
  label: string;
  /** Where it lives: "Bar", a panel title, a section title. */
  where: string;
  /** The engine address for icon rows (undefined for panels/sections). */
  address?: InventoryIcon;
  /** Resolved art for an icon row; empty when the corpus has no art yet. */
  art: string;
  /** Icon rows in this subtree (1 for an icon row itself). */
  count: number;
  /** Icon rows in the whole inventory that use this group (icon rows only). */
  groupCount?: number;
  /** False for a bar widget/panel this inventory cannot place honestly. */
  supported: boolean;
  /** The honest reason when `supported` is false. */
  reason?: string;
  children: InventoryNode[];
}

export interface InventoryOptions {
  /** Resolve the current save-truth bytes for an address (engine.slotBytes). */
  resolve?: (icon: InventoryIcon) => string;
}

interface Context {
  resolve: (icon: InventoryIcon) => string;
  byControl: Map<string, InventoryNode>;
  sections: Map<string, InventoryNode>;
  panels: Map<string, InventoryNode>;
  used: Set<string>;
  groupTotals: Map<string, number>;
}

function surfaceOf(value: string): Surface {
  return value === "dark-glass" || value === "solid" ? value : "wallpaper";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** A required slot address, or null when a malformed node omits it. */
function slotFields(value: unknown): {
  group: string;
  surface: string;
  stateKey: string;
} | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.group !== "string" ||
    typeof value.surface !== "string" ||
    typeof value.stateKey !== "string"
  ) {
    return null;
  }
  return { group: value.group, surface: value.surface, stateKey: value.stateKey };
}

function uniqueId(ctx: Context, base: string): string {
  let id = base;
  let suffix = 2;
  while (ctx.used.has(id)) {
    id = `${base}#${suffix}`;
    suffix += 1;
  }
  ctx.used.add(id);
  return id;
}

function iconNode(
  ctx: Context,
  input: {
    id?: string;
    slotId: string;
    group: string;
    surface: string;
    stateKey: string;
    where: InventoryIcon["where"];
    place: string;
  },
): InventoryNode {
  const address: InventoryIcon = {
    slotId: input.slotId,
    group: input.group,
    surface: surfaceOf(input.surface),
    stateKey: input.stateKey,
    where: input.where,
  };
  const node: InventoryNode = {
    id: uniqueId(ctx, input.id ?? input.slotId),
    kind: "icon",
    label: input.group,
    where: input.place,
    address,
    art: ctx.resolve(address),
    count: 1,
    supported: true,
    children: [],
  };
  ctx.byControl.set(input.slotId, node);
  return node;
}

function container(
  ctx: Context,
  input: {
    id: string;
    kind: "consumer" | "panel" | "section" | "unsupported";
    label: string;
    where: string;
    supported?: boolean;
    reason?: string;
  },
): InventoryNode {
  return {
    id: uniqueId(ctx, input.id),
    kind: input.kind,
    label: input.label,
    where: input.where,
    art: "",
    count: 0,
    supported: input.supported ?? true,
    ...(input.reason === undefined ? {} : { reason: input.reason }),
    children: [],
  };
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

function controlIcon(control: DesktopPanelControl): {
  slotId: string;
  group: string;
  surface: string;
  stateKey: string;
} | null {
  if (!isRecord(control) || typeof control.kind !== "string") return null;
  switch (control.kind) {
    case "slider":
    case "icon-toggle": {
      const fields = slotFields(control);
      if (fields === null) return null;
      const stateKey =
        control.kind === "icon-toggle" && !control.value
          ? String(control.offStateKey ?? fields.stateKey)
          : fields.stateKey;
      return { slotId: String(control.id), ...fields, stateKey };
    }
    case "switch":
    case "button": {
      const fields = slotFields(control.slot);
      return fields === null ? null : { slotId: String(control.id), ...fields };
    }
    default:
      return null;
  }
}

function elementIcon(element: DesktopPanelElement): {
  slotId: string;
  group: string;
  surface: string;
  stateKey: string;
} | null {
  if (!isRecord(element) || typeof element.kind !== "string") return null;
  switch (element.kind) {
    case "row":
    case "audio":
    case "footer-row":
    case "slider": {
      const fields = slotFields(element);
      return fields === null ? null : { slotId: String(element.id), ...fields };
    }
    case "icon-toggle": {
      const fields = slotFields(element);
      if (fields === null) return null;
      const stateKey = element.value
        ? fields.stateKey
        : String(element.offStateKey ?? fields.stateKey);
      return { slotId: String(element.id), ...fields, stateKey };
    }
    case "switch":
    case "button":
    case "empty": {
      const fields = slotFields(element.slot);
      return fields === null ? null : { slotId: String(element.id), ...fields };
    }
    default:
      return null;
  }
}

function sectionLabel(section: DesktopPanelSection): string {
  if (!isRecord(section)) return "section";
  if (typeof section.title === "string" && section.title !== "") return section.title;
  for (const element of safeArray<DesktopPanelElement>(section.elements)) {
    if (!isRecord(element)) continue;
    if (typeof element.title === "string" && element.title !== "") return element.title;
    if (typeof element.label === "string" && element.label !== "") return element.label;
  }
  return typeof section.id === "string" ? section.id : "section";
}

function addElement(
  ctx: Context,
  parent: InventoryNode,
  element: DesktopPanelElement,
  panelTitle: string,
): void {
  if (!isRecord(element) || typeof element.kind !== "string") {
    parent.children.push(
      container(ctx, {
        id: `malformed:${parent.id}:${parent.children.length}`,
        kind: "unsupported",
        label: "malformed element",
        where: panelTitle,
        supported: false,
        reason: "a panel element is not an object with a kind",
      }),
    );
    return;
  }
  if (element.kind === "disclosure") {
    const disclosure = container(ctx, {
      id: `section:${String(element.id)}`,
      kind: "section",
      label: typeof element.title === "string" ? element.title : String(element.id),
      where: panelTitle,
    });
    for (const child of safeArray<DesktopPanelElement>(element.elements)) {
      addElement(ctx, disclosure, child, panelTitle);
    }
    parent.children.push(disclosure);
    return;
  }
  const address = elementIcon(element);
  if (address === null) return;
  const node = iconNode(ctx, {
    ...address,
    where: "panel row",
    place: panelTitle,
  });
  parent.children.push(node);
}

function buildPanel(
  ctx: Context,
  panel: DesktopPanelDefinition,
): InventoryNode {
  const problems: string[] = [];
  if (!isRecord(panel)) problems.push("panel is not an object");
  else {
    if (typeof panel.id !== "string" || panel.id === "") problems.push("panel has no id");
    if (!Array.isArray(panel.sections)) problems.push("sections must be an array");
    if (panel.footer !== undefined && !Array.isArray(panel.footer)) {
      problems.push("footer must be an array");
    }
    if (panel.header !== undefined && !isRecord(panel.header)) {
      problems.push("header must be an object");
    }
  }
  const known = malformedReason(panel);
  if (known !== undefined) problems.unshift(known);
  const malformed = problems.length > 0 ? problems.join("; ") : undefined;
  const id = isRecord(panel) && typeof panel.id === "string" ? panel.id : "panel";
  const title =
    isRecord(panel) && typeof panel.title === "string" && panel.title !== "" ? panel.title : id;
  const node = container(ctx, {
    id: `panel:${id}`,
    kind: malformed === undefined ? "panel" : "unsupported",
    label: title,
    where: "Bar",
    supported: malformed === undefined,
    reason: malformed,
  });
  ctx.panels.set(id, node);
  if (malformed !== undefined) return node;

  const header: Record<string, unknown> =
    isRecord(panel) && isRecord(panel.header) ? panel.header : {};
  const headerSlot = isRecord(header.slot) ? slotFields(header.slot) : null;
  if (headerSlot !== null) {
    const headerNode = iconNode(ctx, {
      id: `${id}:header`,
      slotId: `${id}:header`,
      ...headerSlot,
      where: "panel row",
      place: title,
    });
    node.children.push(headerNode);
  }
  for (const control of headerControls(panel)) {
    const address = controlIcon(control);
    if (address === null) continue;
    const icon = iconNode(ctx, {
      ...address,
      where: "panel row",
      place: title,
    });
    node.children.push(icon);
  }

  for (const section of safeArray<DesktopPanelSection>(panel.sections)) {
    if (!isRecord(section)) {
      node.children.push(
        container(ctx, {
          id: `malformed:${id}:section`,
          kind: "unsupported",
          label: "malformed section",
          where: title,
          supported: false,
          reason: "a panel section is not an object",
        }),
      );
      continue;
    }
    const sectionId = typeof section.id === "string" ? section.id : `section-${node.children.length}`;
    const sectionNode = container(ctx, {
      id: `section:${id}:${sectionId}`,
      kind: "section",
      label: sectionLabel(section),
      where: title,
    });
    ctx.sections.set(sectionId, sectionNode);
    for (const element of safeArray<DesktopPanelElement>(section.elements)) {
      addElement(ctx, sectionNode, element, title);
    }
    node.children.push(sectionNode);
  }

  for (const element of safeArray<DesktopPanelElement>(panel.footer)) {
    addElement(ctx, node, element, title);
  }

  return node;
}

/** The legacy (pre-inventory) connectivity panel, nested under its opener. */
function buildLegacyPanel(
  ctx: Context,
  emitted: BarLayoutDescriptor,
  opener: InventoryNode | null,
): InventoryNode {
  const panel = emitted.panel;
  const title = panel.title ?? panel.id;
  const node = container(ctx, {
    id: `panel:${panel.id}`,
    kind: "panel",
    label: title,
    where: opener?.where ?? "Bar",
  });
  for (const row of safeArray<{ slot: string; group: string; surface: string; stateKey: string }>(
    panel.rows,
  )) {
    if (!isRecord(row) || typeof row.slot !== "string") continue;
    const fields = slotFields(row);
    if (fields === null) continue;
    const icon = iconNode(ctx, {
      slotId: row.slot,
      ...fields,
      where: "panel row",
      place: title,
    });
    node.children.push(icon);
  }
  ctx.panels.set(panel.id, node);
  return node;
}

function attachPanel(
  ctx: Context,
  bar: InventoryNode,
  panel: DesktopPanelDefinition,
  node: InventoryNode,
): void {
  const trigger =
    isRecord(panel) && isRecord(panel.trigger) && typeof panel.trigger.nodeId === "string"
      ? panel.trigger.nodeId
      : undefined;
  const title =
    isRecord(panel) && typeof panel.title === "string" && panel.title !== ""
      ? panel.title
      : isRecord(panel) && typeof panel.id === "string"
        ? panel.id
        : "panel";
  const target = trigger === undefined ? null : resolveTrigger(ctx, trigger);
  if (target === null) {
    node.supported = false;
    node.reason ??=
      trigger === undefined
        ? `panel "${title}" declares no trigger, so it has no consumer to nest under`
        : `panel "${title}" opens from "${trigger}", which this inventory cannot place`;
    node.where = "Bar";
    bar.children.push(node);
    return;
  }
  if (contains(node, target)) {
    node.supported = false;
    node.reason ??= `panel "${title}" trigger "${trigger}" points inside itself`;
    node.where = "Bar";
    bar.children.push(node);
    return;
  }
  node.where = target.where;
  if (!target.supported) {
    node.supported = false;
    node.reason = `opens from ${target.label} (${target.reason ?? "not modeled"})`;
  }
  target.children.push(node);
}

function resolveTrigger(ctx: Context, trigger: string): InventoryNode | null {
  const direct =
    ctx.byControl.get(trigger) ??
    ctx.sections.get(trigger) ??
    ctx.panels.get(trigger);
  if (direct !== undefined) return direct;
  const slot = BAR_TRIGGER_SLOT_ALIASES[trigger];
  return slot === undefined ? null : ctx.byControl.get(slot) ?? null;
}

function contains(root: InventoryNode, candidate: InventoryNode): boolean {
  if (root === candidate) return true;
  return root.children.some((child) => contains(child, candidate));
}

function finalize(node: InventoryNode, groupTotals: Map<string, number>): number {
  if (node.kind === "icon") {
    node.groupCount = groupTotals.get(node.label) ?? 1;
    // An icon that opens a panel owns that panel's icons too; the icon row
    // itself is one icon, so the consumer/panel count stays a true icon count.
    let nested = 0;
    for (const child of node.children) nested += finalize(child, groupTotals);
    node.count = 1 + nested;
    return node.count;
  }
  let count = 0;
  for (const child of node.children) count += finalize(child, groupTotals);
  node.count = count;
  return count;
}

/** Every node in render order (depth-first, parents before children). */
export function walkInventory(root: InventoryNode, visit: (node: InventoryNode) => void): void {
  visit(root);
  for (const child of root.children) walkInventory(child, visit);
}

/** Every icon node in render order. */
export function inventoryIcons(root: InventoryNode): InventoryNode[] {
  const icons: InventoryNode[] = [];
  walkInventory(root, (node) => {
    if (node.kind === "icon") icons.push(node);
  });
  return icons;
}

/** Find a node by id, or null. */
export function findInventory(root: InventoryNode, id: string): InventoryNode | null {
  let found: InventoryNode | null = null;
  walkInventory(root, (node) => {
    if (found === null && node.id === id) found = node;
  });
  return found;
}

/**
 * Build the one inventory from the emitted descriptor. The root is always the
 * Bar consumer; every panel is attached under the control its trigger names.
 * The result is pure data so the GTK view only renders it.
 */
export function buildInventory(
  emitted: BarLayoutDescriptor,
  options: InventoryOptions = {},
): InventoryNode {
  const ctx: Context = {
    resolve: options.resolve ?? (() => ""),
    byControl: new Map<string, InventoryNode>(),
    sections: new Map<string, InventoryNode>(),
    panels: new Map<string, InventoryNode>(),
    used: new Set<string>(),
    groupTotals: new Map<string, number>(),
  };
  const bar = container(ctx, {
    id: "consumer:bar",
    kind: "consumer",
    label: "Bar",
    where: "top bar",
  });
  const triggerBySlot = triggerNodeBySlot(emitted);
  const unsupportedByTrigger = new Map<string, InventoryNode>();
  let opener: InventoryNode | null = null;

  for (const entry of safeArray<BarLayoutDescriptor["bar"][number]>(emitted.bar)) {
    if (!isRecord(entry) || typeof entry.kind !== "string") {
      bar.children.push(
        container(ctx, {
          id: `bar:malformed-${bar.children.length}`,
          kind: "unsupported",
          label: "malformed bar entry",
          where: "Bar",
          supported: false,
          reason: "a bar entry is not an object with a kind",
        }),
      );
      continue;
    }
    if (entry.kind === "workspaces" || entry.kind === "clock") continue;
    if (entry.kind === "media" || entry.kind === "tray" || entry.kind === "recording") {
      const node = container(ctx, {
        id: `bar:${String(entry.slot)}`,
        kind: "unsupported",
        label: entry.kind,
        where: "Bar",
        supported: false,
        reason: `the bar's ${entry.kind} widget is not an icon slot in this descriptor`,
      });
      bar.children.push(node);
      const trigger = triggerBySlot.get(String(entry.slot)) ?? String(entry.slot);
      unsupportedByTrigger.set(trigger, node);
      ctx.byControl.set(String(entry.slot), node);
      ctx.byControl.set(trigger, node);
      continue;
    }
    const fields = slotFields(entry);
    if (fields === null || typeof entry.slot !== "string") {
      bar.children.push(
        container(ctx, {
          id: `bar:malformed-${bar.children.length}`,
          kind: "unsupported",
          label: entry.kind,
          where: "Bar",
          supported: false,
          reason: `the bar's ${entry.kind} entry has no usable slot address`,
        }),
      );
      continue;
    }
    const icon = iconNode(ctx, {
      slotId: entry.slot,
      ...fields,
      where: "bar slot",
      place: "Bar",
    });
    if (entry.kind === "panel-opener") opener = icon;
    const trigger = triggerBySlot.get(entry.slot);
    if (trigger !== undefined) ctx.byControl.set(trigger, icon);
    bar.children.push(icon);
  }

  const inventory = panelInventory(emitted);
  if (inventory.length > 0) {
    const fragments = inventory.map((panel) => {
      try {
        return { panel, node: buildPanel(ctx, panel) };
      } catch (error) {
        const id = isRecord(panel) && typeof panel.id === "string" ? panel.id : "panel";
        return {
          panel,
          node: container(ctx, {
            id: `panel:${id}`,
            kind: "unsupported" as const,
            label: id,
            where: "Bar",
            supported: false,
            reason: `panel could not be read: ${String(error)}`,
          }),
        };
      }
    });
    for (const fragment of fragments) attachPanel(ctx, bar, fragment.panel, fragment.node);
  } else {
    const legacy = buildLegacyPanel(ctx, emitted, opener);
    (opener ?? bar).children.push(legacy);
  }

  // An unresolved trigger registered by the legacy path is not a panel; the
  // map above exists so a v1 descriptor can still place the connectivity panel.
  for (const [trigger, node] of unsupportedByTrigger) {
    if (node.children.length === 0) ctx.byControl.set(trigger, node);
  }

  const groupTotals = new Map<string, number>();
  walkInventory(bar, (node) => {
    if (node.kind === "icon") {
      groupTotals.set(node.label, (groupTotals.get(node.label) ?? 0) + 1);
    }
  });
  finalize(bar, groupTotals);
  return bar;
}
