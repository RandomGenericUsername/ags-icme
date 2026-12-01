// The workbench screen: canvas + footer + changes drawer + the slot popover.
//
// One screen, two overlays, one footer (DESIGN §3). The engine owns every
// state transition; this file only renders and routes user actions. Save is
// the only write: it calls the GJS executor, then the existing
// `icme.saved` -> regenerate -> refresh loop.

import { Gtk } from "ags/gtk4";
import Gio from "gi://Gio?version=2.0";
import GLib from "gi://GLib?version=2.0";
import Pango from "gi://Pango?version=1.0";
import { createEffect, type Accessor } from "ags";
import type { RoleMap } from "../../lib/palette.ts";
import type { EditorInputs } from "../../lib/inputs.ts";
import type { MappingShow } from "../../lib/itr.ts";
import { Workbench, artFromShow, buildCorpus } from "../../lib/workbench/engine.ts";
import type { CallSite } from "../../lib/workbench/layout.ts";
import type { DesktopBarDescriptor } from "ags-platform/kit/desktop/descriptor";
import {
  MISSING_DESCRIPTOR_NOTICE,
  assertDesktopDescriptor,
  barLayoutPath,
  descriptorNotice,
  desktopFromBarLayout,
  parseBarLayout,
  slotsFromBarLayout,
  type BarLayoutDescriptor,
} from "../../lib/workbench/descriptor.ts";
import { readManifestRows } from "../../lib/workbench/manifest-read.ts";
import type { ZoomMode } from "../../lib/workbench/layout.ts";
import { Canvas } from "./Canvas.ts";
import { Popover } from "./Popover.ts";
import { createWorkbenchWriter } from "./save-gio.ts";

export interface WorkbenchProps {
  palette: Accessor<RoleMap>;
  inputs: Accessor<EditorInputs>;
  /** The loaded `itr mapping show` payload: art, merged pins and the palette. */
  show: Accessor<MappingShow | null>;
  /** A load/refresh message for the footer; null hides it. */
  notice: () => string | null;
  /** The appearance refresh defers while a save is in flight. */
  onBusy(busy: boolean): void;
  /** Save succeeded: run the existing regenerate/refresh loop. */
  onSaved(): void;
  /**
   * The window owns the one Esc controller: it asks the canvas first, so Esc
   * closes an open panel stack before it hides the window.
   */
  registerEscape?(handler: () => boolean): void;
}

/** Read the manifest text (structure only; YAML writing stays in itr). */
function manifestText(path: string): string | null {
  try {
    const [ok, bytes] = GLib.file_get_contents(path);
    return ok ? new TextDecoder().decode(bytes) : null;
  } catch {
    return null;
  }
}

function wallpaperPath(): string | null {
  const path = GLib.build_filenamev([
    GLib.get_user_state_dir(),
    "dotfiles",
    "current",
    "wallpaper.png",
  ]);
  return GLib.file_test(path, GLib.FileTest.EXISTS) ? path : null;
}

/** The bar's artifact path: `$XDG_STATE_HOME/ags/bar-layout.json` (REQ-014). */
function layoutDescriptorPath(): string {
  return barLayoutPath(GLib.get_user_state_dir());
}

interface WorkbenchDesktop {
  /** The adapted platform descriptor; null when the artifact is unusable. */
  desktop: DesktopBarDescriptor | null;
  /** The descriptor's call sites, or none when there is no usable artifact. */
  layout: readonly CallSite[];
  /** The honest notice shown instead of a layout; null on success. */
  notice: string | null;
  /** The emitted artifact, kept for node-kind queries and evidence. */
  emitted: BarLayoutDescriptor | null;
}

/**
 * Read and adapt the bar's emitted descriptor. There is NO fallback table: a
 * missing, unreadable or invalid artifact yields the honest notice and an empty
 * layout, so the canvas can never show a fake bar.
 */
