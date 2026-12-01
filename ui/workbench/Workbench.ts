// The workbench screen: icon inventory + the selected icon's manager + footer
// + the changes drawer.
//
// REQ-016 replaced the WYSIWYG desktop mirror with an inventory/hierarchy. The
// pure builder (`lib/workbench/inventory.ts`) turns the bar's emitted
// descriptor into consumers -> icons -> nested panels -> icons; this file
// renders that tree, routes a tree click to the existing group-scoped manager
// and keeps the one save pipeline. Save is the only write.

import { Gtk } from "ags/gtk4";
import Gio from "gi://Gio?version=2.0";
import GLib from "gi://GLib?version=2.0";
import Pango from "gi://Pango?version=1.0";
import { createEffect, type Accessor } from "ags";
import type { IconConsumerDeclaration } from "ags-platform/ports/icon-consumers";
import type { RoleMap } from "../../lib/palette.ts";
import { isSpinePath, mtimeOf, resolveTargets, type EditorInputs } from "../../lib/inputs.ts";
import type { MappingShow } from "../../lib/itr.ts";
import { Workbench, artFromShow, buildCorpus } from "../../lib/workbench/engine.ts";
import type { CallSite } from "../../lib/workbench/layout.ts";
import {
  MISSING_DESCRIPTOR_NOTICE,
  barLayoutPath,
  descriptorNotice,
  parseBarLayout,
  slotsFromBarLayout,
  type BarLayoutDescriptor,
} from "../../lib/workbench/descriptor.ts";
import {
  collectConsumerDeclarations,
  consumerIdForGroup,
  wiringHint,
  type ConsumerDocument,
} from "../../lib/workbench/consumers.ts";
import { readManifestRows } from "../../lib/workbench/manifest-read.ts";
import { Inventory } from "./Inventory.ts";
import { Manager } from "./Manager.ts";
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
  /** Reload the manifest/show from disk after a stale-save refusal. */
  onReload?(): void;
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

/** The bar's artifact path: `$XDG_STATE_HOME/ags/bar-layout.json` (REQ-014). */
function layoutDescriptorPath(): string {
  return barLayoutPath(GLib.get_user_state_dir());
}

/** The provisioned declaration directory: `<spine>/icon-consumers` (REQ-018). */
function iconConsumersDir(): string {
  return `${GLib.get_user_data_dir().replace(/\/+$/, "")}/dotfiles/icon-consumers`;
}

export const MISSING_CONSUMERS_NOTICE =
  "icon consumer declarations not found - provision the icon-consumers links " +
  "(showing the live bar and Unassigned groups)";

interface WorkbenchConsumers {
  declarations: IconConsumerDeclaration[];
  notices: string[];
}

/**
 * Read every declaration file under `<spine>/icon-consumers`. A missing
 * directory is a notice, not a failure: the tree still shows the bar's live
 * descriptor and the Unassigned corpus groups. Malformed files and duplicate
 * ids are named by `collectConsumerDeclarations` and skipped there.
 */
function readWorkbenchConsumers(): WorkbenchConsumers {
  const dir = iconConsumersDir();
  if (!GLib.file_test(dir, GLib.FileTest.IS_DIR)) {
    return { declarations: [], notices: [MISSING_CONSUMERS_NOTICE] };
  }
  const entries: ConsumerDocument[] = [];
  let enumerator: Gio.FileEnumerator | null = null;
  try {
    enumerator = Gio.File.new_for_path(dir).enumerate_children(
      "standard::name,standard::type",
      Gio.FileQueryInfoFlags.NONE,
      null,
    );
    for (;;) {
      const info = enumerator.next_file(null);
      if (info === null) break;
      if (info.get_file_type() === Gio.FileType.DIRECTORY) continue;
      const name = info.get_name();
      if (!/\.ya?ml$/i.test(name)) continue;
      const child = enumerator.get_child(info);
      const path = child.get_path();
      if (path === null) continue;
      const [ok, bytes] = GLib.file_get_contents(path);
      entries.push({ file: name, text: ok ? new TextDecoder().decode(bytes) : "" });
    }
  } catch (error) {
    return {
      declarations: [],
      notices: [`icon consumer declarations unreadable: ${String(error)}`],
    };
  } finally {
    try {
      enumerator?.close(null);
    } catch {
      // Closing a finished enumerator is best effort.
    }
  }
  return collectConsumerDeclarations(entries);
}

