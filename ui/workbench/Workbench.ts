// The workbench screen (doc 118 §8, REQ-019).
//
// Library-first: categories.yaml -> categories -> groups -> states, with style
// tabs and a drawing inspector. Consumers: manifest -> panels -> slots, with a
// slot inspector that can prepare (never commit) a manifest group assignment.
//
// The live bar descriptor is still read for the current state and selection;
// it is no longer the structural owner. Structure comes from the app-authored
// consumer manifests, read through the platform contract. The save pipeline is
// unchanged: only the corpus is written here, and only on Save.

import { Gtk } from "ags/gtk4";
import Gio from "gi://Gio?version=2.0";
import GLib from "gi://GLib?version=2.0";
import Pango from "gi://Pango?version=1.0";
import { createEffect, type Accessor } from "ags";
import type { RoleMap } from "../../lib/palette.ts";
import {
  isSpinePath,
  isValidRepoRoot,
  mtimeOf,
  resolveTargets,
  vocabularyPathFor,
  type EditorInputs,
  type SavedTarget,
} from "../../lib/inputs.ts";
import type { MappingShow } from "../../lib/itr.ts";
import { Workbench, artFromShow, buildCorpus } from "../../lib/workbench/engine.ts";
import type { CallSite, Surface } from "../../lib/workbench/layout.ts";
import {
  MISSING_DESCRIPTOR_NOTICE,
  barLayoutPath,
  descriptorNotice,
  parseBarLayout,
  slotsFromBarLayout,
  type BarLayoutDescriptor,
} from "../../lib/workbench/descriptor.ts";
import {
  addSpotEligibility,
  APP_DRAWN_CONSUMER,
  APP_DRAWN_PANEL,
  buildLibrary,
  buildUsage,
  consumerActions,
  consumerSupportsManifestPanels,
  filterUsageSpots,
  findUsageSlot,
  groupUsageSlots,
  groupsServing,
  labelForId,
  lintManifests,
  loadConsumerManifests,
  manifestYaml,
  prepareAddPanel,
  prepareAddSpot,
  prepareSlotEdit,
  readCategories,
  spotModeLabel,
  spotStateVocabulary,
  stateVocabularyGuard,
  usageByGroup,
  type AddPanelSpec,
  type AddSpotSpec,
  type LibraryGroup,
  type LibrarySection,
  type ManifestFile,
  type PreparedManifest,
  type SlotLookup,
  type Taxonomy,
  type UsageConsumer,
  type UsageSlot,
  type UsageSpot,
} from "../../lib/workbench/manifests.ts";
import {
  ADD_PANEL_LABEL,
  ADD_SPOT_LABEL,
  CONSUMERS_HEADING,
  CONSUMERS_INTRO,
  EMPTY_LIBRARY,
  EMPTY_MANIFESTS,
  FOOTER_META,
  HELP_ACTIONS,
  HELP_BUTTON_LABEL,
  HELP_TITLE,
  LIBRARY_HEADING,
  LIBRARY_INTRO,
  MANIFEST_HEADING,
  MANIFEST_INTRO,
  NO_COMPATIBLE_SLOT,
  SAVE_PROMOTION_NOTE,
  TARGET_CHOOSE_REPO_LABEL,
  TARGET_EDIT_LABEL,
  TARGET_INVALID_REPO,
  TARGET_MENU_HINT,
  TARGET_USE_SPINE_LABEL,
  savePromotionNote,
  stagedStyleToast,
  targetFooterLabel,
} from "../../lib/workbench/copy.ts";
import { resolveSaveRoute } from "../../lib/workbench/save-route.ts";
import { readManifestRows } from "../../lib/workbench/manifest-read.ts";
import { parseVocabularyRoles } from "../../lib/workbench/vocabulary.ts";
import { resolveEditState } from "../../lib/workbench/spot.ts";
import {
  addPanelForm,
  addSpotForm,
  emptyInspector,
  groupInspector,
  slotInspector,
  type AssignResult,
} from "./Inspector.ts";
import { Manager } from "./Manager.ts";
import { applyToDesktop } from "./apply-gio.ts";
import { createWorkbenchWriter } from "./save-gio.ts";
import { glyphPicture, iconPicture, GLYPHS } from "./glyph.ts";

export interface WorkbenchProps {
  palette: Accessor<RoleMap>;
  inputs: Accessor<EditorInputs>;
  /** The checkout root the footer names (null when the target is the spine). */
  repoRoot: Accessor<string | null>;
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
  /**
   * Persist a new edit target and reload the corpus/show. Returns null on
   * success, or a plain error message the bench shows as a toast.
   */
  onChangeTarget(next: SavedTarget): string | null;
}

/**
 * The staged drawer is a capped bottom panel: at the 800px default window this
 * is ~30% of the height, so a long diff scrolls inside the drawer instead of
 * starving the body.
 */
const DRAWER_MAX_HEIGHT = 240;

export function label(text: string, css: string, wrap = false): Gtk.Label {
  return new Gtk.Label({ label: text, xalign: 0, css_classes: [css], wrap });
}

export function manifestText(path: string): string | null {
  try {
    const [ok, bytes] = GLib.file_get_contents(path);
    return ok ? new TextDecoder().decode(bytes) : null;
  } catch {
    return null;
  }
}

function layoutDescriptorPath(): string {
  return barLayoutPath(GLib.get_user_state_dir());
}

function spineDir(): string {
  return `${GLib.get_user_data_dir().replace(/\/+$/, "")}/dotfiles`;
}

/** The engine projection directory: `<spine>/icon-consumers`. */
function iconConsumersDir(): string {
  return `${spineDir()}/icon-consumers`;
}

/** The installed app tags: `<spine>/apps/<dir>/<tag>`. */
function appUnitRoot(): string {
  return `${spineDir()}/apps`;
}

function readDir(dir: string): string[] {
  const out: string[] = [];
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
      out.push(info.get_name());
    }
  } catch {
    return [];
  } finally {
    try {
      enumerator?.close(null);
    } catch {
      // best effort
    }
  }
  return out.sort();
}

interface AppUnit {
  id: string;
  dir: string;
}

/** Installed app units, keyed by the app id in their `app.manifest.json`. */
function appUnits(): Map<string, AppUnit> {
  const units = new Map<string, AppUnit>();
  for (const installDir of readDir(appUnitRoot())) {
    const dirPath = `${appUnitRoot()}/${installDir}`;
    const pinned = manifestText(`${dirPath}/pinned`)?.trim();
    const tags = readDir(dirPath).filter((entry) => entry !== "pinned");
    const candidates = pinned !== undefined && pinned !== "" ? [pinned, ...tags] : tags;
    for (const tag of candidates) {
      const dir = `${dirPath}/${tag}`;
      const manifest = manifestText(`${dir}/app.manifest.json`);
      if (manifest === null) continue;
      try {
        const parsed = JSON.parse(manifest) as { app?: unknown };
        if (typeof parsed.app !== "string") continue;
        // The `pinned` tag wins; later tags only fill an app it did not name.
        if (!units.has(parsed.app)) units.set(parsed.app, { id: parsed.app, dir });
      } catch {
        // A malformed app manifest is not this loader's failure.
      }
    }
  }
  return units;
}