function readWorkbenchDesktop(): WorkbenchDesktop {
  const path = layoutDescriptorPath();
  if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
    return { desktop: null, layout: [], notice: MISSING_DESCRIPTOR_NOTICE, emitted: null };
  }
  let text: string;
  try {
    const [ok, bytes] = GLib.file_get_contents(path);
    if (!ok) {
      return { desktop: null, layout: [], notice: descriptorNotice("unreadable"), emitted: null };
    }
    text = new TextDecoder().decode(bytes);
  } catch {
    return { desktop: null, layout: [], notice: descriptorNotice("unreadable"), emitted: null };
  }
  const parsed = parseBarLayout(text);
  if (!parsed.ok) {
    return {
      desktop: null,
      layout: [],
      notice: descriptorNotice("invalid", parsed.issues[0]),
      emitted: null,
    };
  }
  try {
    const adapted = desktopFromBarLayout(parsed.value);
    return {
      desktop: assertDesktopDescriptor(adapted.descriptor),
      layout: slotsFromBarLayout(parsed.value),
      notice: null,
      emitted: parsed.value,
    };
  } catch (error) {
    return {
      desktop: null,
      layout: [],
      notice: descriptorNotice("invalid", error instanceof Error ? error.message : String(error)),
      emitted: null,
    };
  }
}

