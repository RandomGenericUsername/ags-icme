// The canvas: the real desktop mirror, driven by the bar's emitted descriptor.
//
// REQ-014 replaced the demo layout with the shared platform desktop kit:
// `ags-bar` writes `$XDG_STATE_HOME/ags/bar-layout.json`, `Workbench.ts` adapts
// it to the platform `DesktopBarDescriptor`, and this file mounts the ONE kit
// renderer (`renderDesktopBar` + `DesktopNodeView`). REQ-015 adds the panel
// inventory: every settings page and popup the bar can open is rendered by the
// SAME kit (`renderDesktopPanels`), inert, and the descriptor's own `trigger` /
// `parent` / `role` fields drive what opens, closes and stacks. The workbench
// owns no bar or panel widget markup.
//
// Interaction is deliberately narrow. The rendered tree is inert (no handlers,
// insensitive chrome); the workbench then attaches BY NODE ID:
//   - a slot node gets the slot controller: `(group, surface, stateKey)` ->
//     `engine.slotBytes` art, click -> the group-scoped popover. Secondary
//     click always opens the manager, so a control that also opens a panel
//     stays editable.
//   - a node a panel trigger names opens that panel (primary click); the panel
//     stack, its open state and its visibility live in `lib/workbench/panels.ts`.
//   - a page's header back control closes one step; click-away and Esc close.
// Zoom is explicit and labeled: the kit reads its sizes from descriptor
// metrics, so zooming re-renders a metric-scaled descriptor.
//
// A missing/unreadable descriptor renders a visible notice and nothing else:
// the canvas never falls back to a fake layout.

import { createRoot } from "ags";
import { Gtk } from "ags/gtk4";
import GLib from "gi://GLib?version=2.0";
import {
  desktopMetrics,
  type DesktopBarDescriptor,
  type DesktopMetrics,
} from "ags-platform/kit/desktop/descriptor";
import { renderDesktopBar, type DesktopNode } from "ags-platform/kit/desktop/views";
import {
  renderDesktopPanels,
  type DesktopPanelRender,
} from "ags-platform/kit/desktop/panels";
import { DesktopNodeView } from "ags-platform/kit/desktop/render";
import { Workbench } from "../../lib/workbench/engine.ts";
import {
  CHROME,
  SCENE,
  zoomScale,
  type Slot,
  type ZoomMode,
} from "../../lib/workbench/layout.ts";
import {
  NODE_MARKER_PREFIX,
  PANEL_OPENER_KIND,
  markNodeIds,
  scaleDesktopDescriptor,
} from "../../lib/workbench/descriptor.ts";
import {
  back as backStack,
  canOpenPanel,
  closeAll,
  closePanel,
  indexPanels,
  openPanel,
  openTriggerIds,
  visiblePanels,
  type PanelIndex,
  type PanelStack,
} from "../../lib/workbench/panels.ts";
import { slotIconSourceAt } from "./icon-source.ts";

export interface CanvasProps {
  engine: Workbench;
  wallpaperPath: string | null;
  /** The adapted platform descriptor, or null when the bar artifact is unusable. */
  desktop: DesktopBarDescriptor | null;
  /** The honest notice to show instead of a layout when `desktop` is null. */
  notice: string | null;
  onSlot(slotId: string, anchor: Gtk.Widget): void;
}

export interface CanvasView {
  widget: Gtk.Widget;
  repaint(): void;
  setZoom(mode: ZoomMode): void;
  scale(): number;
  /** Esc: close the open panel stack (or the v1 panel); false when nothing is open. */
  escape(): boolean;
}

interface MountedPanel {
  readonly id: string;
  /** The positioned clip frame: it caps the panel at the descriptor width. */
  readonly widget: Gtk.Widget;
}

interface Mounted {
  bar: Gtk.Widget;
  /** The v1 connectivity panel; null once the inventory renders instead. */
  panel: Gtk.Widget | null;
  panels: Map<string, MountedPanel>;
  metrics: DesktopMetrics;
  nodes: Map<string, Gtk.Widget>;
  /** The v1 panel opener; only used without a panel inventory. */
  opener: Gtk.Widget | null;
  /** Tear down the kit tree's reactive effects (gnim root scope). */
  dispose: () => void;
}