/**
 * The save durability rule: a repo checkout is the primary target; the
 * installed spine is mirrored so the runtime watcher sees the change. The
 * spine alone is writable but bootstrap rsyncs `delete: true`, so the UI warns.
 */
function saveRouting(inputs: EditorInputs): {
  mirror?: { iconsYaml: string; templateRoot: string };
  warning?: string;
} {
  if (isSpinePath(inputs.iconsYaml)) {
    return {
      warning:
        "target is the installed spine: bootstrap rsyncs icon-mappings/icon-templates " +
        "with delete:true, so these edits will be overwritten on the next provision",
    };
  }
  const installed = resolveTargets().installed;
  return {
    mirror: { iconsYaml: installed.iconsYaml, templateRoot: installed.templateRoot },
  };
}

interface WorkbenchDescriptor {
  /** The emitted artifact; null when it is absent or unusable. */
  emitted: BarLayoutDescriptor | null;
  /** The descriptor's icon call sites, or none without an artifact. */
  layout: readonly CallSite[];
  /** The honest notice shown instead of a tree; null on success. */
  notice: string | null;
}

/**
 * Read the bar's emitted descriptor. There is NO fallback table: a missing,
 * unreadable or invalid artifact yields the honest notice and an empty layout,
 * so the inventory can never show a fake consumer.
 */
function readWorkbenchDescriptor(): WorkbenchDescriptor {
  const path = layoutDescriptorPath();
  if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
    return { emitted: null, layout: [], notice: MISSING_DESCRIPTOR_NOTICE };
  }
  let text: string;
  try {
    const [ok, bytes] = GLib.file_get_contents(path);
    if (!ok) return { emitted: null, layout: [], notice: descriptorNotice("unreadable") };
    text = new TextDecoder().decode(bytes);
  } catch {
    return { emitted: null, layout: [], notice: descriptorNotice("unreadable") };
  }
  const parsed = parseBarLayout(text);
  if (!parsed.ok) {
    return {
      emitted: null,
      layout: [],
      notice: descriptorNotice("invalid", parsed.issues[0]),
    };
  }
  return {
    emitted: parsed.value,
    layout: slotsFromBarLayout(parsed.value),
    notice: null,
  };
}