export function WorkbenchView(props: WorkbenchProps): Gtk.Widget {
  const barDesktop = readWorkbenchDesktop();
  const engine = new Workbench({
    palette: props.palette(),
    onBusy: props.onBusy,
    layout: barDesktop.layout,
  });
  const notice = new Gtk.Label({ css_classes: ["wb-notice"], xalign: 0, wrap: true, visible: false });
  let corpusError: string | null = null;
  let corpusTarget: string | null = null;

  const canvas = Canvas({
    engine,
    wallpaperPath: wallpaperPath(),
    desktop: barDesktop.desktop,
    notice: barDesktop.notice,
    onSlot: (slotId, anchor) => popover.open(slotId, anchor),
  });
  props.registerEscape?.(() => canvas.escape());

  if (barDesktop.notice !== null) {
    // The notice is the canvas's content; the footer still reports state, but
    // nothing on the canvas pretends to be a bar.
    console.warn(`ags-icme: ${barDesktop.notice} (${layoutDescriptorPath()})`);
  }

  const popover = Popover({
    engine,
    onChanged: () => refreshAll(),
    onToast: (message) => showToast(message),
    pickSvgFiles,
  });

  // ---- footer -------------------------------------------------------------
  const footer = new Gtk.Box({ spacing: 13, css_classes: ["wb-foot"] });
  footer.append(new Gtk.Label({ label: "Icon Workbench", css_classes: ["wb-brand"] }));
  footer.append(
    new Gtk.Label({
      label: "schema_major 2 - live palette",
      css_classes: ["wb-meta"],
      // The footer stays within the 1280 dashboard default: the long status
      // text must ellipsize rather than widen the layer-shell window beyond
      // the screen (BUG-004).
      ellipsize: Pango.EllipsizeMode.END,
      max_width_chars: 28,
    }),
  );
  const stagedLabel = new Gtk.Label({
    label: "",
    css_classes: ["wb-chg"],
    ellipsize: Pango.EllipsizeMode.END,
    max_width_chars: 32,
  });
  footer.append(stagedLabel);
  const reviewButton = new Gtk.Button({ label: "review changes", css_classes: ["wb-link"] });
  footer.append(reviewButton);
  const spacer = new Gtk.Box({ hexpand: true });
  footer.append(spacer);

  const zoomBox = new Gtk.Box({ css_classes: ["wb-zseg"] });
  const zoomButtons = new Map<ZoomMode, Gtk.Button>();
  for (const entry of engine.footer().zoomModes) {
    const button = new Gtk.Button({ label: entry.label, css_classes: ["wb-zbtn"] });
    button.connect("clicked", () => {
      engine.setZoom(entry.mode);
      canvas.setZoom(entry.mode);
      syncFooter();
    });
    zoomBox.append(button);
    zoomButtons.set(entry.mode, button);
  }
  footer.append(zoomBox);

  const discardButton = new Gtk.Button({ label: "Discard", css_classes: ["wb-ghost"] });
  discardButton.connect("clicked", () => {
    engine.discard();
    popover.close();
    refreshAll();
    showToast("staging discarded - the desktop never changed");
  });
  footer.append(discardButton);
  const saveButton = new Gtk.Button({ label: "Save & regenerate", css_classes: ["wb-savebtn"] });
  saveButton.connect("clicked", () => void save());
  footer.append(saveButton);

  // ---- the changes drawer (overlay B) ------------------------------------
  const drawer = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-drawer"], visible: false });
  drawer.append(new Gtk.Label({ label: "STAGED CHANGES - EXACTLY WHAT GETS WRITTEN ON SAVE", css_classes: ["wb-drawer-title"] }));
  const columns = new Gtk.Box({ spacing: 16, css_classes: ["wb-drawer-cols"] });
  const sentences = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4, css_classes: ["wb-sentences"] });
  sentences.set_hexpand(true);
  const diff = new Gtk.Label({ css_classes: ["wb-diff"], selectable: true, xalign: 0, wrap: true });
  const diffScroll = new Gtk.ScrolledWindow({
    hscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
    vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
    min_content_height: 90,
    max_content_height: 190,
    hexpand: true,
  });
  diffScroll.set_child(diff);
  columns.append(sentences);
  columns.append(diffScroll);
  drawer.append(columns);
  const status = new Gtk.Label({ label: "", css_classes: ["wb-status"], xalign: 0, wrap: true });
  drawer.append(status);
  drawer.append(
    new Gtk.Label({
      label:
        "Corpus promotion stays a deliberate git step (commit + tag, then the pin bump) - " +
        "this tool never writes a pin or a tag.",
      css_classes: ["wb-promo"],
      xalign: 0,
      wrap: true,
    }),
  );

  reviewButton.connect("clicked", () => {
    drawer.set_visible(!drawer.get_visible());
    refreshDrawer();
  });

  // ---- toast --------------------------------------------------------------
  const toastLabel = new Gtk.Label({ label: "", css_classes: ["wb-toastlabel"], wrap: true });
  const toast = new Gtk.Revealer({ transition_type: Gtk.RevealerTransitionType.CROSSFADE, reveal_child: false });
  toast.set_child(toastLabel);
  toast.set_halign(Gtk.Align.END);
  toast.set_valign(Gtk.Align.START);
  toast.set_margin_top(56);
  toast.set_margin_end(16);
  let toastSource = 0;
  function showToast(message: string): void {
    toastLabel.set_label(message);
    toast.set_reveal_child(true);
    if (toastSource !== 0) GLib.source_remove(toastSource);
    toastSource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2600, () => {
      toast.set_reveal_child(false);
      toastSource = 0;
      return GLib.SOURCE_REMOVE;
    });
  }

  // ---- corpus -------------------------------------------------------------
  // Structure comes from the authoring checkout's icons.yaml (surface, serves,
  // the styles axis and the fixed state table); art, merged pins and the
  // palette come from the pinned itr `mapping show`. A reload keeps the
  // declared call-site layout and replaces every group the canvas resolves.
  function loadCorpus(): void {
    const loaded = props.show();
    const current = props.inputs();
    // A different edit target is a different checkout: staged rows must never
    // travel to it (the save writes the CURRENT `inputs()`).
    if (corpusTarget !== null && corpusTarget !== current.iconsYaml && engine.stagedCount() > 0) {
      engine.discard();
      showToast("target changed - staging discarded (it belonged to the previous checkout)");
    }
    corpusTarget = current.iconsYaml;
    try {
      const text = manifestText(current.iconsYaml);
      if (text === null) throw new Error(`cannot read ${current.iconsYaml}`);
      // Structure is the manifest, art is the CLI's payload: load the groups
      // now (even while the show is still in flight) so a call site never
      // reports "no group" just because the subprocess has not answered yet.
      const rows = readManifestRows(text);
      const art = loaded ? artFromShow(loaded) : {};
      engine.setCorpus(buildCorpus(rows, art));
      corpusError = null;
    } catch (error) {
      corpusError = `corpus failed to load: ${String(error)}`;
      showToast(corpusError);
    }
    notice.set_label(corpusError ?? props.notice() ?? "");
    notice.set_visible(corpusError !== null || props.notice() !== null);
    refreshAll();
  }

  // ---- state sync ---------------------------------------------------------
  function syncFooter(): void {
    const model = engine.footer();
    stagedLabel.set_label(model.text);
    saveButton.set_sensitive(model.saveEnabled);
    discardButton.set_sensitive(model.discardEnabled);
    for (const [mode, button] of zoomButtons) {
      if (mode === engine.zoomMode()) button.add_css_class("wb-sel");
      else button.remove_css_class("wb-sel");
    }
  }

  function refreshDrawer(): void {
    for (let child = sentences.get_first_child(); child; ) {
      const next = child.get_next_sibling();
      sentences.remove(child);
      child = next;
    }
    const model = engine.drawer();
    if (model.sentences.length === 0) {
      sentences.append(new Gtk.Label({ label: "nothing staged", css_classes: ["wb-hint"], xalign: 0 }));
    }
    for (const op of model.sentences) {
      const sign = op.kind === "delete" ? "- " : "+ ";
      sentences.append(
        new Gtk.Label({
          label: sign + op.sentence,
          css_classes: ["wb-sent"],
          xalign: 0,
          wrap: true,
        }),
      );
    }
    diff.set_label(model.yaml);
  }

  function refreshAll(): void {
    canvas.repaint();
    syncFooter();
    refreshDrawer();
    if (popover.widget.get_visible()) popover.rerender();
  }

  // ---- save ---------------------------------------------------------------
  async function save(): Promise<void> {
    const current = props.inputs();
    const result = await engine.save(
      createWorkbenchWriter({ iconsYaml: current.iconsYaml, templateDir: current.templateRoot }),
    );
    drawer.set_visible(true);
    refreshDrawer();
    refreshAll();
    if (result.ok) {
      status.set_label(`done - ${result.pipeline.join(" -> ")} - the desktop now runs your icons`);
      showToast("saved -> runtime regenerated -> apps refreshed (the canvas was already the render)");
      props.onSaved();
    } else {
      status.set_label(`save failed: ${result.error ?? "unknown error"}`);
      showToast("save failed - staging is intact");
    }
  }

  // ---- file picking (drop/paste) ------------------------------------------
  async function pickSvgFiles(): Promise<string[]> {
    const dialog = new Gtk.FileDialog({ title: "Pick SVG files" });
    const model = await dialog.open_multiple(null, null);
    const texts: string[] = [];
    for (let index = 0; index < model.get_n_items(); index += 1) {
      const file = model.get_item(index) as Gio.File;
      const path = file.get_path();
      if (path === null) continue;
      const [ok, bytes] = GLib.file_get_contents(path);
      if (ok) texts.push(new TextDecoder().decode(bytes));
    }
    return texts;
  }

  // a palette change (the appearance plane) repaints without losing staging
  // The corpus effect is registered FIRST: canvas paint must never run before
  // the structural corpus exists (a paint-time throw used to abort the mount
  // queue and leave the workbench with an empty corpus forever).
  createEffect(() => {
    props.show();
    props.inputs().iconsYaml;
    loadCorpus();
  });
  createEffect(() => {
    engine.setPalette(props.palette());
    canvas.repaint();
    if (popover.widget.get_visible()) popover.rerender();
  });
  createEffect(() => {
    const message = props.notice();
    notice.set_label(corpusError ?? message ?? "");
    notice.set_visible(corpusError !== null || message !== null);
  });

  const root = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-root"] });
  const body = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, vexpand: true });
  body.append(canvas.widget);
  body.append(notice);
  const overlay = new Gtk.Overlay({ vexpand: true });
  overlay.set_child(body);
  overlay.add_overlay(toast);
  root.append(overlay);
  root.append(drawer);
  root.append(footer);

  loadCorpus();
  syncFooter();
  refreshDrawer();
  return root;
}
