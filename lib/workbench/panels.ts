// The desktop-panel stack (REQ-015).
//
// `ags-bar` v0.6.43 emits the full panel inventory as data: every settings page
// and popup is a `DesktopPanelDefinition` naming the control that opens it
// (`trigger.nodeId`), the panel that owns it (`parent`) and whether it replaces
// its owner's content or floats over it (`role`). The workbench renders the
// inventory inert through the platform kit; this module owns ONLY the open/close
// state so that behaviour is testable without GTK.
//
// Rules (all read from the descriptor, none invented):
//   - clicking a trigger opens its panel; clicking it again closes the panel and
//     anything opened from it;
//   - opening a panel opens its declared ancestor chain (root -> panel);
//   - a `page` replaces its owner (`visiblePanels` drops the owner and above);
//   - a `popover` floats over its owner, so both stay visible;
//   - back closes one step, click-away/Esc close the whole stack;
//   - a panel whose own `visibleWhen` is false cannot open.
//
// Pure: no gi://*, no ags/* imports, so plain node runs it.

import {
  isDesktopItemVisible,
  type DesktopBarDescriptor,
  type DesktopPanelControl,
  type DesktopPanelDefinition,
  type DesktopPanelElement,
  type DesktopState,
} from "ags-platform/kit/desktop/descriptor";

/** One open chain, root first (the top is the panel last opened). */
export type PanelStack = readonly string[];

export interface PanelIndex {
  readonly panels: readonly DesktopPanelDefinition[];
  readonly byId: ReadonlyMap<string, DesktopPanelDefinition>;
  /** Rendered control node id -> the panel it opens. */
  readonly byTrigger: ReadonlyMap<string, string>;
  /** Panel id -> the rendered control node id that opens it. */
  readonly triggerForPanel: ReadonlyMap<string, string>;
  /** Declared triggers that name no rendered bar item or panel control. */
  readonly unresolved: ReadonlyArray<{ readonly panelId: string; readonly triggerNodeId: string }>;
}

/** Every rendered node id a trigger may name: bar items and panel controls. */
export function panelControlNodeIds(
  descriptor: Pick<DesktopBarDescriptor, "sections" | "panels">,
): Set<string> {
  const ids = new Set<string>();
  for (const section of ["start", "center", "end"] as const) {
    for (const item of descriptor.sections[section]) ids.add(item.id);
  }
  for (const panel of descriptor.panels ?? []) {
    ids.add(`${panel.id}:header`);
    const controls: DesktopPanelControl[] = [
      ...(panel.header?.control === undefined ? [] : [panel.header.control]),
      ...(panel.header?.controls ?? []),
    ];
    for (const control of controls) ids.add(control.id);
    for (const section of panel.sections) {
      ids.add(section.id);
      for (const element of section.elements) elementNodeIds(element, ids);
    }
    for (const element of panel.footer ?? []) elementNodeIds(element, ids);
  }
  return ids;
}

function elementNodeIds(element: DesktopPanelElement, out: Set<string>): void {
  out.add(element.id);
  if (element.kind === "disclosure") {
    for (const child of element.elements) elementNodeIds(child, out);
  }
}

/**
 * Resolve every panel's trigger against the rendered node ids. The descriptor
 * adapter already renamed a trigger-named bar item to the trigger id, so this
 * is an exact lookup; anything that does not resolve is reported, never
 * silently attached to a different control.
 */
export function indexPanels(
  descriptor: Pick<DesktopBarDescriptor, "sections" | "panels">,
): PanelIndex {
  const panels = descriptor.panels ?? [];
  const byId = new Map(panels.map((panel) => [panel.id, panel]));
  const byTrigger = new Map<string, string>();
  const triggerForPanel = new Map<string, string>();
  const unresolved: Array<{ panelId: string; triggerNodeId: string }> = [];
  const nodeIds = panelControlNodeIds(descriptor);

  for (const panel of panels) {
    const trigger = panel.trigger?.nodeId;
    if (trigger === undefined) continue;
    if (!nodeIds.has(trigger)) {
      unresolved.push({ panelId: panel.id, triggerNodeId: trigger });
      continue;
    }
    if (!byTrigger.has(trigger)) byTrigger.set(trigger, panel.id);
    triggerForPanel.set(panel.id, trigger);
  }

  return { panels, byId, byTrigger, triggerForPanel, unresolved };
}

