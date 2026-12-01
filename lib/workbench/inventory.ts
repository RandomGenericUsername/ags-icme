// The icon inventory (REQ-016, declaration-rooted since REQ-018).
//
// The tree is owned by the app-side consumer declarations, refined by the bar's
// live emitted descriptor:
//
//   root -> consumer (sorted) -> declaration categories (in order) -> groups
//        (resolved against the corpus) -> live descriptor slots -> panels
//        -> sections -> icons
//   root -> Unassigned -> corpus groups no declaration and no descriptor slot
//        references
//
// Every icon row is still one call site `(group, surface, state-key)`, so the
// existing group-scoped manager opens from a tree click unchanged. The bar's
// panels are attached under the emitted slot ids directly (ags-bar v0.7.0 made
// the panel trigger ids identical); an unmatched trigger stays an honest
// unsupported node. A declared group the descriptor does not model keeps its
// corpus rows as declared-but-not-modeled, never hidden.
//
// Pure: no gi://*, no ags/* imports, so plain node runs it.

import type {
  DesktopPanelControl,
  DesktopPanelDefinition,
  DesktopPanelElement,
  DesktopPanelSection,
} from "ags-platform/kit/desktop/descriptor";
import {
  iconConsumerCategorySurface,
  type IconConsumerDeclaration,
} from "ags-platform/ports/icon-consumers";
import { malformedReason, panelInventory, triggerNodeBySlot, type BarLayoutDescriptor } from "./descriptor.ts";
import { stylesOf, variantsOf, type Corpus } from "./corpus.ts";
import { declaredGroups } from "./consumers.ts";
import type { Surface } from "./layout.ts";

export type InventoryNodeKind =
  | "root"
  | "consumer"
  | "category"
  | "group"
  | "variant"
  | "icon"
  | "panel"
  | "section"
  | "unsupported"
  | "unassigned";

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
  /** Stable unique id (slot id / `panel:<id>` / `group:<consumer>:<group>`). */
  id: string;
  kind: InventoryNodeKind;
  /** Group name for icons/groups; category/consumer title otherwise. */
  label: string;
  /** Where it lives: the consumer, category, panel or section. */
  where: string;
  /** The engine address for icon rows and group/variant rows. */
  address?: InventoryIcon;
  /** Resolved art for an icon row; empty when the corpus has no art yet. */
  art: string;
  /** Icon rows in this subtree (1 for an icon row itself). */
  count: number;
  /** The number the row's badge shows (groups/variants/deployed icons). */
  itemCount?: number;
  /** Icon rows in the whole inventory that use this group (icon rows only). */
  groupCount?: number;
  /** False for a bar widget/panel this inventory cannot place honestly. */
  supported: boolean;
  /** The honest reason when `supported` is false. */
  reason?: string;
  /** The corpus group a group/variant row describes. */
  group?: string;
  /** The resolved icon surface for a group/variant row. */
  surface?: Surface;
  /** The group's declared styles (or the implicit `default`). */
  styles?: string[];
  /** The group's corpus row count. */
  variantCount?: number;
  /** The consumer that declares this group. */
  consumerId?: string;
  /** The declaration category label that lists this group. */
  categoryLabel?: string;
  /** True when a declaration lists this group. */
  declared?: boolean;
  /** True when the live descriptor actually models this group. */
  modeled?: boolean;
  /** True for a group under the Unassigned root. */
  unassigned?: boolean;
  /** The variant name for a variant row. */
  variant?: string;
  children: InventoryNode[];
}

export interface InventoryOptions {
  /** The bar's emitted artifact; absent still leaves declarations + Unassigned. */
  descriptor?: BarLayoutDescriptor | null;
  /** The loaded consumer declarations (single or list documents). */
  declarations?: readonly IconConsumerDeclaration[];
  /** The loaded corpus (group -> structure/art). */
  corpus?: Corpus;
  /** Resolve the current save-truth bytes for an address (engine.slotBytes). */
  resolve?: (icon: InventoryIcon) => string;
  /** Render one corpus row for a variant row (engine.render). */
  render?: (group: string, variant: string, surface: Surface) => string;
}

interface Context {
  resolve: (icon: InventoryIcon) => string;
  render: (group: string, variant: string, surface: Surface) => string;
  corpus: Corpus;
  byControl: Map<string, InventoryNode>;
  sections: Map<string, InventoryNode>;
  panels: Map<string, InventoryNode>;
  used: Set<string>;
  groupTotals: Map<string, number>;
  /** Top-level bar icon rows, claimable by a declaration group node. */
  barIcons: InventoryNode[];
  /** Every group a descriptor slot paints (bar and panel), unassigned guard. */
  descriptorGroups: Set<string>;
  /** Bar widgets the descriptor emits but this inventory cannot model. */
  barWidgets: InventoryNode[];
  /** Panels whose trigger did not resolve (shown at the bar root). */
  rootPanels: InventoryNode[];
  claimed: Set<InventoryNode>;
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

function labelForConsumer(id: string): string {
  return id
    .split("-")
    .filter((part) => part !== "")
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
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
    itemCount: 1,
    group: input.group,
    surface: address.surface,
    supported: true,
    children: [],
  };
  ctx.byControl.set(input.slotId, node);
  ctx.descriptorGroups.add(input.group);
  return node;
}