/** A writable sibling checkout for `id`, when one is discoverable. */
function checkoutFor(id: string, units: Map<string, AppUnit>): string | undefined {
  const roots: string[] = [];
  const env = GLib.getenv("ICME_CONSUMER_CHECKOUTS");
  if (env) roots.push(...env.split(":").filter((entry) => entry !== ""));
  let dir = GLib.get_current_dir();
  for (let depth = 0; depth < 4; depth += 1) {
    roots.push(dir);
    const parent = GLib.path_get_dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const unit = units.get(id);
  if (unit !== undefined) roots.push(GLib.path_get_dirname(GLib.path_get_dirname(unit.dir)));
  const seen = new Set<string>();
  for (const root of roots) {
    if (seen.has(root)) continue;
    seen.add(root);
    const direct = `${root}/app.manifest.json`;
    if (GLib.file_test(direct, GLib.FileTest.EXISTS) && manifestIdOf(direct) === id) return root;
    for (const child of readDir(root)) {
      const candidate = `${root}/${child}`;
      if (readDir(candidate).length === 0) continue;
      const file = `${candidate}/app.manifest.json`;
      if (GLib.file_test(file, GLib.FileTest.EXISTS) && manifestIdOf(file) === id) {
        if (GLib.file_test(`${candidate}/icon-consumer.yaml`, GLib.FileTest.EXISTS)) return candidate;
      }
    }
  }
  return undefined;
}

function manifestIdOf(path: string): string | null {
  const text = manifestText(path);
  if (text === null) return null;
  try {
    const parsed = JSON.parse(text) as { app?: unknown };
    return typeof parsed.app === "string" ? parsed.app : null;
  } catch {
    return null;
  }
}

export interface LoadedManifests {
  files: ManifestFile[];
  notices: string[];
}

/**
 * Read the projection first and the installed app tags as the fallback.
 * The per-app registry and writable checkout always come from the app unit.
 */
export function readManifestFiles(): LoadedManifests {
  const notices: string[] = [];
  const units = appUnits();
  const files: ManifestFile[] = [];
  const checkouts = new Map<string, string | undefined>();
  const checkout = (id: string): string | undefined => {
    if (!checkouts.has(id)) checkouts.set(id, checkoutFor(id, units));
    return checkouts.get(id);
  };
  const projectionDir = iconConsumersDir();

  if (GLib.file_test(projectionDir, GLib.FileTest.IS_DIR)) {
    for (const name of readDir(projectionDir)) {
      if (!/\.ya?ml$/i.test(name)) continue;
      const path = `${projectionDir}/${name}`;
      const text = manifestText(path);
      if (text === null) {
        notices.push(`${path}: unreadable`);
        continue;
      }
      const id = name.replace(/\.ya?ml$/i, "");
      const unit = units.get(id);
      files.push({
        file: name,
        text,
        id,
        origin: "projection",
        ...(unit === undefined
          ? {}
          : {
              registryText: manifestText(`${unit.dir}/consumer-registry.json`) ?? undefined,
              registryFile: `${unit.dir}/consumer-registry.json`,
              checkout: checkout(id),
            }),
      });
    }
  }

  for (const unit of [...units.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const path = `${unit.dir}/icon-consumer.yaml`;
    const text = manifestText(path);
    if (text === null) continue;
    files.push({
      file: path,
      text,
      id: unit.id,
      origin: "tag",
      registryText: manifestText(`${unit.dir}/consumer-registry.json`) ?? undefined,
      registryFile: `${unit.dir}/consumer-registry.json`,
      checkout: checkout(unit.id),
    });
  }

  if (files.length === 0) {
    notices.push(EMPTY_MANIFESTS);
  }
  return { files, notices };
}

export function readWorkbenchCategories(inputs: EditorInputs): { taxonomy: Taxonomy | null; notices: string[] } {
  const path = `${GLib.path_get_dirname(inputs.iconsYaml)}/categories.yaml`;
  if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
    return { taxonomy: null, notices: [] };
  }
  const text = manifestText(path);
  if (text === null) return { taxonomy: null, notices: [`${path}: unreadable`] };
  try {
    return { taxonomy: readCategories(text, path), notices: [] };
  } catch (error) {
    return { taxonomy: null, notices: [`${path}: ${error instanceof Error ? error.message : String(error)}`] };
  }
}

export interface WorkbenchDescriptor {
  emitted: BarLayoutDescriptor | null;
  layout: readonly CallSite[];
  notice: string | null;
}

export function readWorkbenchDescriptor(): WorkbenchDescriptor {
  const path = layoutDescriptorPath();
  if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
    return { emitted: null, layout: [], notice: MISSING_DESCRIPTOR_NOTICE };
  }
  const text = manifestText(path);
  if (text === null) return { emitted: null, layout: [], notice: descriptorNotice("unreadable") };
  const parsed = parseBarLayout(text);
  if (!parsed.ok) {
    return { emitted: null, layout: [], notice: descriptorNotice("invalid", parsed.issues[0]) };
  }
  return { emitted: parsed.value, layout: slotsFromBarLayout(parsed.value), notice: null };
}

export function saveRouting(inputs: EditorInputs): ReturnType<typeof resolveSaveRoute> {
  return resolveSaveRoute({
    target: isSpinePath(inputs.iconsYaml) ? "installed" : "repo",
    installed: resolveTargets().installed,
  });
}

type Tab = "library" | "consumers" | "manifest";