/** The root -> panel ancestor chain (cycle-safe). */
export function panelChain(index: PanelIndex, panelId: string): PanelStack {
  const panel = index.byId.get(panelId);
  if (panel === undefined) return [];
  const chain = [panel.id];
  const seen = new Set(chain);
  let current = panel;
  while (current.parent !== undefined) {
    const parent = index.byId.get(current.parent);
    if (parent === undefined || seen.has(parent.id)) break;
    seen.add(parent.id);
    chain.unshift(parent.id);
    current = parent;
  }
  return chain;
}

/**
 * Open a panel: its declared ancestor chain becomes the stack. Opening a panel
 * that is already open closes it (and everything opened from it), which is the
 * trigger's toggle behaviour in the real bar.
 */
export function openPanel(index: PanelIndex, stack: PanelStack, panelId: string): PanelStack {
  if (!index.byId.has(panelId)) return stack;
  const at = stack.indexOf(panelId);
  if (at >= 0) return stack.slice(0, at);
  return panelChain(index, panelId);
}

/** Back / Esc from one panel: drop it and its descendants. */
export function closePanel(stack: PanelStack, panelId: string): PanelStack {
  const at = stack.indexOf(panelId);
  return at < 0 ? stack : stack.slice(0, at);
}

/** Click-away / Esc: close the whole stack. */
export function closeAll(): PanelStack {
  return [];
}

/** One step back (a page's header back affordance, or Esc on a sub-panel). */
export function back(index: PanelIndex, stack: PanelStack): PanelStack {
  const top = stack[stack.length - 1];
  if (top === undefined) return stack;
  const panel = index.byId.get(top);
  if (panel?.role === "page" && panel.parent !== undefined) return closePanel(stack, top);
  return stack.slice(0, -1);
}

/**
 * The panels that are actually on screen. A `page` replaces its owner, so the
 * owner (and anything above it in the chain) is dropped; every other role
 * stacks over its owner.
 */
export function visiblePanels(index: PanelIndex, stack: PanelStack): readonly string[] {
  let first = 0;
  for (let position = 0; position < stack.length; position += 1) {
    if (index.byId.get(stack[position])?.role === "page") first = position;
  }
  return stack.slice(first);
}

/** The control ids whose panel is open (the bar's open-state affordance). */
export function openTriggerIds(index: PanelIndex, stack: PanelStack): Set<string> {
  const ids = new Set<string>();
  for (const panelId of stack) {
    const trigger = index.triggerForPanel.get(panelId);
    if (trigger !== undefined) ids.add(trigger);
  }
  return ids;
}

/**
 * The descriptor state with the inventory's open flags resolved from the
 * workbench's stack (never from the bar's last snapshot, which describes the
 * live desktop, not the mirror).
 */
export function panelState(
  descriptor: Pick<DesktopBarDescriptor, "panels" | "state">,
  stack: PanelStack,
): DesktopState {
  const state: Record<string, string | number | boolean> = { ...(descriptor.state ?? {}) };
  for (const panel of descriptor.panels ?? []) {
    const key = panel.trigger?.openStateKey;
    if (key !== undefined) state[key] = false;
  }
  for (const panelId of stack) {
    const panel = (descriptor.panels ?? []).find((entry) => entry.id === panelId);
    const key = panel?.trigger?.openStateKey;
    if (key !== undefined) state[key] = true;
  }
  return state;
}

/** Whether a panel and its declared ancestors can be visible in this state. */
export function canOpenPanel(
  index: PanelIndex,
  descriptor: Pick<DesktopBarDescriptor, "panels" | "state">,
  panelId: string,
): boolean {
  const chain = panelChain(index, panelId);
  if (chain.length === 0) return false;
  const state = panelState(descriptor, chain);
  return chain.every((id) => {
    const panel = index.byId.get(id);
    return panel !== undefined && isDesktopItemVisible(panel, state);
  });
}