function container(
  ctx: Context,
  input: {
    id: string;
    kind: InventoryNodeKind;
    label: string;
    where: string;
    supported?: boolean;
    reason?: string;
    itemCount?: number;
  },
): InventoryNode {
  return {
    id: uniqueId(ctx, input.id),
    kind: input.kind,
    label: input.label,
    where: input.where,
    art: "",
    count: 0,
    ...(input.itemCount === undefined ? {} : { itemCount: input.itemCount }),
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

function buildPanel(ctx: Context, panel: DesktopPanelDefinition): InventoryNode {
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

function resolveTrigger(ctx: Context, trigger: string): InventoryNode | null {
  return ctx.byControl.get(trigger) ?? ctx.sections.get(trigger) ?? ctx.panels.get(trigger) ?? null;
}

function contains(root: InventoryNode, candidate: InventoryNode): boolean {
  if (root === candidate) return true;
  return root.children.some((child) => contains(child, candidate));
}

function attachPanel(ctx: Context, panel: DesktopPanelDefinition, node: InventoryNode): void {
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
    ctx.rootPanels.push(node);
    return;
  }
  if (contains(node, target)) {
    node.supported = false;
    node.reason ??= `panel "${title}" trigger "${trigger}" points inside itself`;
    node.where = "Bar";
    ctx.rootPanels.push(node);
    return;
  }
  node.where = target.where;
  if (!target.supported) {
    node.supported = false;
    node.reason = `opens from ${target.label} (${target.reason ?? "not modeled"})`;
  }
  target.children.push(node);
}

/**
 * Read the live bar descriptor once: top-level icon rows, unsupported bar
 * widgets, then every declared panel attached under its trigger target.
 */
function buildLiveDescriptor(ctx: Context, emitted: BarLayoutDescriptor): void {
  const triggerBySlot = triggerNodeBySlot(emitted);
  let opener: InventoryNode | null = null;

  for (const entry of safeArray<BarLayoutDescriptor["bar"][number]>(emitted.bar)) {
    if (!isRecord(entry) || typeof entry.kind !== "string") {
      ctx.barWidgets.push(
        container(ctx, {
          id: `bar:malformed-${ctx.barWidgets.length}`,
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
      const slot = typeof entry.slot === "string" ? entry.slot : entry.kind;
      const node = container(ctx, {
        id: `bar:${slot}`,
        kind: "unsupported",
        label: entry.kind,
        where: "Bar",
        supported: false,
        reason: `the bar's ${entry.kind} widget is not an icon slot in this descriptor`,
      });
      ctx.barWidgets.push(node);
      ctx.byControl.set(slot, node);
      const trigger = triggerBySlot.get(slot);
      if (trigger !== undefined) ctx.byControl.set(trigger, node);
      continue;
    }
    const fields = slotFields(entry);
    if (fields === null || typeof entry.slot !== "string") {
      ctx.barWidgets.push(
        container(ctx, {
          id: `bar:malformed-${ctx.barWidgets.length}`,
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
    ctx.barIcons.push(icon);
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
    for (const fragment of fragments) attachPanel(ctx, fragment.panel, fragment.node);
  } else {
    const legacy = buildLegacyPanel(ctx, emitted, opener);
    if (opener !== null) opener.children.push(legacy);
    else ctx.rootPanels.push(legacy);
  }
}

function variantRows(
  ctx: Context,
  group: string,
  surface: Surface,
): InventoryNode[] {
  const corpusGroup = ctx.corpus[group];
  if (corpusGroup === undefined) return [];
  return variantsOf(corpusGroup).map((name) => {
    const variant = corpusGroup.variants[name];
    const node = container(ctx, {
      id: `variant:${group}:${name}`,
      kind: "variant",
      label: name,
      where: `${surface} - state ${variant.state} - style ${variant.style}`,
      itemCount: 0,
    });
    node.group = group;
    node.surface = surface;
    node.variant = name;
    node.art = ctx.render(group, name, surface);
    return node;
  });
}

/**
 * One corpus group row. When the bar descriptor models it, the live icon slots
 * (and the panels they open) are nested here; otherwise its corpus rows are
 * listed and the row says it is declared but not modeled.
 */
function buildGroupNode(
  ctx: Context,
  input: {
    group: string;
    surface: Surface;
    consumerId?: string;
    consumerLabel: string;
    categoryLabel: string;
    declared: boolean;
    unassigned?: boolean;
  },
): InventoryNode {
  const corpusGroup = ctx.corpus[input.group];
  if (corpusGroup === undefined) {
    const missing = container(ctx, {
      id: `missing:${input.consumerId ?? "unassigned"}:${input.categoryLabel}:${input.group}`,
      kind: "unsupported",
      label: input.group,
      where: input.consumerLabel,
      supported: false,
      reason:
        `consumer "${input.consumerId ?? "unassigned"}" category "${input.categoryLabel}" ` +
        `names group "${input.group}", which the corpus does not declare`,
      itemCount: 0,
    });
    missing.group = input.group;
    missing.surface = input.surface;
    missing.consumerId = input.consumerId;
    missing.categoryLabel = input.categoryLabel;
    missing.unassigned = input.unassigned === true;
    return missing;
  }

  const styles = stylesOf(corpusGroup);
  const rows = variantsOf(corpusGroup);
  const node = container(ctx, {
    id: `group:${input.consumerId ?? "unassigned"}:${input.categoryLabel}:${input.group}`,
    kind: "group",
    label: input.group,
    where: input.unassigned === true ? "Unassigned" : `${input.consumerLabel} - ${input.categoryLabel}`,
    itemCount: rows.length,
  });
  node.group = input.group;
  node.surface = input.surface;
  node.styles = styles;
  node.variantCount = rows.length;
  node.consumerId = input.consumerId;
  node.categoryLabel = input.categoryLabel;
  node.declared = input.declared;
  node.unassigned = input.unassigned === true;

  if (!corpusGroup.serves.includes(input.surface)) {
    node.supported = false;
    node.reason =
      `group "${input.group}" serves [${corpusGroup.serves.join(", ")}], ` +
      `not "${input.surface}" for this category`;
  }

  if (input.consumerId === "bar" && input.unassigned !== true) {
    for (const icon of ctx.barIcons) {
      if (ctx.claimed.has(icon)) continue;
      if (icon.address === undefined || icon.address.group !== input.group) continue;
      ctx.claimed.add(icon);
      node.children.push(icon);
      node.modeled = true;
    }
  }
  if (node.modeled !== true) {
    node.modeled = false;
    node.children.push(...variantRows(ctx, input.group, input.surface));
  }
  return node;
}

/** A category container plus its declared group rows, in declaration order. */
function buildCategory(
  ctx: Context,
  declaration: IconConsumerDeclaration,
  category: IconConsumerDeclaration["categories"][number],
  consumerLabel: string,
): InventoryNode {
  const surface = iconConsumerCategorySurface(category);
  const node = container(ctx, {
    id: `category:${declaration.id}:${category.label}`,
    kind: "category",
    label: category.label,
    where: `${consumerLabel} - ${category.context} - ${surface}`,
    itemCount: category.groups.length,
  });
  node.consumerId = declaration.id;
  node.surface = surface;
  for (const group of category.groups) {
    node.children.push(
      buildGroupNode(ctx, {
        group,
        surface,
        consumerId: declaration.id,
        consumerLabel,
        categoryLabel: category.label,
        declared: true,
      }),
    );
  }
  return node;
}

/** The live bar groups the declaration does not name, kept visible honestly. */
function appendLiveBarCategories(
  ctx: Context,
  consumer: InventoryNode,
  declaration: IconConsumerDeclaration | null,
): void {
  const declared = declaration === null ? new Set<string>() : declaredGroups([declaration]);
  const remaining = new Map<string, InventoryNode[]>();
  for (const icon of ctx.barIcons) {
    if (ctx.claimed.has(icon) || icon.address === undefined) continue;
    if (declared.has(icon.address.group)) continue;
    const list = remaining.get(icon.address.group) ?? [];
    list.push(icon);
    remaining.set(icon.address.group, list);
  }

  if (remaining.size > 0) {
    const category = container(ctx, {
      id: `category:${consumer.label}:live-descriptor`,
      kind: "category",
      label: declaration === null ? "Live descriptor" : "Live descriptor (undeclared)",
      where: `${consumer.label} - the bar's emitted slots`,
      itemCount: remaining.size,
    });
    for (const group of [...remaining.keys()].sort()) {
      const icons = remaining.get(group) ?? [];
      category.children.push(
        buildGroupNode(ctx, {
          group,
          surface: icons[0]?.address?.surface ?? ctx.corpus[group]?.surface ?? "wallpaper",
          consumerId: "bar",
          consumerLabel: consumer.label,
          categoryLabel: category.label,
          declared: false,
        }),
      );
    }
    consumer.children.push(category);
  }

  const widgets = [...ctx.barWidgets, ...ctx.rootPanels];
  if (widgets.length > 0) {
    const category = container(ctx, {
      id: `category:${consumer.label}:live-widgets`,
      kind: "category",
      label: "Live bar widgets",
      where: `${consumer.label} - emitted but not icon slots`,
      itemCount: widgets.length,
    });
    for (const widget of widgets) category.children.push(widget);
    consumer.children.push(category);
  }
}

function buildConsumer(
  ctx: Context,
  declaration: IconConsumerDeclaration,
  descriptor: BarLayoutDescriptor | null | undefined,
): InventoryNode {
  const label = labelForConsumer(declaration.id);
  const node = container(ctx, {
    id: `consumer:${declaration.id}`,
    kind: "consumer",
    label,
    where: `${declaration.surfaces.join(" / ")} - ${declaration.categories.length} categories`,
    itemCount: declaration.groups.length,
  });
  node.consumerId = declaration.id;
  for (const category of declaration.categories) {
    node.children.push(buildCategory(ctx, declaration, category, label));
  }
  if (declaration.id === "bar") {
    if (descriptor) {
      appendLiveBarCategories(ctx, node, declaration);
    } else {
      node.children.push(
        container(ctx, {
          id: `consumer:${declaration.id}:no-descriptor`,
          kind: "unsupported",
          label: "bar layout descriptor",
          where: label,
          supported: false,
          reason: "the bar layout descriptor is absent, so the live bar subtree is unavailable",
        }),
      );
    }
  }
  return node;
}

/** The bar consumer when the declaration directory is absent. */
function buildSynthesizedBar(ctx: Context): InventoryNode {
  const node = container(ctx, {
    id: "consumer:bar",
    kind: "consumer",
    label: "Bar",
    where: "live descriptor - no consumer declarations loaded",
    itemCount: ctx.barIcons.length,
  });
  node.consumerId = "bar";
  appendLiveBarCategories(ctx, node, null);
  return node;
}

function buildUnassigned(ctx: Context, groups: readonly string[]): InventoryNode {
  const node = container(ctx, {
    id: "unassigned",
    kind: "unassigned",
    label: "Unassigned",
    where: "corpus groups no declaration or descriptor slot references",
    itemCount: groups.length,
  });
  node.groupCount = groups.length;
  for (const group of groups) {
    node.children.push(
      buildGroupNode(ctx, {
        group,
        surface: ctx.corpus[group]?.surface ?? "wallpaper",
        consumerLabel: "Unassigned",
        categoryLabel: "Unassigned",
        declared: false,
        unassigned: true,
      }),
    );
  }
  return node;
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

/** Find the consumer node by declaration id, or null. */
export function findConsumer(root: InventoryNode, id: string): InventoryNode | null {
  return root.children.find((node) => node.kind === "consumer" && node.consumerId === id) ?? null;
}

/**
 * Build the one inventory tree. The root is the consumer list plus Unassigned;
 * the bar's live descriptor refines its own subtree and never invents a slot.
 */
export function buildInventory(options: InventoryOptions = {}): InventoryNode {
  const ctx: Context = {
    resolve: options.resolve ?? (() => ""),
    render: options.render ?? (() => ""),
    corpus: options.corpus ?? {},
    byControl: new Map<string, InventoryNode>(),
    sections: new Map<string, InventoryNode>(),
    panels: new Map<string, InventoryNode>(),
    used: new Set<string>(),
    groupTotals: new Map<string, number>(),
    barIcons: [],
    descriptorGroups: new Set<string>(),
    barWidgets: [],
    rootPanels: [],
    claimed: new Set<InventoryNode>(),
  };
  const root = container(ctx, {
    id: "root:consumers",
    kind: "root",
    label: "Icon consumers",
    where: `${(options.declarations ?? []).length} declarations - ${Object.keys(ctx.corpus).length} corpus groups`,
    itemCount: (options.declarations ?? []).length,
  });

  if (options.descriptor) buildLiveDescriptor(ctx, options.descriptor);

  const declarations = [...(options.declarations ?? [])].sort((left, right) =>
    left.id.localeCompare(right.id),
  );
  if (declarations.length > 0) {
    for (const declaration of declarations) {
      root.children.push(buildConsumer(ctx, declaration, options.descriptor));
    }
  } else if (options.descriptor) {
    root.children.push(buildSynthesizedBar(ctx));
  }

  const assigned = declaredGroups(declarations);
  for (const group of ctx.descriptorGroups) assigned.add(group);
  const unassigned = Object.keys(ctx.corpus)
    .filter((group) => !assigned.has(group))
    .sort();
  root.children.push(buildUnassigned(ctx, unassigned));

  const groupTotals = new Map<string, number>();
  walkInventory(root, (node) => {
    if (node.kind === "icon") {
      groupTotals.set(node.label, (groupTotals.get(node.label) ?? 0) + 1);
    }
  });
  finalize(root, groupTotals);
  return root;
}