interface PlacedPanel {
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

/** Render one kit node through the platform's single host adapter. */
function viewWidget(node: DesktopNode): Gtk.Widget {
  return DesktopNodeView({ node }) as unknown as Gtk.Widget;
}

/**
 * Find the marked widgets in a rendered kit subtree. Every node id was turned
 * into a `wb-node-<id>` class by `markNodeIds`, so the lookup is by identity,
 * not by container child order (the centerbox's internal order is GTK's).
 */
function collectMarked(root: Gtk.Widget, out: Map<string, Gtk.Widget>): void {
  for (const className of root.get_css_classes()) {
    if (!className.startsWith(NODE_MARKER_PREFIX)) continue;
    out.set(className.slice(NODE_MARKER_PREFIX.length), root);
  }
  for (let child = root.get_first_child(); child !== null; child = child.get_next_sibling()) {
    collectMarked(child, out);
  }
}

function markedWidget(nodes: Map<string, Gtk.Widget>, id: string): Gtk.Widget | null {
  // A capability tile's clickable body is the kit's `${id}:open` button (the
  // power glyph beside it is the tile's own icon slot). A plain trigger is its
  // own node.
  const open = nodes.get(`${id}:open`);
  if (open instanceof Gtk.Button) return open;
  return nodes.get(id) ?? null;
}

export function Canvas(props: CanvasProps): CanvasView {
  const { engine, desktop } = props;
  let mode: ZoomMode = "fit";
  // 0 means "not laid out yet": the window's default 1280x800 must win until
  // the canvas has a real allocation (BUG-004). Mounting at scale 1 before the
  // map requests the full 1920x1080 scene, which grows the layer-shell window
  // to 1920x1125 and pushes the footer off-screen.
  let currentScale = 0;
  let dirty = true;

  const overlay = new Gtk.Overlay({
    css_classes: ["wb-stage"],
    hexpand: true,
    vexpand: true,
    overflow: Gtk.Overflow.HIDDEN,
  });

  if (desktop === null) {
    // Honest absence: a visible notice, no demo bar, no fake panel.
    const host = new Gtk.Box({
      css_classes: ["wb-missing-host"],
      halign: Gtk.Align.FILL,
      valign: Gtk.Align.FILL,
      hexpand: true,
      vexpand: true,
    });
    host.append(
      new Gtk.Label({
        label: props.notice ?? "bar layout descriptor not found - start the bar",
        css_classes: ["wb-missing"],
        wrap: true,
        justify: Gtk.Justification.CENTER,
        xalign: 0.5,
        halign: Gtk.Align.CENTER,
        valign: Gtk.Align.CENTER,
        hexpand: true,
        vexpand: true,
      }),
    );
    overlay.set_child(host);
    return {
      widget: overlay,
      repaint() {},
      setZoom() {},
      scale: () => 1,
      escape: () => false,
    };
  }

  const barDescriptor: DesktopBarDescriptor = desktop;
  const index: PanelIndex = indexPanels(barDescriptor);
  const hasInventory = index.panels.length > 0;
  for (const unresolved of index.unresolved) {
    // A panel whose trigger names no rendered control is reported, not guessed.
    console.warn(
      `ags-icme: panel ${unresolved.panelId} trigger "${unresolved.triggerNodeId}" names no bar/panel control`,
    );
  }
  // The workbench's own open state; the descriptor's snapshot describes the
  // live desktop, not the mirror.
  let stack: PanelStack = [];
  let mounted: Mounted | null = null;

  const scene = new Gtk.Fixed();
  overlay.set_child(scene);

  // The stage is a viewport, not a size source: a fit-scale panel keeps CSS
  // font sizes, so its natural width can exceed its scaled descriptor width.
  // The viewport stops that content from growing the layer-shell window (the
  // BUG-004 class) while the scene itself stays at the computed scale.
  const viewport = new Gtk.ScrolledWindow({
    hscrollbar_policy: Gtk.PolicyType.NEVER,
    vscrollbar_policy: Gtk.PolicyType.NEVER,
    propagate_natural_width: false,
    propagate_natural_height: false,
    hexpand: true,
    vexpand: true,
    css_classes: ["wb-viewport"],
  });
  viewport.set_child(overlay);

  // ---- the live wallpaper band (fallback gradient when the artifact is absent)
  const wallpaperHost = new Gtk.Box({
    css_classes: ["wb-wallpaper"],
    overflow: Gtk.Overflow.HIDDEN,
  });
  if (props.wallpaperPath !== null) {
    const picture = new Gtk.Picture({
      content_fit: Gtk.ContentFit.COVER,
      hexpand: true,
      vexpand: true,
      can_shrink: true,
    });
    picture.set_filename(props.wallpaperPath);
    wallpaperHost.append(picture);
  }
  scene.put(wallpaperHost, 0, 0);

  const openerId =
    [...barDescriptor.sections.start, ...barDescriptor.sections.center, ...barDescriptor.sections.end].find(
      (item) => item.kind === PANEL_OPENER_KIND,
    )?.id ?? null;

  // Click-away: the desktop behind the panels dismisses the open stack.
  const away = new Gtk.GestureClick();
  away.set_button(1);
  wallpaperHost.add_controller(away);
  away.connect("pressed", () => {
    if (stack.length === 0) return;
    stack = closeAll();
    syncPanels();
  });

  // Esc is routed by the window (EditorWindow owns the one key controller):
  // the workbench's handler closes the open panel stack first and only then
  // lets the window hide.
  function escape(): boolean {
    if (stack.length > 0) {
      stack = closeAll();
      syncPanels();
      return true;
    }
    if (hasInventory === false && engine.panelVisible()) {
      engine.setPanelOpen(false);
      syncPanels();
      return true;
    }
    return false;
  }

  function openTrigger(triggerNodeId: string): void {
    const panelId = index.byTrigger.get(triggerNodeId);
    if (panelId === undefined) return;
    if (stack.includes(panelId)) {
      stack = openPanel(index, stack, panelId);
    } else if (canOpenPanel(index, barDescriptor, panelId)) {
      stack = openPanel(index, stack, panelId);
    } else {
      console.warn(`ags-icme: panel ${panelId} is not visible in this descriptor state`);
      return;
    }
    syncPanels();
  }

  function goBack(panelId: string): void {
    stack = index.byId.get(panelId)?.role === "page"
      ? backStack(index, stack)
      : closePanel(stack, panelId);
    syncPanels();
  }

  function syncPanels(): void {
    if (mounted === null) return;
    const visible = new Set(visiblePanels(index, stack));
    for (const [id, panel] of mounted.panels) panel.widget.set_visible(visible.has(id));
    const open = openTriggerIds(index, stack);
    for (const nodeId of index.byTrigger.keys()) {
      const widget = markedWidget(mounted.nodes, nodeId);
      if (widget === null) continue;
      if (open.has(nodeId)) widget.add_css_class("settings-open");
      else widget.remove_css_class("settings-open");
    }
    // The v1 connectivity panel (descriptor without an inventory) is unchanged.
    if (mounted.panel !== null) mounted.panel.set_visible(engine.panelVisible());
    if (mounted.opener !== null) {
      if (engine.panelVisible()) mounted.opener.add_css_class("settings-open");
      else mounted.opener.remove_css_class("settings-open");
    }
    applyGeometry();
  }

  function toggleLegacyPanel(): void {
    engine.togglePanel();
    syncPanels();
  }

  /**
   * Attach the slot controller to one rendered slot widget. The primary action
   * is the descriptor's: a node a panel trigger names opens that panel; the v1
   * panel opener toggles the connectivity panel; any other slot opens its
   * manager. Secondary click always opens the manager so every icon slot stays
   * manageable.
   */
  function attachSlot(widget: Gtk.Widget, slot: Slot, marker: string): void {
    const trigger = index.byTrigger.get(marker);
    const legacyOpener = !hasInventory && marker === openerId;
    const activate = (): void => {
      if (trigger !== undefined) openTrigger(marker);
      else if (legacyOpener) toggleLegacyPanel();
      else props.onSlot(slot.id, widget);
    };
    widget.remove_css_class("is-inert");
    widget.set_sensitive(true);
    widget.add_css_class("wb-slot");
    if (engine.ops().some((op) => op.group === slot.group)) widget.add_css_class("wb-staged");
    if (widget instanceof Gtk.Button) {
      widget.connect("clicked", activate);
    } else {
      const click = new Gtk.GestureClick();
      click.set_button(1);
      widget.add_controller(click);
      click.connect("pressed", activate);
    }
    if (!legacyOpener) {
      const secondary = new Gtk.GestureClick();
      secondary.set_button(3);
      widget.add_controller(secondary);
      secondary.connect("pressed", () => props.onSlot(slot.id, widget));
    }
  }

  function mount(scale: number): void {
    if (mounted !== null) {
      scene.remove(mounted.bar);
      if (mounted.panel !== null) scene.remove(mounted.panel);
      for (const panel of mounted.panels.values()) scene.remove(panel.widget);
      mounted.dispose();
      mounted = null;
    }

    // Mount inside a gnim root: the kit's host adapter creates reactive
    // effects per node (the slot icon source accessors). Outside a root those
    // effects are never disposed and gnim warns on every remount (BUG-004).
    // The root also gives a remount a clean tear-down, so a repaint cannot
    // accumulate one effect set per frame.
    const next = createRoot((dispose) => {
      const scaled = scaleDesktopDescriptor(barDescriptor, scale);
      const icons = (group: string, surface: Slot["surface"], stateKey: string) =>
        slotIconSourceAt(engine, group, surface, stateKey);
      const view = renderDesktopBar(scaled, { icons, inert: true });
      const bar = viewWidget(markNodeIds(view.bar));
      const nodes = new Map<string, Gtk.Widget>();
      collectMarked(bar, nodes);

      // The legacy connectivity panel is the pre-inventory descriptor's only
      // panel; once the inventory exists it renders instead.
      const panel = hasInventory ? null : viewWidget(markNodeIds(view.panel));
      if (panel !== null) collectMarked(panel, nodes);

      const panels = new Map<string, MountedPanel>();
      const rendered: DesktopPanelRender[] = hasInventory
        ? renderDesktopPanels(scaled, { icons, inert: true })
        : [];
      for (const entry of rendered) {
        const definition = index.byId.get(entry.id);
        const surface = new Gtk.Box({
          orientation: Gtk.Orientation.VERTICAL,
          css_classes: [`${definition?.family ?? "settings"}-surface`],
        });
        // The kit's panel body sits inside the host's `${family}-surface` box;
        // the bar ships those surfaces in its own sheet. The workbench paints
        // the same host glass from the palette roles (never widget markup).
        if (definition?.class !== "settings-surface") surface.add_css_class("wb-host-surface");
        const body = viewWidget(markNodeIds(entry.node));
        collectMarked(body, nodes);
        surface.append(body);
        // The positioned host box. The scene viewport caps the window size; a
        // fit-scale panel keeps CSS font sizes, so its natural width can exceed
        // the scaled descriptor width and placement uses the allocated width.
        const frame = new Gtk.Box({
          orientation: Gtk.Orientation.VERTICAL,
          hexpand: false,
          vexpand: false,
        });
        frame.append(surface);
        // Hidden before it enters the scene: GTK measures visible fixed
        // children, and an unopened panel must never size the window.
        frame.set_visible(false);
        panels.set(entry.id, { id: entry.id, widget: frame });
      }

      // The kit's inert shell dims the whole subtree; the workbench keeps the
      // chrome dimmed per node but the slots (and their shells) readable.
      for (const id of ["bar", "bar-start", "bar-center", "bar-end", barDescriptor.panel.id]) {
        nodes.get(id)?.remove_css_class("is-inert");
      }

      // The slot controller, attached by node id. There is no slot-id special
      // case: the descriptor's own trigger map is what opens a panel.
      const slotByMarker = new Map<string, { slot: Slot; marker: string }>();
      for (const slot of engine.slots) {
        slotByMarker.set(slot.marker ?? slot.id, { slot, marker: slot.marker ?? slot.id });
      }
      for (const [marker, widget] of nodes) {
        const entry = slotByMarker.get(marker);
        if (entry !== undefined) attachSlot(widget, entry.slot, marker);
      }

      // Panel-trigger controls that are not themselves slots: the settings
      // capability tiles (the tile body opens the page) and any other box.
      for (const [nodeId] of index.byTrigger) {
        if (slotByMarker.has(nodeId)) continue;
        const widget = markedWidget(nodes, nodeId);
        if (widget === null) continue;
        widget.remove_css_class("is-inert");
        widget.set_sensitive(true);
        if (widget instanceof Gtk.Button) {
          widget.connect("clicked", () => openTrigger(nodeId));
        } else {
          const click = new Gtk.GestureClick();
          click.set_button(1);
          widget.add_controller(click);
          click.connect("pressed", () => openTrigger(nodeId));
        }
      }

      // A page/popover's header back affordance closes one step.
      for (const panel of index.panels) {
        if (panel.header?.back !== true) continue;
        const back = nodes.get(`${panel.id}:header:back`);
        if (back === undefined) continue;
        back.remove_css_class("is-inert");
        back.set_sensitive(true);
        if (back instanceof Gtk.Button) {
          back.connect("clicked", () => goBack(panel.id));
        }
      }

      let nextOpener: Gtk.Widget | null = null;
      if (!hasInventory && openerId !== null) nextOpener = nodes.get(openerId) ?? null;

      return {
        bar,
        panel,
        panels,
        metrics: desktopMetrics(scaled),
        nodes,
        opener: nextOpener,
        dispose,
      };
    });

    scene.put(next.bar, 0, 0);
    if (next.panel !== null) scene.put(next.panel, 0, 0);
    for (const panel of next.panels.values()) scene.put(panel.widget, 0, 0);
    mounted = next;
    syncPanels();
  }

  function applyLayout(): void {
    const width = overlay.get_width();
    const height = overlay.get_height();
    if (width <= 0 || height <= 0) return;
    const nextScale = zoomScale(mode, width, height);
    // A resize that keeps the same fit scale does not need a remount; the
    // geometry is already correct. A dirty repaint always remounts.
    if (!dirty && mounted !== null && nextScale === currentScale) return;
    dirty = false;
    currentScale = nextScale;
    mount(currentScale);
    applyGeometry();
  }

  /** Position one panel under its trigger, or over/at its declared parent. */
  function placePanel(
    panelId: string,
    sceneWidth: number,
    sceneHeight: number,
    positions: Map<string, PlacedPanel>,
  ): PlacedPanel | null {
    if (mounted === null) return null;
    const entry = mounted.panels.get(panelId);
    const definition = index.byId.get(panelId);
    if (entry === undefined || definition === undefined) return null;
    const scale = currentScale;
    const requested = Math.max(1, Math.round((definition.width ?? CHROME.panelWidth) * scale));
    // At fit the CSS text does not scale with the geometry, so a panel can be
    // wider than its descriptor width. Place it with the allocated width and
    // right-align it under its trigger (the real popup's clamp near the bar
    // end): the whole panel stays inside the scene.
    const allocated = entry.widget.get_width();
    const width = Math.max(requested, allocated > 0 ? allocated : 0);
    const margin = Math.round(8 * scale);
    let x = 0;
    let y = Math.round(CHROME.panelTop * scale);

    if (definition.parent !== undefined) {
      const parent = positions.get(definition.parent) ?? null;
      if (parent !== null) {
        x = parent.x;
        y = parent.y;
        if (definition.role !== "page") {
          x += Math.round(18 * scale);
          y += Math.round(44 * scale);
        }
      }
    } else {
      const triggerId = index.triggerForPanel.get(panelId);
      const trigger = triggerId === undefined ? null : markedWidget(mounted.nodes, triggerId);
      const bounds = trigger === null ? null : trigger.compute_bounds(scene);
      if (bounds !== null && bounds[0]) {
        const rect = bounds[1];
        x = rect.get_x() + rect.get_width() - width;
        y = rect.get_y() + rect.get_height() + margin;
      } else {
        x = sceneWidth - width - Math.round(CHROME.panelRight * scale);
      }
    }

    const maxX = Math.max(margin, sceneWidth - width - margin);
    const maxY = Math.max(margin, sceneHeight - Math.round(120 * scale));
    const placed = {
      x: Math.min(Math.max(margin, Math.round(x)), maxX),
      y: Math.min(Math.max(Math.round(y), margin), maxY),
      width,
    };
    entry.widget.set_size_request(placed.width, -1);
    scene.move(entry.widget, placed.x, placed.y);
    positions.set(panelId, placed);
    return placed;
  }

  function applyGeometry(): void {
    if (mounted === null) return;
    const scale = currentScale;
    const sceneWidth = Math.round(SCENE.width * scale);
    const sceneHeight = Math.round(SCENE.height * scale);
    scene.set_size_request(sceneWidth, sceneHeight);
    wallpaperHost.set_size_request(sceneWidth, sceneHeight);

    const metrics = mounted.metrics;
    const inset = Math.round(12 * scale);
    mounted.bar.set_size_request(sceneWidth - inset * 2, metrics.barHeight);
    scene.move(mounted.bar, inset, 0);

    if (mounted.panel !== null) {
      mounted.panel.set_size_request(metrics.panelWidth, -1);
      scene.move(
        mounted.panel,
        sceneWidth - metrics.panelWidth - Math.round(CHROME.panelRight * scale),
        Math.round(CHROME.panelTop * scale),
      );
    }

    // Position the whole open chain (a hidden page still anchors its own
    // children to the owner's position).
    const positions = new Map<string, PlacedPanel>();
    for (const panelId of stack) placePanel(panelId, sceneWidth, sceneHeight, positions);
  }

  function repaint(): void {
    // The bytes changed (staged edit, style flip, corpus reload): rebuild the
    // kit tree so every slot paints the engine's current save-truth bytes.
    // Before the first map the overlay has no allocation; mounting now would
    // request the full scene and grow the layer-shell window (BUG-004), so the
    // mount waits for the map tick.
    dirty = true;
    if (overlay.get_width() > 0 && overlay.get_height() > 0) applyLayout();
  }

  // GTK4 exposes the allocation only through get_width()/get_height() (no
  // width/height property to notify on), so the scene follows a frame tick
  // while it is mapped and disarms when the window hides.
  let tickId = 0;
  function armTicks(): void {
    if (tickId !== 0) return;
    tickId = overlay.add_tick_callback(() => {
      const width = overlay.get_width();
      const height = overlay.get_height();
      if (width <= 0 || height <= 0) return GLib.SOURCE_CONTINUE;
      applyLayout();
      // A panel opened on a previous frame needs the allocation its trigger
      // only has after layout; re-place the open chain until it settles.
      if (stack.length > 0) applyGeometry();
      return GLib.SOURCE_CONTINUE;
    });
  }
  overlay.connect("map", armTicks);
  overlay.connect("unmap", () => {
    if (tickId !== 0) {
      // Tick callback ids belong to GTK, not GLib: passing one to
      // `GLib.source_remove` can cancel a recycled, unrelated source (BUG-002).
      overlay.remove_tick_callback(tickId);
      tickId = 0;
    }
  });

  return {
    widget: viewport,
    repaint,
    setZoom(next: ZoomMode) {
      mode = next;
      dirty = true;
      applyLayout();
    },
    scale: () => currentScale,
    escape,
  };
}