export function WorkbenchView(props: WorkbenchProps): Gtk.Widget {
  let descriptor = readWorkbenchDescriptor();
  let manifestFiles = readManifestFiles();
  let manifestLoad = loadConsumerManifests(manifestFiles.files);
  let consumers: UsageConsumer[] = [];
  let usage: Record<string, UsageSlot[]> = {};
  let library: LibrarySection[] = [];
  let taxonomy: Taxonomy | null = null;
  let manifestNotices: string[] = [];
  let categoryNotices: string[] = [];
  let libraryNotices: string[] = [];

  const engine = new Workbench({
    palette: props.palette(),
    onBusy: props.onBusy,
    layout: descriptor.layout,
    mtimeOf,
  });

  let tab: Tab = "consumers";
  let selectedGroup: string | null = null;
  let selectedStyle = "default";
  let selectedSurface: Surface = "wallpaper";
  let selectedSlot: { consumer: string; slot: string } | null = null;
  let selectedConsumer = "bar";
  let search = "";
  let showingManager = false;
  /** True when the manager was opened from a spot; Back returns to that spot. */
  let managerFromSpot = false;
  /** The spot style axis' selection (REQ-024), separate from the library axis. */
  let spotStyle: string | null = null;
  let form: { kind: "spot"; consumer: string; panel: string } | { kind: "panel"; consumer: string } | null = null;

  const notice = new Gtk.Label({ css_classes: ["wb-notice"], xalign: 0, wrap: true, visible: false });
  let corpusError: string | null = null;
  let corpusTarget: string | null = null;

  const manager = Manager({
    engine,
    onChanged: () => refreshAll(),
    onToast: (message) => showToast(message),
    pickSvgFiles,
    onAssign: (group, surface) => openAssignForGroup(group, surface),
  });

  // ---- chrome -------------------------------------------------------------
  const root = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL,
    css_classes: ["wb-root"],
    hexpand: true,
    vexpand: true,
  });
  const top = new Gtk.Box({ spacing: 10, css_classes: ["wb-top"] });
  top.append(new Gtk.Label({ label: "Icon Workbench", css_classes: ["wb-brand"] }));
  top.append(
    new Gtk.Label({
      label: "browse icons and change their colors or art",
      css_classes: ["wb-meta"],
      ellipsize: Pango.EllipsizeMode.END,
    }),
  );
  const topSpacer = new Gtk.Box({ hexpand: true });
  top.append(topSpacer);
  root.append(top);

  const tabs = new Gtk.Box({ spacing: 2, css_classes: ["wb-tabs"] });
  const tabButtons = new Map<Tab, Gtk.Button>();
  for (const [id, text] of [
    ["consumers", "Your desktop"],
    ["library", "Icons"],
    ["manifest", "Manifest"],
  ] as Array<[Tab, string]>) {
    const button = new Gtk.Button({ label: text, css_classes: ["wb-tab"] });
    button.connect("clicked", () => {
      tab = id;
      showingManager = false;
      managerFromSpot = false;
      manager.setBack(null);
      form = null;
      render();
    });
    tabButtons.set(id, button);
    tabs.append(button);
  }
  const toolbar = new Gtk.Box({ spacing: 6, css_classes: ["wb-toolbar"] });
  const searchEntry = new Gtk.Entry({ placeholder_text: "filter icons or spots", hexpand: true });
  searchEntry.connect("changed", () => {
    search = searchEntry.get_text().trim().toLowerCase();
    renderTree();
  });
  toolbar.append(searchEntry);
  const expandButton = new Gtk.Button({ label: "Expand all", css_classes: ["wb-axisbtn"] });
  expandButton.connect("clicked", () => setExpanded(true));
  toolbar.append(expandButton);
  const collapseButton = new Gtk.Button({ label: "Collapse all", css_classes: ["wb-axisbtn"] });
  collapseButton.connect("clicked", () => setExpanded(false));
  toolbar.append(collapseButton);
  const helpButton = new Gtk.Button({ label: HELP_BUTTON_LABEL, css_classes: ["wb-axisbtn", "wb-helpbtn"] });
  toolbar.append(helpButton);
  root.append(toolbar);

  const helpBox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4, css_classes: ["wb-help"] });
  helpBox.append(label(HELP_TITLE, "wb-help-title"));
  for (const action of HELP_ACTIONS) helpBox.append(label(action, "wb-help-row", true));
  const helpRevealer = new Gtk.Revealer({ transition_type: Gtk.RevealerTransitionType.SLIDE_DOWN, reveal_child: false });
  helpRevealer.set_child(helpBox);
  let helpOpen = false;
  helpButton.connect("clicked", () => {
    helpOpen = !helpOpen;
    helpRevealer.set_reveal_child(helpOpen);
  });
  root.append(helpRevealer);

  const body = new Gtk.Box({
    orientation: Gtk.Orientation.HORIZONTAL,
    hexpand: true,
    vexpand: true,
    css_classes: ["wb-inv-body"],
  });
  const left = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL,
    css_classes: ["wb-inv-left"],
    width_request: 420,
    vexpand: true,
  });
  const sections = new Gtk.Box({ spacing: 2, css_classes: ["wb-tabs"] });
  for (const [id, text] of [
    ["consumers", "Your desktop"],
    ["library", "Icons"],
    ["manifest", "Manifest"],
  ] as Array<[Tab, string]>) {
    const already = tabButtons.get(id);
    if (already !== undefined) {
      sections.append(already);
      continue;
    }
    const button = new Gtk.Button({ label: text, css_classes: ["wb-tab"] });
    button.connect("clicked", () => {
      tab = id;
      showingManager = false;
      managerFromSpot = false;
      manager.setBack(null);
      form = null;
      render();
    });
    tabButtons.set(id, button);
    sections.append(button);
  }
  left.append(sections);
  const leftTitle = new Gtk.Label({ label: LIBRARY_HEADING, css_classes: ["wb-inv-title"], xalign: 0 });
  left.append(leftTitle);
  const treeHost = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 1, css_classes: ["wb-inv-tree"] });
  const treeScroll = new Gtk.ScrolledWindow({
    hscrollbar_policy: Gtk.PolicyType.NEVER,
    vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
    hexpand: true,
    vexpand: true,
    css_classes: ["wb-inv-scroll"],
  });
  treeScroll.set_child(treeHost);
  left.append(treeScroll);
  // The right pane owns its own scroll: a long inspector or drawing manager
  // scrolls inside the pane instead of clipping at the top of the window.
  const right = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL,
    css_classes: ["wb-manager-inner"],
    hexpand: true,
    vexpand: true,
  });
  const rightPane = new Gtk.ScrolledWindow({
    hscrollbar_policy: Gtk.PolicyType.NEVER,
    vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
    hexpand: true,
    vexpand: true,
    css_classes: ["wb-manager-pane"],
  });
  rightPane.set_child(right);
  body.append(left);
  body.append(rightPane);

  // ---- footer -------------------------------------------------------------
  const footer = new Gtk.Box({ spacing: 10, css_classes: ["wb-foot"] });
  footer.append(new Gtk.Label({ label: "Icon Workbench", css_classes: ["wb-brand"] }));
  footer.append(
    new Gtk.Label({
      label: FOOTER_META,
      css_classes: ["wb-meta"],
      ellipsize: Pango.EllipsizeMode.END,
      max_width_chars: 30,
    }),
  );
  const stagedLabel = new Gtk.Label({ label: "", css_classes: ["wb-chg"], ellipsize: Pango.EllipsizeMode.END, max_width_chars: 32 });
  footer.append(stagedLabel);
  // Always name the edit target; the control beside it changes it (REQ-028).
  const targetLabel = new Gtk.Label({
    label: "",
    css_classes: ["wb-target"],
    ellipsize: Pango.EllipsizeMode.END,
    max_width_chars: 46,
  });
  footer.append(targetLabel);
  const targetButton = new Gtk.MenuButton({ label: TARGET_EDIT_LABEL, css_classes: ["wb-link"] });
  const targetMenu = new Gtk.Popover();
  const targetMenuBox = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL,
    spacing: 6,
    css_classes: ["wb-target-menu"],
  });
  targetMenuBox.append(label(TARGET_MENU_HINT, "wb-hint", true));
  const chooseRepoButton = new Gtk.Button({
    label: TARGET_CHOOSE_REPO_LABEL,
    css_classes: ["wb-ghost"],
  });
  chooseRepoButton.connect("clicked", () => {
    targetMenu.popdown();
    void chooseRepoRoot();
  });
  targetMenuBox.append(chooseRepoButton);
  const spineButton = new Gtk.Button({
    label: TARGET_USE_SPINE_LABEL,
    css_classes: ["wb-ghost"],
  });
  spineButton.connect("clicked", () => {
    targetMenu.popdown();
    changeTarget({ kind: "spine" });
  });
  targetMenuBox.append(spineButton);
  targetMenu.set_child(targetMenuBox);
  targetButton.set_popover(targetMenu);
  footer.append(targetButton);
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
  const refreshButton = new Gtk.Button({ label: "Refresh layout", css_classes: ["wb-link"] });
  refreshButton.connect("clicked", () => {
    descriptor = readWorkbenchDescriptor();
    engine.setLayout(descriptor.layout);
    reloadManifests();
    render();
    showToast("Layout and app info re-read");
  });
  footer.append(refreshButton);
  footer.append(new Gtk.Box({ hexpand: true }));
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

  // The staged drawer is a bottom panel, hidden by default. The revealer gives
  // it zero height while closed; the capped scroller keeps a long diff from
  // starving the body when it is open.
  const drawer = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-drawer"] });
  drawer.append(new Gtk.Label({ label: "STAGED CHANGES - EXACTLY WHAT GETS WRITTEN ON SAVE", css_classes: ["wb-drawer-title"] }));
  const sentences = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 3, css_classes: ["wb-sentences"] });
  const diff = new Gtk.Label({ css_classes: ["wb-diff"], selectable: true, xalign: 0, wrap: true });
  const diffScroll = new Gtk.ScrolledWindow({
    hscrollbar_policy: Gtk.PolicyType.NEVER,
    vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
    min_content_height: 80,
    max_content_height: 180,
    css_classes: ["wb-diff-scroll"],
  });
  diffScroll.set_child(diff);
  const drawerBody = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-drawer-body"] });
  drawerBody.append(sentences);
  drawerBody.append(diffScroll);
  const status = new Gtk.Label({ label: "", css_classes: ["wb-status"], xalign: 0, wrap: true });
  drawerBody.append(status);
  const promotionLabel = new Gtk.Label({
    label: SAVE_PROMOTION_NOTE,
    css_classes: ["wb-promo"],
    xalign: 0,
    wrap: true,
  });
  drawerBody.append(promotionLabel);
  const drawerScroll = new Gtk.ScrolledWindow({
    hscrollbar_policy: Gtk.PolicyType.NEVER,
    vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
    propagate_natural_height: true,
    max_content_height: DRAWER_MAX_HEIGHT,
    css_classes: ["wb-drawer-scroll"],
  });
  drawerScroll.set_child(drawerBody);
  drawer.append(drawerScroll);
  const drawerRevealer = new Gtk.Revealer({
    transition_type: Gtk.RevealerTransitionType.SLIDE_UP,
    reveal_child: false,
    css_classes: ["wb-drawer-reveal"],
  });
  drawerRevealer.set_child(drawer);
  reviewButton.connect("clicked", () => {
    drawerRevealer.set_reveal_child(!drawerRevealer.get_reveal_child());
    refreshDrawer();
  });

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

  // ---- model --------------------------------------------------------------
  function reloadManifests(): void {
    manifestFiles = readManifestFiles();
    manifestLoad = loadConsumerManifests(manifestFiles.files);
    consumers = buildUsage(manifestLoad.manifests);
    usage = usageByGroup(consumers);
    const issues = lintManifests(manifestLoad, engine.groups);
    manifestNotices = [
      ...manifestFiles.notices,
      ...manifestLoad.notices,
      ...issues.map((issue) => `${issue.where}: ${issue.message}`),
    ];
    if (consumers.length > 0 && !consumers.some((consumer) => consumer.id === selectedConsumer)) {
      selectedConsumer = consumers[0].id;
    }
  }

  function loadCorpus(): void {
    const loaded = props.show();
    const current = props.inputs();
    if (corpusTarget !== null && corpusTarget !== current.iconsYaml && engine.stagedCount() > 0) {
      engine.discard();
      showToast("target changed - staging discarded (it belonged to the previous checkout)");
    }
    corpusTarget = current.iconsYaml;
    try {
      const text = manifestText(current.iconsYaml);
      if (text === null) throw new Error(`cannot read ${current.iconsYaml}`);
      const rows = readManifestRows(text);
      const art = loaded ? artFromShow(loaded) : {};
      const vocabulary = manifestText(vocabularyPathFor(current.iconsYaml));
      engine.setRoleVocabulary(
        vocabulary === null ? [] : parseVocabularyRoles(vocabulary) ?? [],
      );
      engine.setCorpus(buildCorpus(rows, art));
      engine.captureSnapshot(current.iconsYaml, current.templateRoot);
      corpusError = null;
    } catch (error) {
      corpusError = `corpus failed to load: ${String(error)}`;
      showToast(corpusError);
    }
    const categories = readWorkbenchCategories(current);
    taxonomy = categories.taxonomy;
    if (taxonomy === null && categories.notices.length === 0) {
      // The asset taxonomy lives beside the manifest; a checkout may still
      // carry it under icons/mappings even when the spine link is absent.
      const beside = `${GLib.path_get_dirname(current.iconsYaml)}/categories.yaml`;
      if (GLib.file_test(beside, GLib.FileTest.EXISTS)) {
        try {
          taxonomy = readCategories(manifestText(beside) ?? "", beside);
        } catch {
          taxonomy = null;
        }
      }
    }
    categoryNotices = [...categories.notices];
    reloadManifests();
    const built = buildLibrary(engine.groups, taxonomy, usage);
    library = built.sections;
    libraryNotices = [...manifestNotices, ...categoryNotices, ...built.notices];
    if (selectedGroup !== null && engine.groups[selectedGroup] === undefined) selectedGroup = null;
    notice.set_label(corpusError ?? props.notice() ?? "");
    notice.set_visible(corpusError !== null || props.notice() !== null);
    render();
    syncFooter();
  }

  function currentGroup(): LibraryGroup | null {
    if (selectedGroup === null) return null;
    for (const section of library) {
      const found = section.groups.find((group) => group.id === selectedGroup);
      if (found !== undefined) return found;
    }
    return null;
  }

  function ensureSelection(): void {
    if (tab === "library") {
      if (currentGroup() === null) {
        const first = library.flatMap((section) => section.groups)[0];
        if (first !== undefined) {
          selectedGroup = first.id;
          selectedStyle = engine.styleOf(first.id, first.surface);
          selectedSurface = first.surface;
        }
      }
      return;
    }
    if (tab === "consumers") {
      if (selectedSlot !== null) {
        const lookup = findUsageSlot(consumers, selectedSlot.consumer, selectedSlot.slot);
        if (lookup !== null) return;
        selectedSlot = null;
      }
      const consumer = consumers.find((entry) => entry.id === selectedConsumer) ?? consumers[0];
      if (consumer !== undefined) {
        selectedConsumer = consumer.id;
        const first = consumer.panels.flatMap((panel) => panel.slots)[0];
        if (first !== undefined) selectedSlot = { consumer: consumer.id, slot: first.id };
      }
      if (spotStyle === null && selectedSlot !== null) {
        const lookup = findUsageSlot(consumers, selectedSlot.consumer, selectedSlot.slot);
        if (lookup !== null) spotStyle = engine.styleOf(lookup.slot.group, lookup.slot.surface);
      }
    }
  }

  // ---- left tree ----------------------------------------------------------
  const expanders = new Map<string, Gtk.Expander>();

  function clearHost(host: Gtk.Box): void {
    for (let child = host.get_first_child(); child; ) {
      const next = child.get_next_sibling();
      host.remove(child);
      child = next;
    }
  }

  function matches(text: string): boolean {
    return search === "" || text.toLowerCase().includes(search);
  }

  function groupRow(group: LibraryGroup): Gtk.Widget {
    const row = new Gtk.Box({ spacing: 7, css_classes: ["wb-inv-row", "wb-group"] });
    const first = engine.tilesForStyle(group.id, group.styles[0] ?? "default")[0];
    const art = first === undefined ? "" : engine.renderState(group.id, first.state, first.variant, group.surface, group.styles[0] ?? "default");
    row.append(iconPicture(art, 20));
    const text = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0, hexpand: true });
    text.append(label(group.label, "wb-inv-name"));
    text.append(
      new Gtk.Label({
        label: `${group.states.length} states - ${group.styles.length} style${group.styles.length === 1 ? "" : "s"} - ${group.serves.join(" / ")}`,
        xalign: 0,
        css_classes: ["wb-inv-where"],
        ellipsize: Pango.EllipsizeMode.END,
      }),
    );
    row.append(text);
    const used = group.usedBy.length;
    row.append(
      new Gtk.Label({
        label: used === 0 ? "unassigned" : `used by ${used}`,
        css_classes: ["wb-badge", used === 0 ? "wb-badge-idle" : "wb-badge-used"],
      }),
    );
    if (selectedGroup === group.id) row.add_css_class("wb-inv-sel");
    const click = new Gtk.GestureClick();
    click.set_button(1);
    row.add_controller(click);
    click.connect("pressed", () => selectGroup(group.id, engine.styleOf(group.id, group.surface), group.surface));
    return row;
  }

  function stateRows(group: LibraryGroup): Gtk.Widget {
    const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 3, css_classes: ["wb-vars"] });
    const tabs = new Gtk.Box({ spacing: 4, css_classes: ["wb-axis"] });
    for (const style of group.styles) {
      const styleButton = new Gtk.Button({ label: style, css_classes: ["wb-axisbtn"] });
      if (style === selectedStyle && selectedGroup === group.id) styleButton.add_css_class("wb-sel");
      styleButton.connect("clicked", () => selectGroup(group.id, style, group.surface));
      tabs.append(styleButton);
    }
    box.append(tabs);
    const style = selectedGroup === group.id ? selectedStyle : group.styles[0] ?? "default";
    const tiles = engine.tilesForStyle(group.id, style);
    if (tiles.length === 0) {
      box.append(label("No art for this style yet.", "wb-hint", true));
    }
    for (const tile of tiles) {
      if (!matches(`${group.label} ${group.id} ${tile.state} ${style}`)) continue;
      const row = new Gtk.Box({ spacing: 7, css_classes: ["wb-inv-row", "wb-vrow"] });
      row.append(iconPicture(engine.renderState(group.id, tile.state, tile.variant, group.surface, style), 16));
      const text = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0, hexpand: true });
      text.append(label(tile.state, "wb-inv-name"));
      text.append(new Gtk.Label({ label: `style ${style}`, xalign: 0, css_classes: ["wb-inv-where"] }));
      row.append(text);
      const click = new Gtk.GestureClick();
      click.set_button(1);
      row.add_controller(click);
      click.connect("pressed", () => openDrawing(group.id, tile.state, style, group.surface));
      box.append(row);
    }
    return box;
  }

  function addExpander(host: Gtk.Box, id: string, row: Gtk.Widget, child: Gtk.Widget, expanded = false): void {
    const expander = new Gtk.Expander({ expanded, label_widget: row, css_classes: ["wb-inv-expander"] });
    expander.set_child(child);
    expanders.set(id, expander);
    host.append(expander);
  }

  function renderLibrary(host: Gtk.Box): void {
    host.append(label(LIBRARY_INTRO, "wb-inv-notice", true));
    for (const section of library) {
      const groups = section.groups.filter((group) => matches(`${section.name} ${group.label} ${group.id} ${group.states.join(" ")}`));
      if (groups.length === 0 && search !== "") continue;
      host.append(label(section.name, "wb-cat"));
      for (const group of groups) {
        if (!matches(`${group.label} ${group.id} ${group.states.join(" ")}`) && search !== "") continue;
        addExpander(host, group.id, groupRow(group), stateRows(group), group.id === selectedGroup);
      }
    }
    if (library.length === 0) host.append(label(EMPTY_LIBRARY, "wb-hint", true));
  }

  function spotRow(consumer: UsageConsumer, panelLabel: string, spot: UsageSpot): Gtk.Widget {
    const selected =
      selectedSlot !== null &&
      selectedSlot.consumer === consumer.id &&
      spot.slots.some((slot) => slot.id === selectedSlot?.slot);
    const mode =
      (selected ? spot.slots.find((slot) => slot.id === selectedSlot?.slot) : undefined) ?? spot.slots[0];
    const row = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 2, css_classes: ["wb-inv-row", "wb-use"] });
    const head = new Gtk.Box({ spacing: 7 });
    head.append(iconPicture(slotArt(mode), 18));
    const text = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0, hexpand: true });
    text.append(label(spot.label, "wb-inv-name"));
    const detail =
      spot.slots.length > 1
        ? `${spot.key} - ${spot.slots.length} modes - ${panelLabel}`
        : `${mode.id} - ${mode.state !== undefined ? `state ${mode.state}` : `variant ${mode.variant}`} - ${panelLabel}`;
    text.append(
      new Gtk.Label({
        label: detail,
        xalign: 0,
        css_classes: ["wb-inv-where"],
        ellipsize: Pango.EllipsizeMode.END,
      }),
    );
    head.append(text);
    head.append(new Gtk.Label({ label: mode.surface, css_classes: ["wb-chip", `wb-chip-${mode.surface}`] }));
    row.append(head);
    if (spot.slots.length > 1) {
      const modes = new Gtk.Box({ spacing: 4, css_classes: ["wb-axis", "wb-spot-modes"] });
      for (const candidate of spot.slots) {
        const modeButton = new Gtk.Button({ label: spotModeLabel(candidate), css_classes: ["wb-axisbtn"] });
        if (candidate.id === mode.id) modeButton.add_css_class("wb-sel");
        modeButton.connect("clicked", () => selectSlot(consumer.id, candidate.id));
        modes.append(modeButton);
      }
      row.append(modes);
    }
    if (selected) row.add_css_class("wb-inv-sel");
    const click = new Gtk.GestureClick();
    click.set_button(1);
    head.add_controller(click);
    click.connect("pressed", () => selectSpot(consumer.id, spot));
    return row;
  }

  function renderConsumers(host: Gtk.Box): void {
    host.append(label(CONSUMERS_INTRO, "wb-inv-notice", true));
    for (const consumer of consumers) {
      const consumerMatch = matches(`${consumer.label} ${consumer.id}`);
      const consumerBox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 2 });
      let visibleSlots = 0;
      for (const panel of consumer.panels) {
        const panelMatch = matches(panel.label);
        const spots = groupUsageSlots(panel.slots);
        const shown = consumerMatch || panelMatch ? spots : filterUsageSpots(spots, search);
        if (shown.length === 0 && search !== "" && !consumerMatch) continue;
        const modeCount = shown.reduce((total, spot) => total + spot.slots.length, 0);
        visibleSlots += modeCount;
        const header = new Gtk.Box({ spacing: 6, css_classes: ["wb-inv-row", "wb-panel"] });
        const title = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0, hexpand: true });
        title.append(label(panel.label, "wb-inv-name"));
        const trigger = panel.trigger === undefined ? "" : ` - opens from ${panel.trigger.slot}`;
        const count = `${shown.length} spot${shown.length === 1 ? "" : "s"}${modeCount === shown.length ? "" : ` - ${modeCount} modes`}`;
        title.append(new Gtk.Label({ label: `${count}${trigger}`, xalign: 0, css_classes: ["wb-inv-where"] }));
        header.append(title);
        const manifestPanel = consumer.manifest.panels.find((entry) => entry.id === panel.id);
        const eligibility = manifestPanel === undefined ? null : addSpotEligibility(manifestPanel);
        if (eligibility?.ok === true) {
          const add = new Gtk.Button({
            label: ADD_SPOT_LABEL,
            css_classes: ["wb-axisbtn", "wb-ghost"],
            tooltip_text: "Add a spot to this panel",
          });
          add.connect("clicked", () => {
            form = { kind: "spot", consumer: consumer.id, panel: panel.id };
            render();
          });
          header.append(add);
        } else {
          const drawn = new Gtk.Label({
            label: "app-drawn",
            css_classes: ["wb-inv-where"],
            tooltip_text: eligibility?.ok === false ? eligibility.reason : APP_DRAWN_PANEL,
          });
          header.append(drawn);
        }
        const panelBox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 2 });
        for (const spot of shown) panelBox.append(spotRow(consumer, panel.label, spot));
        addExpander(consumerBox, `${consumer.id}:${panel.id}`, header, panelBox, true);
      }
      if (visibleSlots === 0 && search !== "" && !consumerMatch) continue;
      for (const script of consumer.scripts) {
        const row = new Gtk.Box({ spacing: 6, css_classes: ["wb-inv-row", "wb-script"] });
        row.append(label(`${script.id} - ${script.group}/${script.variant} (read-only file consumer)`, "wb-inv-where"));
        consumerBox.append(row);
      }
      const consumerHeader = new Gtk.Box({ spacing: 6, css_classes: ["wb-inv-row", "wb-consumer"] });
      const title = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0, hexpand: true });
      title.append(label(consumer.label, "wb-inv-name"));
      title.append(
        new Gtk.Label({
          label: `${consumer.panels.length} panels - ${consumer.panels.reduce((total, panel) => total + panel.slots.length, 0)} slots${consumer.scripts.length > 0 ? ` - ${consumer.scripts.length} scripts` : ""}`,
          xalign: 0,
          css_classes: ["wb-inv-where"],
        }),
      );
      consumerHeader.append(title);
      if (consumerSupportsManifestPanels(consumer)) {
        const newPanel = new Gtk.Button({
          label: ADD_PANEL_LABEL,
          css_classes: ["wb-axisbtn", "wb-ghost"],
          tooltip_text: "Create a panel from standard parts",
        });
        newPanel.connect("clicked", () => {
          form = { kind: "panel", consumer: consumer.id };
          render();
        });
        consumerHeader.append(newPanel);
      } else {
        consumerHeader.append(
          new Gtk.Label({ label: "app-drawn", css_classes: ["wb-inv-where"], tooltip_text: APP_DRAWN_CONSUMER }),
        );
      }
      addExpander(host, consumer.id, consumerHeader, consumerBox, true);
    }
    if (consumers.length === 0) host.append(label(EMPTY_MANIFESTS, "wb-hint", true));
  }

  function renderManifest(host: Gtk.Box): void {
    host.append(label(MANIFEST_INTRO, "wb-inv-notice", true));
    for (const consumer of consumers) {
      const row = new Gtk.Box({ spacing: 6, css_classes: ["wb-inv-row"] });
      row.append(label(consumer.label, "wb-inv-name"));
      if (consumer.id === selectedConsumer) row.add_css_class("wb-inv-sel");
      const click = new Gtk.GestureClick();
      click.set_button(1);
      row.add_controller(click);
      click.connect("pressed", () => {
        selectedConsumer = consumer.id;
        render();
      });
      host.append(row);
    }
    if (consumers.length === 0) host.append(label(EMPTY_MANIFESTS, "wb-hint", true));
  }

  function slotArt(slot: UsageSlot): string {
    const group = engine.groups[slot.group];
    if (group === undefined) return "";
    const style = slot.style ?? engine.styleOf(slot.group, slot.surface);
    if (slot.variant !== undefined) return engine.render(slot.group, slot.variant, slot.surface, style);
    const variant = engine.variantFor(slot.group, slot.state ?? "", slot.surface) ?? Object.keys(group.variants)[0];
    if (variant === undefined) return "";
    return engine.renderState(slot.group, slot.state ?? group.variants[variant]?.state ?? variant, variant, slot.surface, style);
  }

  function renderTree(): void {
    clearHost(treeHost);
    expanders.clear();
    leftTitle.set_label(
      tab === "consumers" ? "Your desktop" : tab === "library" ? "Icons" : "Manifest",
    );
    for (const message of noticesForTree()) {
      treeHost.append(
        new Gtk.Label({ label: message, css_classes: ["wb-inv-notice"], wrap: true, xalign: 0, margin_start: 8, margin_end: 8 }),
      );
    }
    if (tab === "library") renderLibrary(treeHost);
    else if (tab === "consumers") renderConsumers(treeHost);
    else renderManifest(treeHost);
  }

  function noticesForTree(): string[] {
    const out: string[] = [];
    if (descriptor.notice !== null) out.push(descriptor.notice);
    out.push(...libraryNotices);
    if (corpusError !== null) out.push(corpusError);
    return out;
  }

  function setExpanded(open: boolean): void {
    for (const expander of expanders.values()) expander.set_expanded(open);
  }

  // ---- right pane ---------------------------------------------------------
  function showNode(widget: Gtk.Widget): void {
    clearHost(right);
    right.append(widget);
    showingManager = false;
    managerFromSpot = false;
    manager.setBack(null);
  }

  function showManager(): void {
    clearHost(right);
    right.append(manager.widget);
    showingManager = true;
  }

  /** Leave the drawing manager and return to the same consumer/spot (REQ-024). */
  function backToSpot(): void {
    managerFromSpot = false;
    manager.setBack(null);
    showingManager = false;
    form = null;
    render();
  }

  function selectGroup(group: string, style: string, surface: Surface): void {
    selectedGroup = group;
    selectedStyle = style;
    selectedSurface = surface;
    showingManager = false;
    managerFromSpot = false;
    manager.setBack(null);
    form = null;
    render();
  }

  function selectSlot(consumer: string, slot: string): void {
    selectedSlot = { consumer, slot };
    selectedConsumer = consumer;
    showingManager = false;
    managerFromSpot = false;
    manager.setBack(null);
    form = null;
    const lookup = findUsageSlot(consumers, consumer, slot);
    if (lookup !== null) spotStyle = engine.styleOf(lookup.slot.group, lookup.slot.surface);
    render();
  }

  /** Select a spot while keeping the mode already chosen inside it (REQ-025). */
  function selectSpot(consumer: string, spot: UsageSpot): void {
    const current =
      selectedSlot !== null && selectedSlot.consumer === consumer
        ? spot.slots.find((slot) => slot.id === selectedSlot?.slot)
        : undefined;
    const mode = current ?? spot.slots[0];
    if (mode !== undefined) selectSlot(consumer, mode.id);
  }

  function openDrawing(group: string, state: string, style: string, surface: Surface): void {
    selectedGroup = group;
    selectedStyle = style;
    selectedSurface = surface;
    managerFromSpot = false;
    manager.setBack(null);
    form = null;
    manager.showDrawing(group, state, style, surface);
    showManager();
    renderTree();
  }

  /** The state the drawing manager opens for a spot (live key first). */
  function spotDrawingState(lookup: SlotLookup): string {
    const vocabulary = spotStateVocabulary(lookup.slot, engine.slot(lookup.slot.id)?.stateKey);
    return resolveEditState(engine, lookup.slot, vocabulary);
  }

  /** Open the existing drawing manager for a spot, with Back to spot (REQ-024). */
  function showSpotManager(lookup: SlotLookup, mode: "edit" | "newStyle" | "loadArt", style: string): void {
    const state = spotDrawingState(lookup);
    managerFromSpot = true;
    manager.setBack(() => backToSpot());
    manager.showDrawing(lookup.slot.group, state, style, lookup.slot.surface);
    if (mode === "newStyle") engine.beginNewStyle();
    else if (mode === "loadArt") engine.beginStyleDrop(lookup.slot.group, lookup.slot.surface, style);
    manager.rerender();
    showManager();
    render();
  }

  function openAssignForGroup(group: string, surface: Surface): void {
    const slots = usage[group] ?? [];
    const first = slots.find((slot) => slot.surface === surface) ?? slots[0];
    if (first !== undefined) {
      tab = "consumers";
      selectSlot(first.consumer, first.id);
      return;
    }
    const compatible = consumers
      .flatMap((consumer) => consumer.panels.flatMap((panel) => panel.slots))
      .find((slot) => groupsServing(engine.groups, slot.surface).includes(group));
    if (compatible !== undefined) {
      tab = "consumers";
      selectSlot(compatible.consumer, compatible.id);
      return;
    }
    showToast(NO_COMPATIBLE_SLOT);
  }

  /** The build-time code names the app registry declares. */
  function registryValues(consumerId: string): readonly string[] {
    return manifestLoad.registries[consumerId]?.values ?? [];
  }

  /**
   * Write the prepared edit to the app checkout (uncommitted): the authored
   * YAML, plus the generated `icon-consumer.json` and any merged
   * `consumer-registry.json` when the app ships them. Never commits or tags.
   */
  function writePrepared(consumerId: string, prepared: PreparedManifest): AssignResult {
    const source = manifestLoad.sources[consumerId];
    if (source?.checkout === undefined) {
      return {
        ok: true,
        yaml: prepared.yaml,
        ...(prepared.json === undefined ? {} : { json: prepared.json }),
        ...(prepared.registryJson === undefined ? {} : { registryJson: prepared.registryJson }),
        prepared,
      };
    }
    const yamlPath = `${source.checkout}/icon-consumer.yaml`;
    const jsonPath = `${source.checkout}/icon-consumer.json`;
    const registryPath = `${source.checkout}/consumer-registry.json`;
    try {
      if (!GLib.file_set_contents(yamlPath, prepared.yaml)) throw new Error("write refused");
      let wroteJson: string | undefined;
      if (prepared.json !== undefined && GLib.file_test(jsonPath, GLib.FileTest.EXISTS)) {
        if (!GLib.file_set_contents(jsonPath, prepared.json)) throw new Error(`could not write ${jsonPath}`);
        wroteJson = prepared.json;
      }
      let wroteRegistry: string | undefined;
      if (prepared.registryJson !== undefined && GLib.file_test(registryPath, GLib.FileTest.EXISTS)) {
        if (!GLib.file_set_contents(registryPath, prepared.registryJson)) {
          throw new Error(`could not write ${registryPath}`);
        }
        wroteRegistry = prepared.registryJson;
      }
      return {
        ok: true,
        yaml: prepared.yaml,
        ...(wroteJson === undefined ? {} : { json: wroteJson }),
        ...(wroteRegistry === undefined ? {} : { registryJson: wroteRegistry }),
        prepared,
        path: yamlPath,
      };
    } catch (error) {
      return {
        ok: true,
        yaml: prepared.yaml,
        ...(prepared.json === undefined ? {} : { json: prepared.json }),
        ...(prepared.registryJson === undefined ? {} : { registryJson: prepared.registryJson }),
        prepared,
        message: `could not write ${yamlPath}: ${String(error)}`,
      };
    }
  }

  function prepareAssignment(group: string): AssignResult {
    if (selectedSlot === null) return { ok: false, message: "No spot selected." };
    const lookup = findUsageSlot(consumers, selectedSlot.consumer, selectedSlot.slot);
    if (lookup === null) return { ok: false, message: "The selected spot is no longer in the app's manifest." };
    const vocabulary = spotStateVocabulary(lookup.slot, engine.slot(lookup.slot.id)?.stateKey);
    const guard = stateVocabularyGuard(engine.groups, group, vocabulary);
    if (!guard.ok) return { ok: false, message: guard.message ?? "This group does not draw the spot's state." };
    const prepared = prepareSlotEdit(lookup.consumer.manifest, lookup.slot.id, group, engine.groups);
    if (!prepared.ok) return { ok: false, message: prepared.reason };
    return writePrepared(lookup.consumer.id, prepared.prepared);
  }

  function prepareSpot(consumerId: string, panelId: string, spec: AddSpotSpec): AssignResult {
    const consumer = consumers.find((entry) => entry.id === consumerId);
    if (consumer === undefined) return { ok: false, message: "That app is no longer loaded." };
    const prepared = prepareAddSpot(
      consumer.manifest,
      panelId,
      spec,
      engine.groups,
      manifestLoad.registries[consumerId],
    );
    if (!prepared.ok) return { ok: false, message: prepared.reason };
    return writePrepared(consumerId, prepared.prepared);
  }

  function preparePanel(consumerId: string, spec: AddPanelSpec): AssignResult {
    const consumer = consumers.find((entry) => entry.id === consumerId);
    if (consumer === undefined) return { ok: false, message: "That app is no longer loaded." };
    const prepared = prepareAddPanel(
      consumer.manifest,
      spec,
      engine.groups,
      manifestLoad.registries[consumerId],
    );
    if (!prepared.ok) return { ok: false, message: prepared.reason };
    return writePrepared(consumerId, prepared.prepared);
  }

  /**
   * Apply is an additional action after Prepare: the authored edit already
   * sits in the checkout; this writes the same validated manifest to the
   * runtime projection and restarts the bar (for non-bar apps: next launch).
   */
  function applyEdit(consumerId: string, prepared: PreparedManifest) {
    return applyToDesktop(
      consumerId,
      prepared,
      engine.groups,
      manifestLoad.registries[consumerId],
    );
  }

  function showInspector(): void {
    const active = form;
    if (active !== null && tab === "consumers") {
      const consumer = consumers.find((entry) => entry.id === active.consumer);
      if (consumer === undefined) {
        form = null;
      } else if (active.kind === "spot") {
        const panel = consumer.panels.find((entry) => entry.id === active.panel);
        if (panel === undefined) {
          form = null;
        } else {
          showNode(
            addSpotForm({
              consumer,
              panel,
              corpus: engine.groups,
              values: registryValues(consumer.id),
              actions: consumerActions(manifestLoad.registries[consumer.id]),
              onPrepare: (spec) => prepareSpot(consumer.id, panel.id, spec),
              onApply: (prepared) => applyEdit(consumer.id, prepared),
              onCancel: () => {
                form = null;
                render();
              },
            }),
          );
          return;
        }
      } else {
        showNode(
          addPanelForm({
            consumer,
            corpus: engine.groups,
            values: registryValues(consumer.id),
            actions: consumerActions(manifestLoad.registries[consumer.id]),
            onPrepare: (spec) => preparePanel(consumer.id, spec),
            onApply: (prepared) => applyEdit(consumer.id, prepared),
            onCancel: () => {
              form = null;
              render();
            },
          }),
        );
        return;
      }
    }
    if (tab === "manifest") {
      const consumer = consumers.find((entry) => entry.id === selectedConsumer) ?? consumers[0];
      const text = consumer === undefined ? EMPTY_MANIFESTS : manifestYaml(consumer.manifest);
      showNode(
        new Gtk.ScrolledWindow({
          hscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
          vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
          hexpand: true,
          vexpand: true,
          child: new Gtk.Label({ label: text, selectable: true, xalign: 0, wrap: true, css_classes: ["wb-code"] }),
        }),
      );
      return;
    }
    if (tab === "consumers") {
      const lookup = selectedSlot === null ? null : findUsageSlot(consumers, selectedSlot.consumer, selectedSlot.slot);
      if (lookup === null) {
        showNode(emptyInspector());
        return;
      }
      const style =
        spotStyle !== null && engine.stylesOf(lookup.slot.group).includes(spotStyle)
          ? spotStyle
          : engine.styleOf(lookup.slot.group, lookup.slot.surface);
      showNode(
        slotInspector({
          engine,
          corpus: engine.groups,
          lookup,
          style,
          onStyle: (next) => {
            spotStyle = next;
            render();
          },
          onUseStyle: (next) => {
            if (!engine.applyStyle(lookup.slot.group, next, lookup.slot.surface)) {
              showToast(`${next} cannot render on ${lookup.slot.surface}`);
              return;
            }
            spotStyle = next;
            refreshAll();
            showToast(stagedStyleToast(lookup.slot.surface, next));
          },
          onAddStyle: () => showSpotManager(lookup, "newStyle", style),
          onLoadArt: (next) => showSpotManager(lookup, "loadArt", next),
          onEditDrawing: (state, next) => {
            managerFromSpot = true;
            manager.setBack(() => backToSpot());
            manager.showDrawing(lookup.slot.group, state, next, lookup.slot.surface);
            showManager();
            render();
          },
          onOpenLibrary: (group, surface) => {
            tab = "library";
            selectGroup(group, engine.styleOf(group, surface), surface);
          },
          onPrepare: (group) => prepareAssignment(group),
          onApply: (prepared) => applyEdit(lookup.consumer.id, prepared),
          onAddSpot: (panelId) => {
            form = { kind: "spot", consumer: lookup.consumer.id, panel: panelId };
            render();
          },
        }),
      );
      return;
    }
    const group = currentGroup();
    if (group === null) {
      showNode(emptyInspector());
      return;
    }
    showNode(
      groupInspector({
        engine,
        group,
        style: selectedStyle,
        surface: selectedSurface,
        onStyle: (style) => selectGroup(group.id, style, selectedSurface),
        onDrawing: (state, style) => openDrawing(group.id, state, style, selectedSurface),
        onOpenSlot: (slot) => {
          tab = "consumers";
          selectSlot(slot.consumer, slot.id);
        },
        onAssign: (id, surface) => openAssignForGroup(id, surface),
        onChanged: () => refreshAll(),
        onToast: (message) => showToast(message),
      }),
    );
  }

  function render(): void {
    leftTitle.set_label(tab === "consumers" ? CONSUMERS_HEADING : tab === "manifest" ? MANIFEST_HEADING : LIBRARY_HEADING);
    for (const [id, button] of tabButtons) {
      if (id === tab) button.add_css_class("wb-sel");
      else button.remove_css_class("wb-sel");
    }
    ensureSelection();
    renderTree();
    if (showingManager && (tab === "library" || managerFromSpot)) {
      // The drawing manager stays the right pane; the tree re-rendered above.
      showManager();
      return;
    }
    showInspector();
  }

  // ---- footer / save ------------------------------------------------------
  /** The target the current inputs came from (spine paths are unambiguous). */
  function currentTarget(): "repo" | "installed" {
    return isSpinePath(props.inputs().iconsYaml) ? "installed" : "repo";
  }

  function syncTargetFooter(): void {
    const target = currentTarget();
    targetLabel.set_label(targetFooterLabel(target, props.repoRoot()));
    promotionLabel.set_label(savePromotionNote(target));
  }

  /** Persist a chosen target and let the editor reload the corpus/show. */
  function changeTarget(next: SavedTarget): void {
    if (next.kind === "repo" && !isValidRepoRoot(next.root)) {
      showToast(TARGET_INVALID_REPO);
      return;
    }
    const error = props.onChangeTarget(next);
    if (error !== null) {
      showToast(error);
      return;
    }
    showToast(
      next.kind === "repo"
        ? `edit target: repo ${next.root} - corpus reloaded`
        : "edit target: installed spine (temporary) - corpus reloaded",
    );
  }

  async function chooseRepoRoot(): Promise<void> {
    const dialog = new Gtk.FileDialog({ title: TARGET_CHOOSE_REPO_LABEL });
    let file: Gio.File | null = null;
    try {
      file = await dialog.select_folder(null, null);
    } catch {
      // The chooser was cancelled; keep the current target.
      return;
    }
    const path = file === null ? null : file.get_path();
    if (path === null) return;
    changeTarget({ kind: "repo", root: path });
  }

  function syncFooter(): void {
    const model = engine.footer();
    stagedLabel.set_label(model.text);
    reviewButton.set_label(model.reviewLabel);
    saveButton.set_sensitive(model.saveEnabled);
    discardButton.set_sensitive(model.discardEnabled);
    syncTargetFooter();
    // The write only happens on Save, so make the pending state visible on the
    // button itself, not just in the count (BUG-006).
    if (model.saveStaged) {
      saveButton.add_css_class("wb-save-staged");
      saveButton.set_label("Save & regenerate •");
      saveButton.set_tooltip_text("staged changes are written when you save");
    } else {
      saveButton.remove_css_class("wb-save-staged");
      saveButton.set_label("Save & regenerate");
      saveButton.set_tooltip_text(null);
    }
  }

  function refreshDrawer(): void {
    clearHost(sentences);
    const model = engine.drawer();
    if (model.sentences.length === 0) {
      sentences.append(label("nothing staged", "wb-hint"));
    }
    for (const op of model.sentences) {
      sentences.append(label(`${op.kind === "delete" ? "- " : "+ "}${op.sentence}`, "wb-sent", true));
    }
    diff.set_label(model.yaml);
  }

  function refreshAll(): void {
    reloadManifests();
    const built = buildLibrary(engine.groups, taxonomy, usage);
    library = built.sections;
    libraryNotices = [...manifestNotices, ...categoryNotices, ...built.notices];
    render();
    syncFooter();
    refreshDrawer();
  }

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
    drawerRevealer.set_reveal_child(true);
    if (result.ok) engine.captureSnapshot(current.iconsYaml, current.templateRoot);
    refreshAll();
    if (result.ok) {
      const warnings = [...(route.warning === undefined ? [] : [route.warning]), ...(result.warnings ?? [])];
      const suffix = warnings.length > 0 ? ` | warning: ${warnings.join(" | ")}` : "";
      status.set_label(`done - ${result.pipeline.join(" -> ")} - the desktop now runs your icons${suffix}`);
      showToast(warnings.length > 0 ? `saved (${warnings.length} warning) - see the drawer` : "saved -> runtime regenerated -> apps refreshed");
      props.onSaved();
    } else {
      status.set_label(`save failed: ${result.error ?? "unknown error"}`);
      showToast("save failed - staging is intact");
    }
  }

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

  const overlay = new Gtk.Overlay({ vexpand: true });
  const stack = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, hexpand: true, vexpand: true });
  stack.append(body);
  stack.append(notice);
  overlay.set_child(stack);
  overlay.add_overlay(toast);
  root.append(overlay);
  root.append(drawerRevealer);
  root.append(footer);

  // The descriptor changes are observed exactly as before; the manifests get
  // the same debounce so a provisioning rewrite repoints the consumers tree.
  const layoutPath = layoutDescriptorPath();
  let monitorTimer = 0;
  function scheduleRefresh(): void {
    if (monitorTimer !== 0) GLib.source_remove(monitorTimer);
    monitorTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 220, () => {
      monitorTimer = 0;
      descriptor = readWorkbenchDescriptor();
      engine.setLayout(descriptor.layout);
      reloadManifests();
      render();
      return GLib.SOURCE_REMOVE;
    });
  }
  let layoutMonitor: Gio.FileMonitor | null = null;
  try {
    const layoutDir = GLib.path_get_dirname(layoutPath);
    const directory = Gio.File.new_for_path(
      GLib.file_test(layoutDir, GLib.FileTest.IS_DIR) ? layoutDir : layoutPath,
    );
    layoutMonitor = GLib.file_test(layoutDir, GLib.FileTest.IS_DIR)
      ? directory.monitor_directory(Gio.FileMonitorFlags.NONE, null)
      : directory.monitor_file(Gio.FileMonitorFlags.NONE, null);
    layoutMonitor.connect("changed", () => scheduleRefresh());
  } catch (error) {
    console.warn(`ags-icme: cannot watch ${layoutPath}: ${String(error)}`);
  }

  createEffect(() => {
    props.show();
    props.inputs().iconsYaml;
    loadCorpus();
  });
  createEffect(() => {
    engine.setPalette(props.palette());
    refreshAll();
  });
  createEffect(() => {
    const message = props.notice();
    notice.set_label(corpusError ?? message ?? "");
    notice.set_visible(corpusError !== null || message !== null);
  });

  loadCorpus();
  syncFooter();
  refreshDrawer();
  return root;
}
