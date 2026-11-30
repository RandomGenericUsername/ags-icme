// The canvas: the real desktop mirror, driven by the bar's emitted descriptor.
//
// REQ-014 replaces the demo layout with the shared platform desktop kit:
// `ags-bar` writes `$XDG_STATE_HOME/ags/bar-layout.json`, `Workbench.ts` adapts
// it to the platform `DesktopBarDescriptor`, and this file mounts the ONE kit
// renderer (`renderDesktopBar` + `DesktopNodeView`). The workbench owns no bar
// or panel widget markup: the kit's classes and metrics are the mirror's.
//
// Interaction is deliberately narrow. The rendered tree is inert (no handlers,
// insensitive chrome); the slot controller is then attached BY NODE ID: every
// node whose id is an engine slot becomes sensitive and gets its click
// controller, mapping `(group, surface, stateKey)` to `engine.slotBytes` (art,
// through `slotIconSourceAt`) and the group-scoped popover (click). The one
// `panel-opener` node toggles the panel; the panel starts closed.
//
// Zoom is explicit and labeled: fit / 1:1 / 2x inspection. The kit reads its
// sizes from descriptor metrics, so zooming re-renders a metric-scaled
// descriptor instead of introducing a second widget path.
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
import { DesktopNodeView } from "ags-platform/kit/desktop/render";
import { Workbench } from "../../lib/workbench/engine.ts";
import { CHROME, SCENE, zoomScale, type ZoomMode } from "../../lib/workbench/layout.ts";
import {
  NODE_MARKER_PREFIX,
  PANEL_OPENER_KIND,
  markNodeIds,
  scaleDesktopDescriptor,
} from "../../lib/workbench/descriptor.ts";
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
}

interface Mounted {
  bar: Gtk.Widget;
  panel: Gtk.Widget;
  metrics: DesktopMetrics;
  nodes: Map<string, Gtk.Widget>;
  opener: Gtk.Widget | null;
  /** Tear down the kit tree's reactive effects (gnim root scope). */
  dispose: () => void;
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
    };
  }

  const barDescriptor: DesktopBarDescriptor = desktop;
  const scene = new Gtk.Fixed();
  overlay.set_child(scene);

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

  let mounted: Mounted | null = null;

  function syncPanel(): void {
    if (mounted === null) return;
    const open = engine.panelVisible();
    mounted.panel.set_visible(open);
    if (mounted.opener !== null) {
      if (open) mounted.opener.add_css_class("settings-open");
      else mounted.opener.remove_css_class("settings-open");
    }
  }

  function togglePanel(): void {
    engine.togglePanel();
    syncPanel();
  }

  function mount(scale: number): void {
    if (mounted !== null) {
      scene.remove(mounted.bar);
      scene.remove(mounted.panel);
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
      const view = renderDesktopBar(scaled, {
        icons: (group, surface, stateKey) => slotIconSourceAt(engine, group, surface, stateKey),
        inert: true,
      });
      const bar = viewWidget(markNodeIds(view.bar));
      const panel = viewWidget(markNodeIds(view.panel));
      const nodes = new Map<string, Gtk.Widget>();
      collectMarked(bar, nodes);
      collectMarked(panel, nodes);

      // The kit's inert shell dims the whole subtree; the workbench keeps the
      // chrome dimmed per node but the slots (and their shells) readable.
      for (const id of ["bar", "bar-start", "bar-center", "bar-end", barDescriptor.panel.id]) {
        nodes.get(id)?.remove_css_class("is-inert");
      }

      // The slot controller, attached by node id. There is no slot-id special
      // case: the descriptor's own `panel-opener` KIND is the only toggle.
      let nextOpener: Gtk.Widget | null = null;
      for (const [id, widget] of nodes) {
        const slot = engine.slot(id);
        if (slot === undefined) continue;
        widget.remove_css_class("is-inert");
        widget.set_sensitive(true);
        widget.add_css_class("wb-slot");
        const staged = engine.ops().some((op) => op.group === slot.group);
        if (staged) widget.add_css_class("wb-staged");
        const button = widget as Gtk.Button;
        if (id === openerId) {
          nextOpener = button;
          button.connect("clicked", () => togglePanel());
        } else {
          button.connect("clicked", () => props.onSlot(id, button));
        }
      }

      return {
        bar,
        panel,
        metrics: desktopMetrics(scaled),
        nodes,
        opener: nextOpener,
        dispose,
      };
    });

    scene.put(next.bar, 0, 0);
    scene.put(next.panel, 0, 0);
    mounted = next;
    syncPanel();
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

    mounted.panel.set_size_request(metrics.panelWidth, -1);
    scene.move(
      mounted.panel,
      sceneWidth - metrics.panelWidth - Math.round(CHROME.panelRight * scale),
      Math.round(CHROME.panelTop * scale),
    );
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
      if (width > 0 && height > 0) applyLayout();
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
    widget: overlay,
    repaint,
    setZoom(next: ZoomMode) {
      mode = next;
      dirty = true;
      applyLayout();
    },
    scale: () => currentScale,
  };
}
