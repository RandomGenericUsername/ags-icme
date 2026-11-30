// The canvas: a single-screen mirror of the live desktop at true sizes.
//
// Scene 1920x1080, a 48px transparent bar with 28px icons over the live
// wallpaper, and the 340px dark-glass panel with 44px rows and 20px icons.
// Every icon call site is a derived slot; only slots are interactive, the rest
// of the chrome is dimmed and inert.
//
// Zoom is explicit and labeled: fit / 1:1 / 2x inspection. At 1:1 and 2x the
// metrics are the literal spec pixels; fit scales the whole scene.

import { Gtk } from "ags/gtk4";
import GLib from "gi://GLib?version=2.0";
import { Workbench } from "../../lib/workbench/engine.ts";
import { CHROME, PANEL_ROWS, SCENE, zoomScale, type ZoomMode } from "../../lib/workbench/layout.ts";
import { fixedGlyphPicture, glyphPicture, iconPicture, GLYPHS } from "./glyph.ts";

export interface CanvasProps {
  engine: Workbench;
  wallpaperPath: string | null;
  onSlot(slotId: string, anchor: Gtk.Widget): void;
}

export interface CanvasView {
  widget: Gtk.Widget;
  repaint(): void;
  setZoom(mode: ZoomMode): void;
  scale(): number;
}

interface SlotBinding {
  host: Gtk.Widget;
  slotId: string;
  size: number;
  paint(): void;
}