export function WorkbenchView(props: WorkbenchProps): Gtk.Widget {
  let source = readWorkbenchDescriptor();
  let consumers = readWorkbenchConsumers();
  const engine = new Workbench({
    palette: props.palette(),
    onBusy: props.onBusy,
    layout: source.layout,
    mtimeOf,
  });
  const notice = new Gtk.Label({ css_classes: ["wb-notice"], xalign: 0, wrap: true, visible: false });
  let corpusError: string | null = null;
  let corpusTarget: string | null = null;
  let selectedSlot: string | null = null;
  let wiringSelection: { group: string; surface: "wallpaper" | "dark-glass" | "solid" } | null = null;

  if (source.notice !== null) {
    // The notice is the tree's content; nothing pretends to be a consumer.
    console.warn(`ags-icme: ${source.notice} (${layoutDescriptorPath()})`);
  }

  const manager = Manager({
    engine,
    onChanged: () => refreshAll(),
    onToast: (message) => showToast(message),
    pickSvgFiles,
    consumerOf: (group) => consumerIdForGroup(consumers.declarations, group),
  });

  const inventoryNotices = (): string[] =>
    source.notice === null ? [...consumers.notices] : [...consumers.notices, source.notice];

  const inventory = Inventory({
    engine,
    descriptor: source.emitted,
    declarations: consumers.declarations,
    notices: inventoryNotices(),
    onSelect: (slotId) => selectSlot(slotId),
    onSelectGroup: (group, surface) => selectUnassigned(group, surface),
    onToast: (message) => showToast(message),
  });

  /** Re-read `bar-layout.json` and the declarations without losing staging. */
  function applyDescriptor(): void {
    source = readWorkbenchDescriptor();
    consumers = readWorkbenchConsumers();
    engine.setLayout(source.layout);
    inventory.setModel(source.emitted, consumers.declarations, inventoryNotices());
    if (source.notice !== null) {
      console.warn(`ags-icme: ${source.notice} (${layoutDescriptorPath()})`);
    }
    refreshAll();
  }

  // Monitor the bar artifact: a bar that starts later or re-emits its panels
  // must be observed. The directory watch also catches creation; the file
  // watch is the fallback when the directory is absent.
  const layoutPath = layoutDescriptorPath();
  const layoutDir = GLib.path_get_dirname(layoutPath);
  let monitorTimer = 0;
  function scheduleDescriptorRead(): void {
    if (monitorTimer !== 0) GLib.source_remove(monitorTimer);
    monitorTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 220, () => {
      monitorTimer = 0;
      applyDescriptor();
      return GLib.SOURCE_REMOVE;
    });
  }
  let layoutMonitor: Gio.FileMonitor | null = null;
  try {
    const directory = Gio.File.new_for_path(layoutDir);
    if (GLib.file_test(layoutDir, GLib.FileTest.IS_DIR)) {
      layoutMonitor = directory.monitor_directory(Gio.FileMonitorFlags.NONE, null);
    } else {
      layoutMonitor = Gio.File.new_for_path(layoutPath).monitor_file(
        Gio.FileMonitorFlags.NONE,
        null,
      );
    }
    layoutMonitor.connect("changed", () => scheduleDescriptorRead());
  } catch (error) {
    // A missing state directory is not fatal: the manual refresh still works.
    console.warn(`ags-icme: cannot watch ${layoutPath}: ${String(error)}`);
  }

  function selectSlot(slotId: string): void {
    if (engine.slot(slotId) === undefined) return;
    wiringSelection = null;
    selectedSlot = slotId;
    inventory.setSelected(slotId);
    manager.show(slotId);
  }

  /** Open the read-only wiring hint for an Unassigned corpus group. */
  function selectUnassigned(group: string, surface: "wallpaper" | "dark-glass" | "solid"): void {
    selectedSlot = null;
    wiringSelection = { group, surface };
    inventory.setSelected(null);
    const variants = engine.groups[group] ? Object.keys(engine.groups[group].variants) : [];
    manager.showWiring(wiringHint(group, surface, variants));
  }

  function clearSelection(): void {
    selectedSlot = null;
    wiringSelection = null;
    inventory.setSelected(null);
    manager.clear();
  }

  /** Keep a valid selection after a rebuild; pick the first icon initially. */
  function ensureSelection(): void {
    if (wiringSelection !== null) {
      if (engine.groups[wiringSelection.group] === undefined) {
        wiringSelection = null;
      } else {
        const variants = Object.keys(engine.groups[wiringSelection.group].variants);
        inventory.setSelected(null);
        manager.showWiring(
          wiringHint(wiringSelection.group, wiringSelection.surface, variants),
        );
        return;
      }
    }
    if (selectedSlot !== null && engine.slot(selectedSlot) !== undefined) {
      inventory.setSelected(selectedSlot);
      return;
    }
    const first = inventory.firstSlot();
    if (first === null) {
      if (selectedSlot !== null) clearSelection();
      return;
    }
    selectSlot(first);
  }

  // ---- footer -------------------------------------------------------------
  const footer = new Gtk.Box({ spacing: 13, css_classes: ["wb-foot"] });
  footer.append(new Gtk.Label({ label: "Icon Workbench", css_classes: ["wb-brand"] }));
  footer.append(
    new Gtk.Label({
      label: "icon inventory - live palette",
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
  const reloadButton = new Gtk.Button({ label: "Reload", css_classes: ["wb-ghost"] });
  reloadButton.connect("clicked", () => {
    engine.discard();
    props.onReload?.();
    loadCorpus();
    showToast("reloaded from disk - staging discarded");
  });
  footer.append(reloadButton);
  const refreshLayoutButton = new Gtk.Button({ label: "Refresh layout", css_classes: ["wb-link"] });
  refreshLayoutButton.connect("clicked", () => {
    applyDescriptor();
    showToast("bar layout re-read");
  });
  footer.append(refreshLayoutButton);
  const spacer = new Gtk.Box({ hexpand: true });
  footer.append(spacer);

  const discardButton = new Gtk.Button({ label: "Discard", css_classes: ["wb-ghost"] });
  discardButton.connect("clicked", () => {
    engine.discard();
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
  // palette come from the pinned itr `mapping show`. The inventory tree is
  // rebuilt from the descriptor + this warm corpus; no subprocess per node.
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
      // now (even while the show is still in flight) so a tree icon never
      // reports "no group" just because the subprocess has not answered yet.
      const rows = readManifestRows(text);
      const art = loaded ? artFromShow(loaded) : {};
      engine.setCorpus(buildCorpus(rows, art));
      engine.captureSnapshot(current.iconsYaml, current.templateRoot);
      corpusError = null;
    } catch (error) {
      corpusError = `corpus failed to load: ${String(error)}`;
      showToast(corpusError);
    }
    // The declarations are read with the corpus so a group that appears or
    // disappears changes the Unassigned/error rows in the same refresh.
    consumers = readWorkbenchConsumers();
    inventory.setModel(source.emitted, consumers.declarations, inventoryNotices());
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
    inventory.rebuild();
    ensureSelection();
    manager.rerender();
    syncFooter();
    refreshDrawer();
  }

  // ---- save ---------------------------------------------------------------
  async function save(): Promise<void> {
    const current = props.inputs();
    const route = saveRouting(current);
    const result = await engine.save(
      createWorkbenchWriter({
        iconsYaml: current.iconsYaml,
        templateDir: current.templateRoot,
        ...(route.mirror === undefined ? {} : { mirror: route.mirror }),
      }),
      { iconsYaml: current.iconsYaml, templateRoot: current.templateRoot },
    );
    drawer.set_visible(true);
    if (result.ok) {
      engine.captureSnapshot(current.iconsYaml, current.templateRoot);
    }
    refreshAll();
    if (result.ok) {
      const warnings = [...(route.warning === undefined ? [] : [route.warning]), ...(result.warnings ?? [])];
      const suffix = warnings.length > 0 ? ` | warning: ${warnings.join(" | ")}` : "";
      status.set_label(
        `done - ${result.pipeline.join(" -> ")} - the desktop now runs your icons${suffix}`,
      );
      showToast(
        warnings.length > 0
          ? `saved (${warnings.length} warning) - see the drawer`
          : "saved -> runtime regenerated -> apps refreshed (the inventory shows the new rows)",
      );
      props.onSaved();
    } else {
      const landed =
        result.applied !== undefined && result.applied.length > 0
          ? ` - already applied: ${result.applied.join(", ")}`
          : "";
      status.set_label(`save failed: ${result.error ?? "unknown error"}${landed}`);
      showToast(`save failed - staging is intact${landed ? " (partial write reported)" : ""}`);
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

  // a palette change (the appearance plane) repaints without losing staging.
  // The corpus effect is registered FIRST: the tree must never build before the
  // structural corpus exists.
  createEffect(() => {
    props.show();
    props.inputs().iconsYaml;
    loadCorpus();
  });
  createEffect(() => {
    engine.setPalette(props.palette());
    inventory.rebuild();
    ensureSelection();
    manager.rerender();
  });
  createEffect(() => {
    const message = props.notice();
    notice.set_label(corpusError ?? message ?? "");
    notice.set_visible(corpusError !== null || message !== null);
  });

  const root = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-root"] });
  const body = new Gtk.Box({
    orientation: Gtk.Orientation.HORIZONTAL,
    spacing: 0,
    vexpand: true,
    css_classes: ["wb-inv-body"],
  });
  const left = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL,
    css_classes: ["wb-inv-left"],
    width_request: 400,
  });
  left.append(new Gtk.Label({ label: "INVENTORY - CONSUMERS, ICONS, PANELS", css_classes: ["wb-inv-title"], xalign: 0 }));
  left.append(inventory.widget);
  const right = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL,
    css_classes: ["wb-manager-pane"],
    hexpand: true,
    vexpand: true,
  });
  right.append(manager.widget);
  body.append(left);
  body.append(right);
  const overlay = new Gtk.Overlay({ vexpand: true });
  const stack = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, vexpand: true });
  stack.append(body);
  stack.append(notice);
  overlay.set_child(stack);
  overlay.add_overlay(toast);
  root.append(overlay);
  root.append(drawer);
  root.append(footer);

  loadCorpus();
  syncFooter();
  refreshDrawer();
  return root;
}