export function Canvas(props: CanvasProps): CanvasView {
  const { engine } = props;
  let mode: ZoomMode = "fit";
  let currentScale = 1;

  const scene = new Gtk.Fixed();
  const overlay = new Gtk.Overlay({ css_classes: ["wb-stage"] });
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

  // ---- the bar
  const bar = new Gtk.Box({ css_classes: ["wb-bar"], spacing: 4 });
  const slots = engine.slots;
  const bindings: SlotBinding[] = [];
  const chevrons: Gtk.Picture[] = [];
  let panel: Gtk.Box | null = null;
  /** The connectivity panel is closed until the gear control is clicked. */
  function togglePanel(): void {
    if (panel === null) return;
    panel.set_visible(engine.togglePanel());
  }

  const inertText = new Gtk.Label({ label: "1  2  3  4", css_classes: ["wb-bar-text"] });
  inertText.set_margin_end(8);
  bar.append(inertText);
  const leftSpacer = new Gtk.Box({ hexpand: true });
  bar.append(leftSpacer);
  bar.append(new Gtk.Label({ label: "20:14", css_classes: ["wb-clock"] }));
  const rightSpacer = new Gtk.Box({ hexpand: true });
  bar.append(rightSpacer);

  for (const slot of slots.filter((entry) => entry.where === "bar slot")) {
    const button = new Gtk.Button({ css_classes: ["wb-spot"] });
    button.set_tooltip_text(`${slot.group} - ${slot.stateKey}`);
    // Every slot opens its CATEGORY MANAGER. There is no panel special case:
    // the panel belongs to the distinct gear control below (BUG-003).
    button.connect("clicked", () => props.onSlot(slot.id, button));
    bar.append(button);
    bindings.push({
      host: button,
      slotId: slot.id,
      size: CHROME.barIcon,
      paint() {
        button.set_child(iconPicture(engine.slotBytes(slot.id), Math.round(CHROME.barIcon * currentScale)));
        markStaged(button, slot.group);
      },
    });
  }

  // ---- the panel control: a distinct gear button, NOT a slot -------------
  const panelGlyph = glyphPicture(GLYPHS.gear(engine.inkFor("wallpaper")), 18, 18);
  const panelControl = new Gtk.Button({ css_classes: ["wb-panelctl"] });
  panelControl.set_child(panelGlyph);
  panelControl.set_tooltip_text("Show the connectivity panel");
  /** The control is the ONLY panel toggle and reads differently when open. */
  function syncPanelControl(): void {
    const open = engine.panelVisible();
    if (open) panelControl.add_css_class("wb-panelctl-on");
    else panelControl.remove_css_class("wb-panelctl-on");
    panelControl.set_tooltip_text(open ? "Hide the connectivity panel" : "Show the connectivity panel");
  }
  panelControl.connect("clicked", () => {
    togglePanel();
    syncPanelControl();
  });
  bar.append(panelControl);
  scene.put(bar, 0, 0);

  // ---- the open panel (closed by default; the gear control opens it)
  panel = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-panel"], spacing: 2 });
  panel.set_visible(engine.panelVisible());
  panel.append(new Gtk.Label({ label: "CONNECTIVITY", css_classes: ["wb-panel-title"] }));
  for (const row of PANEL_ROWS) {
    const slot = engine.slot(row.slotId);
    if (!slot) continue;
    const line = new Gtk.Button({ css_classes: ["wb-prow"] });
    line.connect("clicked", () => props.onSlot(row.slotId, line));
    const content = new Gtk.Box({ spacing: 12 });
    const glyphHost = new Gtk.Box({ css_classes: ["wb-prow-glyph"] });
    const textHost = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, hexpand: true });
    textHost.append(new Gtk.Label({ label: row.title, xalign: 0, css_classes: ["wb-prow-title"] }));
    textHost.append(new Gtk.Label({ label: row.sub, xalign: 0, css_classes: ["wb-prow-sub"] }));
    const chevron = fixedGlyphPicture(
      GLYPHS.chevron(),
      Math.round(CHROME.rowChevron * currentScale),
    );
    chevrons.push(chevron);
    content.append(glyphHost);
    content.append(textHost);
    content.append(chevron);
    line.set_child(content);
    panel.append(line);
    bindings.push({
      host: line,
      slotId: row.slotId,
      size: CHROME.panelIcon,
      paint() {
        const existing = glyphHost.get_first_child();
        if (existing) glyphHost.remove(existing);
        glyphHost.append(
          iconPicture(engine.slotBytes(row.slotId), Math.round(CHROME.panelIcon * currentScale)),
        );
        markStaged(line, slot.group);
      },
    });
  }
  scene.put(panel, SCENE.width - CHROME.panelWidth - CHROME.panelRight, CHROME.panelTop);
  syncPanelControl();

  function markStaged(host: Gtk.Widget, group: string): void {
    const staged = engine.ops().some((op) => op.group === group);
    if (staged) host.add_css_class("wb-staged");
    else host.remove_css_class("wb-staged");
  }

  function repaint(): void {
    for (const binding of bindings) binding.paint();
  }

  let lastWidth = 0;
  let lastHeight = 0;

  function applyLayout(): void {
    const width = overlay.get_width();
    const height = overlay.get_height();
    if (width <= 0 || height <= 0) return;
    lastWidth = width;
    lastHeight = height;
    currentScale = zoomScale(mode, width, height);
    const sceneWidth = Math.round(SCENE.width * currentScale);
    const sceneHeight = Math.round(SCENE.height * currentScale);
    scene.set_size_request(sceneWidth, sceneHeight);
    wallpaperHost.set_size_request(sceneWidth, sceneHeight);
    bar.set_size_request(sceneWidth, Math.round(CHROME.barHeight * currentScale));
    bar.set_margin_start(Math.round(12 * currentScale));
    bar.set_margin_end(Math.round(12 * currentScale));
    const gearPx = Math.round(18 * currentScale);
    panelGlyph.set_size_request(gearPx, gearPx);
    if (panel !== null) {
      panel.set_size_request(Math.round(CHROME.panelWidth * currentScale), -1);
      panel.set_margin_top(0);
      scene.move(
        panel,
        Math.round((SCENE.width - CHROME.panelWidth - CHROME.panelRight) * currentScale),
        Math.round(CHROME.panelTop * currentScale),
      );
    }
    for (const chevron of chevrons) {
      const px = Math.round(CHROME.rowChevron * currentScale);
      chevron.set_size_request(px, px);
    }
    // rows: 44px each, icons 20px - the binding paint() applies the icon size
    for (const binding of bindings) {
      if (binding.size === CHROME.panelIcon) {
        binding.host.set_size_request(-1, Math.round(CHROME.rowHeight * currentScale));
      }
    }
    repaint();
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
      if (width > 0 && height > 0 && (width !== lastWidth || height !== lastHeight)) {
        applyLayout();
      }
      return GLib.SOURCE_CONTINUE;
    });
  }
  overlay.connect("map", armTicks);
  overlay.connect("unmap", () => {
    if (tickId !== 0) {
      // Tick callback ids belong to Gtk, not GLib. GTK removes the tick source
      // on unmap, so the id is dead here; `GLib.source_remove(tickId)` would
      // target a recycled id and could remove an unrelated live source (in
      // practice the idle that flushes the `ags request` D-Bus reply, which
      // then hangs while GLib logs "Source ID N was not found"). Gtk's own
      // remover is the only safe cancel.
      overlay.remove_tick_callback(tickId);
      tickId = 0;
    }
  });

  return {
    widget: overlay,
    repaint,
    setZoom(next: ZoomMode) {
      mode = next;
      applyLayout();
    },
    scale: () => currentScale,
  };
}
