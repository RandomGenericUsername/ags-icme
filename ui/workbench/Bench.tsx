// The new workbench view (REQ-150 6.1). ONE screen, written to the approved
// mockup rather than the retired library/consumers tabs:
//
//   sidebar  : "Your desktop" - the places (bar rows + panels as chevrons)
//              "Icons"       - the icon families
//   pane     : a PLACE says only what icon it shows; an ICON owns how it draws
//   footer   : staged changes + save
//
// The data layer is the same engine (corpus, category styles, substitutes);
// this module is the interface, deliberately separate from Workbench.ts so the
// old screen stays untouched until the switch is proven.

import { createEffect } from "ags";
import { Gtk } from "ags/gtk4";
import GdkPixbuf from "gi://GdkPixbuf?version=2.0";
import Gio from "gi://Gio?version=2.0";
import GLib from "gi://GLib?version=2.0";
import Pango from "gi://Pango?version=1.0";
import type { WorkbenchProps } from "./Workbench";
import {
  label,
  manifestText,
  readManifestFiles,
  readWorkbenchCategories,
  readWorkbenchDescriptor,
  saveRouting,
} from "./Workbench";
import {
  Workbench,
  artFromShow,
  buildCorpus,
  opacityTokenForAttr,
  type WorkbenchStagingSnapshot,
} from "../../lib/workbench/engine.ts";
import { substitute, tokenFamily } from "../../lib/substitute.ts";
import { TOKEN_ROLES } from "../../lib/workbench/art.ts";
import {
  OPACITY_ATTRS,
  extractShapes,
  mapClickToPixbuf,
  rewriteWithIdColors,
  shapeIdFromPixel,
  withHatchDefs,
  withHighlight,
  type OpacityAttr,
  type ShapeInfo,
} from "../../lib/svg.ts";
import { readManifestRows } from "../../lib/workbench/manifest-read.ts";
import {
  buildLibrary,
  buildUsage,
  findUsageSlot,
  loadConsumerManifests,
  prepareSlotEdit,
  type LibraryGroup,
  type LibrarySection,
  type UsageConsumer,
  type UsageSlot,
} from "../../lib/workbench/manifests.ts";
import { validatePreparedManifest } from "../../lib/workbench/apply.ts";
import {
  consumerProjectionYamlPath,
  manifestPersistenceWrites,
} from "../../lib/workbench/persist.ts";
import {
  iconIdFromName,
  prepareSvgImport,
  representativeVariantForState,
  styleNameError,
  validateNewIcon,
} from "../../lib/workbench/create.ts";
import { tokenizeForeground } from "../../lib/workbench/serialize.ts";
import { groupInspector } from "./Inspector";
import { applyToDesktop } from "./apply-gio.ts";
import { iconPicture, rasterizeSvg, textureForSvg } from "./glyph.ts";
import { createWorkbenchWriter } from "./save-gio.ts";
import {
  colorChangeStatus,
  opacityChangeStatus,
  revertedStatus,
  styleColorChangeStatus,
  styleOpacityChangeStatus,
  styleRuleRemovedStatus,
  targetFooterLabel,
} from "../../lib/workbench/copy.ts";
import { paletteFingerprint } from "../../lib/palette.ts";
import { parseVocabularyRoles } from "../../lib/workbench/vocabulary.ts";
import { parseOpacityDraft } from "../../lib/workbench/opacity.ts";
import { isSpinePath, mtimeOf, resolveTargets, vocabularyPathFor } from "../../lib/inputs.ts";

const SHAPE_PREVIEW_SIZE = 270;
const SHAPE_ID_SIZE = 300;
const SHAPE_HOVER_COLOR = "#8f9ad0";
const SHAPE_SELECT_COLOR = "#b9c3ff";
const SHAPE_HOVER_WIDTH = 16;
const SHAPE_SELECT_WIDTH = 28;
// Fixed status geometry: wrapping status/error labels keep a stable height so
// text changes (apply/revert/error) can never resize the right pane.
const STATUS_LINES = 3;
const STATUS_HEIGHT = 54;
const ERROR_LINES = 2;
const ERROR_HEIGHT = 34;

function button(text: string, css: string | string[], onClick: () => void): Gtk.Button {
  const control = new Gtk.Button({ label: text, css_classes: Array.isArray(css) ? css : [css] });
  control.connect("clicked", onClick);
  return control;
}

type SvgPickResult = { fileName: string; text: string };
type SvgPickerEntry = { kind: "dir" | "file"; name: string; path: string };

/** Last folder the in-window picker showed (module state, like a dialog's memory). */
let lastSvgPickerDir = "";

function pickerErrorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Synchronous folder read: folders first, then *.svg files, alphabetical. */
function readSvgDirectory(dir: string): { ok: true; entries: SvgPickerEntry[] } | { ok: false; error: string } {
  const folders: SvgPickerEntry[] = [];
  const files: SvgPickerEntry[] = [];
  try {
    const enumerator = Gio.File.new_for_path(dir).enumerate_children(
      "standard::name,standard::type",
      Gio.FileQueryInfoFlags.NONE,
      null,
    );
    try {
      let info = enumerator.next_file(null);
      while (info !== null) {
        const name = info.get_name();
        if (!name.startsWith(".")) {
          const path = GLib.build_filenamev([dir, name]);
          let type = info.get_file_type();
          if (type === Gio.FileType.SYMBOLIC_LINK) {
            try {
              type = Gio.File.new_for_path(path).query_file_type(Gio.FileQueryInfoFlags.NONE, null);
            } catch {
              // A dangling link is simply not listed.
            }
          }
          if (type === Gio.FileType.DIRECTORY) folders.push({ kind: "dir", name, path });
          else if (type === Gio.FileType.REGULAR && name.toLowerCase().endsWith(".svg")) {
            files.push({ kind: "file", name, path });
          }
        }
        info = enumerator.next_file(null);
      }
    } finally {
      try {
        enumerator.close(null);
      } catch {
        // Closing a failed enumeration must not hide the listing result.
      }
    }
  } catch (error) {
    return { ok: false, error: pickerErrorText(error) };
  }
  const byName = (left: SvgPickerEntry, right: SvgPickerEntry): number =>
    left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
  folders.sort(byName);
  files.sort(byName);
  return { ok: true, entries: [...folders, ...files] };
}

type TokenFieldLike = { token: string; family?: string; value: string };

type ShapeColorState =
  | { kind: "automatic" }
  | { kind: "role"; role: string }
  | { kind: "computed" }
  | { kind: "fixed"; literal: string };

interface ShapeOpacityEntry {
  attr: OpacityAttr;
  token: string;
  value: string;
}

function isAutomaticInkToken(token: string | null): boolean {
  return token === "COLOR_FOREGROUND" || token === "COLOR_JOIN";
}

function shapeAttrValue(element: string, attr: string): string | null {
  const match = new RegExp(`\\b${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(element);
  return match ? (match[1] ?? match[2] ?? null) : null;
}

function opacityPlaceholderToken(raw: string | null): string | null {
  if (raw === null) return null;
  const match = /\{\{(\w+)\}\}/.exec(raw);
  return match ? match[1] : null;
}

function shapeOpacityOn(shape: ShapeInfo, fields: ReadonlyArray<TokenFieldLike>): ShapeOpacityEntry[] {
  const entries: ShapeOpacityEntry[] = [];
  for (const attr of OPACITY_ATTRS) {
    const token = opacityPlaceholderToken(shapeAttrValue(shape.element, attr));
    if (token === null) continue;
    const field = fields.find(
      (entry) => entry.token === token && (entry.family === undefined || entry.family === "opacity"),
    );
    entries.push({ attr, token, value: field?.value ?? "1" });
  }
  return entries;
}

function shapeInitialOpacity(
  shape: ShapeInfo,
  fields: ReadonlyArray<TokenFieldLike>,
): { attr: OpacityAttr; value: string } | null {
  const placeholders = shapeOpacityOn(shape, fields);
  if (placeholders.length > 0) return { attr: placeholders[0].attr, value: placeholders[0].value };
  for (const attr of OPACITY_ATTRS) {
    const raw = shapeAttrValue(shape.element, attr);
    if (raw === null || opacityPlaceholderToken(raw) !== null) continue;
    const trimmed = raw.trim();
    if (trimmed === "") continue;
    const number = Number(trimmed);
    if (Number.isFinite(number) && number >= 0 && number <= 1) return { attr, value: trimmed };
  }
  return null;
}

function shapeOpacityValueOn(
  shape: ShapeInfo,
  attr: OpacityAttr,
  fields: ReadonlyArray<TokenFieldLike>,
): string | null {
  const raw = shapeAttrValue(shape.element, attr);
  if (raw === null) return null;
  const token = opacityPlaceholderToken(raw);
  if (token !== null) {
    const field = fields.find((entry) => entry.token === token);
    return field?.value ?? "1";
  }
  const trimmed = raw.trim();
  return trimmed === "" ? null : trimmed;
}

function shapeColorState(shape: ShapeInfo, fields: ReadonlyArray<TokenFieldLike>): ShapeColorState {
  if (shape.placeholder === null) return { kind: "fixed", literal: shape.literal ?? "none" };
  if (isAutomaticInkToken(shape.placeholder)) return { kind: "automatic" };
  const field = fields.find(
    (entry) =>
      entry.token === shape.placeholder && (entry.family === undefined || entry.family === "color"),
  );
  if (field !== undefined && field.value !== "") return { kind: "role", role: field.value };
  return { kind: "computed" };
}

function fixedLiteralLabel(literal: string): string {
  return literal === "" || literal === "none" ? "no color" : literal;
}

function colorStateLabel(state: ShapeColorState): string {
  switch (state.kind) {
    case "automatic":
      return "automatic surface ink";
    case "role":
      return state.role;
    case "computed":
      return "computed";
    case "fixed":
      return fixedLiteralLabel(state.literal);
  }
}

/** Human label for a before→after transition (fixed colors keep their prefix). */
function transitionColorLabel(state: ShapeColorState): string {
  if (state.kind === "fixed") {
    return state.literal === "" || state.literal === "none"
      ? "no color"
      : `fixed ${state.literal}`;
  }
  return colorStateLabel(state);
}

function transitionColorText(color: string): string {
  return color === "" ? "automatic surface ink" : color;
}

function uniqueTransitionLabel(labels: ReadonlyArray<string>): string {
  const unique = [...new Set(labels)];
  if (unique.length === 0) return "none";
  if (unique.length <= 3) return unique.join(", ");
  return `${unique.slice(0, 3).join(", ")}, +${unique.length - 3} more`;
}

function colorStateBadge(state: ShapeColorState): string {
  switch (state.kind) {
    case "automatic":
      return "automatic surface ink";
    case "role":
      return `color: ${state.role}`;
    case "computed":
      return "computed";
    case "fixed":
      return `fixed color — ${fixedLiteralLabel(state.literal)}`;
  }
}

function shapeColorSummary(
  shape: ShapeInfo,
  fields: ReadonlyArray<TokenFieldLike>,
): { text: string; muted: boolean } {
  const state = shapeColorState(shape, fields);
  let text: string;
  switch (state.kind) {
    case "automatic":
      text = "automatic surface ink";
      break;
    case "role":
      text = `color: ${state.role}`;
      break;
    case "computed":
      text = "computed";
      break;
    case "fixed":
      text = `fixed ${fixedLiteralLabel(state.literal)}`;
      break;
  }
  for (const opacity of shapeOpacityOn(shape, fields)) {
    text += ` · opacity ${opacity.value}`;
  }
  return { text, muted: state.kind === "fixed" || state.kind === "computed" };
}

function pendingColorMatches(state: ShapeColorState, pending: string | null): boolean {
  if (pending === null) return false;
  if (pending === "") return state.kind === "automatic";
  return state.kind === "role" && state.role === pending;
}

/** Human label for a hidden token part (never show `{{TOKEN}}` in the UI). */
function humanTokenPart(token: string): string {
  const rest = token.replace(/^(COLOR|OPACITY)_/, "");
  const words = rest.toLowerCase().split("_").filter(Boolean);
  if (words.length === 0) return "Color";
  const first = words[0];
  return [first[0].toUpperCase() + first.slice(1), ...words.slice(1)].join(" ");
}

/** Human summary for a style rule, e.g. "Background · surface_container_high". */
function styleMappingSummary(token: string, value: string): string {
  if (tokenFamily(token) === "opacity") return `opacity ${value}`;
  return `${humanTokenPart(token)} · ${value}`;
}

export function BenchView(props: WorkbenchProps): Gtk.Widget {
  let descriptor = readWorkbenchDescriptor();
  let manifestLoad = loadConsumerManifests(readManifestFiles().files);
  let consumers: UsageConsumer[] = buildUsage(manifestLoad.manifests);
  let library: LibrarySection[] = [];
  let corpusTarget: string | null = null;

  const engine = new Workbench({
    palette: props.palette(),
    onBusy: props.onBusy,
    layout: descriptor.layout,
    mtimeOf,
  });

  let selectedSlot: UsageSlot | null = null;
  let selectedPanelLabel = "";
  let selectedConsumerLabel = "";
  let selectedGroup: string | null = null;
  let selectedStyle = "default";
  let selectedState: string | null = null;
  type MenuEntry = {
    text: string;
    selected?: boolean;
    note?: boolean;
    hint?: string;
    swatch?: string | null;
    onPick?: () => void;
  };
  let openMenu: { trigger: Gtk.Widget; items: MenuEntry[]; title?: string; width: number } | null = null;
  /** In-window SVG picker (REQ-150): native dialogs crash on this layer shell. */
  let pendingSvgPick: ((picked: SvgPickResult) => void) | null = null;
  let svgPickerOpen = false;
  let svgPickerDir = "";
  let svgPickerInput = "";
  let svgPickerError = "";
  let svgPickerEntries: SvgPickerEntry[] = [];
  /**
   * Graphical shape editor state for the selected drawing: null = no shape,
   * "all" = the whole drawing, number = one shape id.
   */
  let shapeSelection: "all" | number | null = null;
  let addDrawingKey = "";
  /** Color/opacity editor tab. */
  let addMode: "color" | "opacity" = "color";
  /** Apply scope in the color/opacity editor (REQ-029): drawing or style. */
  let applyScope: "drawing" | "style" = "drawing";
  /**
   * Pending color choice for the selected target: null = none picked yet,
   * "" = automatic surface ink, else a palette role. Preserved across Apply
   * so the chosen color stays highlighted.
   */
  let pendingColor: string | null = null;
  let addAttr: OpacityAttr = "fill-opacity";
  let addValue = "0.5";
  let addError = "";
  /**
   * Last immediate apply in this pane session (REQ-031): the exact
   * pre-apply staging snapshot + transition copy for the inline Revert.
   */
  type LastAppliedChange = {
    key: string;
    mode: "color" | "opacity";
    snapshot: WorkbenchStagingSnapshot;
    appliedStatus: string;
    revertedStatusText: string;
    previousPendingColor: string | null;
    previousAddValue: string;
    previousAddAttr: OpacityAttr;
  };
  let lastApplied: LastAppliedChange | null = null;
  let lastReverted: { key: string; mode: "color" | "opacity"; status: string } | null = null;
  /** Status after removing a style rule (BUG-011), shown until the next edit. */
  let styleRemoveStatus: { group: string; style: string; text: string } | null = null;
  /** Selection identity the pending choices were initialized for. */
  let editorSelectionKey = "";
  /** Live-opacity typing: restore the entry caret across an idle rebuild. */
  let pendingTypingCaret: number | null = null;
  let typingRenderQueued = false;
  /** Right-pane identity + pending vertical scroll restore across rebuilds. */
  let rightPaneKey: string | null = null;
  let pendingRightScroll: { changedId: number; value: number } | null = null;
  /** Offscreen ID-buffer pixbufs keyed by the raw template bytes. */
  const shapeIdCache = new Map<string, GdkPixbuf.Pixbuf | null>();
  /**
   * 2a — New icon wizard. Single screen; leaving via Cancel or selecting a
   * place/icon resets the draft (nothing is staged until Create icon).
   */
  type DraftDrawing = { state: string; svg: string; fileName: string };
  let newIconOpen = false;
  let newIconName = "";
  let newIconError = "";
  let newIconSurfaces: Record<"wallpaper" | "dark-glass" | "solid", boolean> = {
    wallpaper: true,
    "dark-glass": true,
    solid: false,
  };
  let newIconDrawings: DraftDrawing[] = [{ state: "default", svg: "", fileName: "" }];
  /** 3a — inline Add style form on the icon page. */
  let addStyleOpen = false;
  let addStyleGroup: string | null = null;
  let addStyleName = "";
  let addStyleError = "";
  let addStyleRows: Array<{ state: string; svg: string; fileName: string }> = [];
  let status: Gtk.Label;

  function resetSvgPicker(): void {
    pendingSvgPick = null;
    svgPickerOpen = false;
    svgPickerDir = "";
    svgPickerInput = "";
    svgPickerError = "";
    svgPickerEntries = [];
  }

  function resetNewIconDraft(): void {
    resetSvgPicker();
    newIconOpen = false;
    newIconName = "";
    newIconError = "";
    newIconSurfaces = { wallpaper: true, "dark-glass": true, solid: false };
    newIconDrawings = [{ state: "default", svg: "", fileName: "" }];
  }

  function resetAddStyleDraft(): void {
    resetSvgPicker();
    addStyleOpen = false;
    addStyleGroup = null;
    addStyleName = "";
    addStyleError = "";
    addStyleRows = [];
  }

  function resetAddDraft(): void {
    shapeSelection = null;
    addMode = "color";
    applyScope = "drawing";
    pendingColor = null;
    addAttr = "fill-opacity";
    addValue = "0.5";
    addError = "";
    editorSelectionKey = "";
    lastApplied = null;
    lastReverted = null;
    styleRemoveStatus = null;
  }

  function idPixbufFor(template: string): GdkPixbuf.Pixbuf | null {
    const cached = shapeIdCache.get(template);
    if (cached !== undefined) return cached;
    try {
      const pixbuf = rasterizeSvg(rewriteWithIdColors(template), SHAPE_ID_SIZE);
      if (shapeIdCache.size > 24) shapeIdCache.clear();
      shapeIdCache.set(template, pixbuf);
      return pixbuf;
    } catch {
      shapeIdCache.set(template, null);
      return null;
    }
  }

  const root = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-root"], hexpand: true, vexpand: true });
  const top = new Gtk.Box({ spacing: 10, css_classes: ["wb-top"] });
  top.append(new Gtk.Label({ label: "Icon Workbench", css_classes: ["wb-brand"] }));
  top.append(new Gtk.Label({ label: "your desktop's icons, in one place", css_classes: ["wb-meta"] }));
  top.append(new Gtk.Box({ hexpand: true }));
  root.append(top);

  const body = new Gtk.Paned({ orientation: Gtk.Orientation.HORIZONTAL, hexpand: true, vexpand: true, css_classes: ["wb-inv-body"] });
  const side = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, width_request: 330, css_classes: ["wb-inv-left"], vexpand: true });
  const sideScroll = new Gtk.ScrolledWindow({ hscrollbar_policy: Gtk.PolicyType.NEVER, vscrollbar_policy: Gtk.PolicyType.AUTOMATIC, hexpand: true, vexpand: true });
  const sideHost = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 2, css_classes: ["wb-inv-tree"] });
  sideScroll.set_child(sideHost);
  side.append(sideScroll);

  const right = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-manager-inner"], hexpand: true, vexpand: true });
  const rightScroll = new Gtk.ScrolledWindow({ hscrollbar_policy: Gtk.PolicyType.NEVER, vscrollbar_policy: Gtk.PolicyType.AUTOMATIC, hexpand: true, vexpand: true, css_classes: ["wb-manager-pane"] });
  rightScroll.set_child(right);
  body.set_start_child(side);
  body.set_end_child(rightScroll);
  body.set_position(330);
  body.set_resize_start_child(false);
  body.set_shrink_start_child(false);
  root.append(body);

  const footer = new Gtk.Box({ spacing: 8, css_classes: ["wb-footer"] });
  const targetLabel = new Gtk.Label({ label: "", css_classes: ["wb-meta"], ellipsize: Pango.EllipsizeMode.END });
  footer.append(targetLabel);
  footer.append(new Gtk.Box({ hexpand: true }));
  status = new Gtk.Label({ label: "", css_classes: ["wb-status"], xalign: 0, wrap: true });
  footer.append(status);
  const reload = button("Reload", "wb-ghost", () => {
    engine.discard();
    lastApplied = null;
    lastReverted = null;
    styleRemoveStatus = null;
    props.onReload?.();
    loadCorpus();
    reloadManifests();
    renderAll();
    toast("reloaded from disk");
  });
  footer.append(reload);
  const discard = button("Discard", "wb-ghost", () => {
    engine.discard();
    lastApplied = null;
    lastReverted = null;
    styleRemoveStatus = null;
    renderAll();
    toast("staging discarded - the desktop never changed");
  });
  footer.append(discard);
  const save = button("Save & regenerate", "wb-savebtn", () => void saveAll());
  footer.append(save);
  const promoteSteps: MenuEntry[] = [
    { text: "1. Commit the drawings and rows to the icons repo and tag the next version", note: true },
    { text: "2. Refresh the color-role list every app reads", note: true },
    { text: "3. Update the installer pin to that tag", note: true },
    { text: "4. Run every check", note: true },
    { text: "Not automated yet: this is the exact chain, and the bench never writes the tag for you.", note: true },
  ];
  const promote = button("Package as release", "wb-ghost", () =>
    openDropdown(promote, promoteSteps, 420, "Package as release"),
  );
  footer.append(promote);
  root.append(footer);

  const toastLabel = new Gtk.Label({ label: "", css_classes: ["wb-toastlabel"], wrap: true });
  const toastRevealer = new Gtk.Revealer({ transition_type: Gtk.RevealerTransitionType.CROSSFADE, reveal_child: false });
  toastRevealer.set_child(toastLabel);
  toastRevealer.set_halign(Gtk.Align.END);
  toastRevealer.set_valign(Gtk.Align.START);
  toastRevealer.set_margin_top(56);
  toastRevealer.set_margin_end(16);
  let toastTimer = 0;
  function toast(message: string): void {
    toastLabel.set_label(message);
    toastRevealer.set_reveal_child(true);
    if (toastTimer !== 0) GLib.source_remove(toastTimer);
    toastTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2600, () => {
      toastRevealer.set_reveal_child(false);
      toastTimer = 0;
      return GLib.SOURCE_REMOVE;
    });
  }
  const overlay = new Gtk.Overlay({ vexpand: true });
  overlay.set_child(root);
  overlay.add_overlay(toastRevealer);

  // In-window dropdown menus (REQ-150 feedback item 1): GTK popover surfaces
  // render as detached windows on this layer shell, so a menu is an ordinary
  // widget placed in the workbench overlay, anchored under its trigger.
  const menuLayer = new Gtk.Fixed({ hexpand: true, vexpand: true, css_classes: ["wb-menu-layer"] });
  menuLayer.set_visible(false);
  overlay.add_overlay(menuLayer);

  // The SVG picker is an ordinary in-window overlay above the workbench: a
  // native file dialog crashes this layer-shell compositor (xdg-foreign).
  const pickerLayer = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL,
    hexpand: true,
    vexpand: true,
    css_classes: ["wb-picker-layer"],
  });
  pickerLayer.set_halign(Gtk.Align.FILL);
  pickerLayer.set_valign(Gtk.Align.FILL);
  pickerLayer.set_visible(false);
  const pickerScrim = new Gtk.GestureClick();
  pickerScrim.connect("pressed", () => {
    // Swallow clicks on the dim scrim so the workbench underneath stays put.
  });
  pickerLayer.add_controller(pickerScrim);
  overlay.add_overlay(pickerLayer);

  function clearMenuHost(): void {
    let child = menuLayer.get_first_child();
    while (child !== null) {
      const next = child.get_next_sibling();
      menuLayer.remove(child);
      child = next;
    }
  }

  function closeMenu(): void {
    if (openMenu === null) return;
    openMenu = null;
    clearMenuHost();
    menuLayer.set_visible(false);
  }

  function openDropdown(trigger: Gtk.Widget, items: MenuEntry[], width = 260, title?: string): void {
    if (openMenu !== null && openMenu.trigger === trigger) {
      closeMenu();
      return;
    }
    closeMenu();
    openMenu = { trigger, items, width, ...(title === undefined ? {} : { title }) };
    renderMenu();
  }

  function selectChild(text: string, compact = false): Gtk.Box {
    const line = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: compact ? 3 : 6 });
    line.set_hexpand(true);
    const name = label(text, `wb-select-label${compact ? " wb-select-label-small" : ""}`);
    name.set_xalign(0);
    name.set_hexpand(true);
    line.append(name);
    line.append(label("▾", `wb-select-caret${compact ? " wb-select-caret-small" : ""}`));
    return line;
  }

  /** A read-only dot showing what the color provider gives the role. */
  function roleDot(color: string | null): Gtk.Widget {
    const area = new Gtk.DrawingArea({ css_classes: ["wb-roledot"] });
    area.set_size_request(18, 18);
    area.set_halign(Gtk.Align.CENTER);
    area.set_valign(Gtk.Align.CENTER);
    area.set_draw_func((_widget, cr, width, height) => {
      const hex = (color ?? "").trim();
      if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
      const r = parseInt(hex.slice(1, 3), 16) / 255;
      const g = parseInt(hex.slice(3, 5), 16) / 255;
      const b = parseInt(hex.slice(5, 7), 16) / 255;
      cr.arc(width / 2, height / 2, Math.min(width, height) / 2 - 1.5, 0, Math.PI * 2);
      cr.setSourceRGBA(r, g, b, 1);
      cr.fillPreserve();
      cr.setSourceRGBA(1, 1, 1, 0.3);
      cr.setLineWidth(1.2);
      cr.stroke();
    });
    return area;
  }

  function roleColorFor(role: string): string | null {
    if (role === "") return engine.inkFor("wallpaper");
    if (/^#[0-9a-fA-F]{6}$/.test(role)) return role;
    const palette = props.palette();
    const value = palette[role];
    return typeof value === "string" ? value : engine.inkFor("wallpaper");
  }

  function placeMenu(menu: Gtk.Widget, trigger: Gtk.Widget, widthHint: number, heightHint: number): void {
    const layerW = menuLayer.get_width() > 0 ? menuLayer.get_width() : 1904;
    const layerH = menuLayer.get_height() > 0 ? menuLayer.get_height() : 1032;
    let x = 8;
    let y = 8;
    const bounds = trigger.compute_bounds(menuLayer);
    if (bounds[0]) {
      const rect = bounds[1];
      x = Math.round(rect.get_x());
      y = Math.round(rect.get_y() + rect.get_height() + 4);
      x = Math.max(8, Math.min(x, layerW - widthHint - 8));
      if (y + heightHint > layerH - 8) y = Math.max(8, Math.round(rect.get_y() - heightHint - 4));
    }
    menuLayer.move(menu, x, y);
  }

  function renderMenu(): void {
    clearMenuHost();
    if (openMenu === null) {
      menuLayer.set_visible(false);
      return;
    }
    const state = openMenu;
    menuLayer.set_visible(true);
    const menu = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 2, css_classes: ["wb-menu"] });
    menu.set_size_request(state.width, -1);
    if (state.title !== undefined) menu.append(label(state.title, "wb-menu-title"));
    const itemsBox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 1 });
    let pickable = 0;
    for (const entry of state.items) {
      if (entry.note === true) {
        itemsBox.append(label(entry.text, "wb-menu-note", true));
        continue;
      }
      pickable += 1;
      const item = new Gtk.Button({
        css_classes: ["wb-menu-item", ...(entry.selected === true ? ["wb-sel"] : [])],
      });
      const line = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8, hexpand: true });
      line.set_halign(Gtk.Align.FILL);
      line.append(label(entry.selected === true ? "✓" : "", "wb-menu-check"));
      if (entry.swatch !== undefined && entry.swatch !== null) line.append(roleDot(entry.swatch));
      if (entry.hint !== undefined) {
        const body = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 1, hexpand: true });
        const itemText = label(entry.text, "wb-menu-item-label");
        itemText.set_xalign(0);
        const itemHint = label(entry.hint, "wb-menu-hint", true);
        itemHint.set_xalign(0);
        body.append(itemText);
        body.append(itemHint);
        line.append(body);
      } else {
        const itemText = label(entry.text, "wb-menu-item-label");
        itemText.set_xalign(0);
        itemText.set_hexpand(true);
        line.append(itemText);
      }
      item.set_child(line);
      item.set_halign(Gtk.Align.FILL);
      item.connect("clicked", () => {
        const pick = entry.onPick;
        closeMenu();
        pick?.();
      });
      itemsBox.append(item);
    }
    if (pickable > 10) {
      const scroller = new Gtk.ScrolledWindow({
        hscrollbar_policy: Gtk.PolicyType.NEVER,
        vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
        css_classes: ["wb-menu-scroll"],
      });
      // Gtk.Fixed allocates the menu its measured size; a natural-height
      // scroller collapses inside it, so the visible window is explicit.
      scroller.set_size_request(-1, Math.min(pickable, 10) * 38 + 12);
      scroller.set_child(itemsBox);
      menu.append(scroller);
    } else {
      menu.append(itemsBox);
    }
    // First placement uses the natural size; the compositor-allocated size
    // refines the position on the next idle so upward menus never clip.
    const measuredW = menu.measure(Gtk.Orientation.HORIZONTAL, state.width)[1];
    const measuredH = menu.measure(Gtk.Orientation.VERTICAL, state.width)[1];
    const widthHint = Math.max(state.width, Math.ceil(measuredW));
    const heightHint = Math.max(36, Math.ceil(measuredH));
    menuLayer.put(menu, 8, 8);
    placeMenu(menu, state.trigger, widthHint, heightHint);
    GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
      if (openMenu !== state) return false;
      const realW = menu.get_width() > 0 ? menu.get_width() : widthHint;
      const realH = menu.get_height() > 0 ? menu.get_height() : heightHint;
      placeMenu(menu, state.trigger, realW, realH);
      return false;
    });
  }

  const menuClick = new Gtk.GestureClick();
  menuClick.connect("pressed", (_gesture, _presses, px, py) => {
    if (openMenu === null) return;
    const menu = menuLayer.get_first_child();
    if (menu !== null) {
      const bounds = menu.compute_bounds(menuLayer);
      if (bounds[0]) {
        const rect = bounds[1];
        if (
          px >= rect.get_x() &&
          px <= rect.get_x() + rect.get_width() &&
          py >= rect.get_y() &&
          py <= rect.get_y() + rect.get_height()
        ) {
          return;
        }
      }
    }
    closeMenu();
  });
  menuLayer.add_controller(menuClick);

  function loadCorpus(): void {
    const current = props.inputs();
    const loaded = props.show();
    if (corpusTarget !== null && corpusTarget !== current.iconsYaml && engine.stagedCount() > 0) {
      engine.discard();
      lastApplied = null;
      lastReverted = null;
      styleRemoveStatus = null;
      toast("target changed - staging discarded");
    }
    corpusTarget = current.iconsYaml;
    try {
      const text = manifestText(current.iconsYaml);
      if (text === null) throw new Error(`cannot read ${current.iconsYaml}`);
      const rows = readManifestRows(text);
      const art = loaded ? artFromShow(loaded) : {};
      const vocabulary = manifestText(vocabularyPathFor(current.iconsYaml));
      engine.setRoleVocabulary(vocabulary === null ? [] : parseVocabularyRoles(vocabulary) ?? []);
      engine.setCorpus(buildCorpus(rows, art));
      engine.captureSnapshot(current.iconsYaml, current.templateRoot);
    } catch (error) {
      toast(`the icon data could not be loaded: ${String(error)}`);
    }
    const categories = readWorkbenchCategories(current);
    library = buildLibrary(engine.groups, categories.taxonomy, {}).sections;
  }

  function reloadManifests(): void {
    manifestLoad = loadConsumerManifests(readManifestFiles().files);
    consumers = buildUsage(manifestLoad.manifests);
    library = buildLibrary(engine.groups, null, {}).sections;
    // Keep the selected place pointing at the reloaded slot: after a Shows
    // edit the manifest now names the new icon and the pane must show it.
    if (selectedSlot !== null) {
      const lookup = findUsageSlot(consumers, selectedSlot.consumer, selectedSlot.id);
      if (lookup !== null) {
        selectedSlot = lookup.slot;
        selectedPanelLabel = lookup.panel.id.endsWith(":slots") ? "Bar" : lookup.panel.label;
        selectedConsumerLabel = lookup.consumer.label;
      }
    }
  }

  function clearHost(host: Gtk.Box): void {
    let child = host.get_first_child();
    while (child !== null) {
      const next = child.get_next_sibling();
      host.remove(child);
      child = next;
    }
  }

  function selectPlace(consumer: UsageConsumer, panelLabel: string, slot: UsageSlot): void {
    resetNewIconDraft();
    resetAddStyleDraft();
    selectedSlot = slot;
    selectedPanelLabel = panelLabel;
    selectedConsumerLabel = consumer.label;
    selectedGroup = null;
    renderAll();
  }

  function selectIcon(groupId: string, style?: string, state?: string): void {
    resetNewIconDraft();
    resetAddStyleDraft();
    selectedGroup = groupId;
    selectedSlot = null;
    const group = engine.groups[groupId];
    selectedStyle = style ?? (group === undefined ? "default" : engine.styleOf(groupId, "wallpaper") ?? "default");
    selectedState = state ?? null;
    renderAll();
  }

  function openNewIcon(): void {
    resetNewIconDraft();
    resetAddStyleDraft();
    newIconOpen = true;
    selectedGroup = null;
    closeMenu();
    renderAll();
  }

  /** Open the in-window SVG picker; the callback runs with the chosen file. */
  function openSvgPicker(onPicked: (picked: SvgPickResult) => void): void {
    closeMenu();
    resetSvgPicker();
    pendingSvgPick = onPicked;
    svgPickerOpen = true;
    const remembered =
      lastSvgPickerDir !== "" && GLib.file_test(lastSvgPickerDir, GLib.FileTest.IS_DIR)
        ? lastSvgPickerDir
        : GLib.get_home_dir();
    const loaded = readSvgDirectory(remembered);
    svgPickerDir = remembered;
    svgPickerInput = remembered;
    if (loaded.ok) {
      svgPickerEntries = loaded.entries;
    } else {
      svgPickerEntries = [];
      svgPickerError = `Cannot open ${remembered}: ${loaded.error}`;
    }
    renderAll();
  }

  function navigateSvgDir(dir: string): void {
    const target = GLib.canonicalize_filename(dir, svgPickerDir || null);
    const loaded = readSvgDirectory(target);
    if (!loaded.ok) {
      svgPickerError = `Cannot open ${target}: ${loaded.error}`;
      renderPicker();
      return;
    }
    svgPickerDir = target;
    svgPickerInput = target;
    svgPickerEntries = loaded.entries;
    svgPickerError = "";
    lastSvgPickerDir = target;
    renderPicker();
  }

  function chooseSvgPath(path: string): void {
    const target = GLib.canonicalize_filename(path, svgPickerDir || null);
    if (!target.toLowerCase().endsWith(".svg")) {
      svgPickerError = `${target} is not an .svg file.`;
      renderPicker();
      return;
    }
    let text = "";
    try {
      const [ok, bytes] = GLib.file_get_contents(target);
      if (!ok) {
        svgPickerError = `Could not read ${target}`;
        renderPicker();
        return;
      }
      text = new TextDecoder().decode(bytes);
    } catch (error) {
      svgPickerError = `Could not read ${target}: ${pickerErrorText(error)}`;
      renderPicker();
      return;
    }
    const callback = pendingSvgPick;
    const fileName = GLib.path_get_basename(target);
    lastSvgPickerDir = GLib.path_get_dirname(target);
    resetSvgPicker();
    if (callback !== null) {
      callback({ fileName, text });
    } else {
      renderAll();
    }
  }

  function goToSvgLocation(raw: string): void {
    const typed = raw.trim();
    svgPickerInput = raw;
    if (typed === "") {
      svgPickerError = "Enter a folder path or an .svg file path.";
      renderPicker();
      return;
    }
    let target = typed;
    if (target === "~") target = GLib.get_home_dir();
    else if (target.startsWith("~/")) target = GLib.build_filenamev([GLib.get_home_dir(), target.slice(2)]);
    if (!GLib.path_is_absolute(target)) target = GLib.build_filenamev([svgPickerDir, target]);
    target = GLib.canonicalize_filename(target, svgPickerDir || null);
    if (!GLib.file_test(target, GLib.FileTest.EXISTS)) {
      svgPickerError = `No such folder or file: ${target}`;
      renderPicker();
      return;
    }
    if (GLib.file_test(target, GLib.FileTest.IS_DIR)) {
      navigateSvgDir(target);
      return;
    }
    if (GLib.file_test(target, GLib.FileTest.IS_REGULAR)) {
      chooseSvgPath(target);
      return;
    }
    svgPickerError = `${target} is not a folder or .svg file.`;
    renderPicker();
  }

  function clearPickerHost(): void {
    let child = pickerLayer.get_first_child();
    while (child !== null) {
      const next = child.get_next_sibling();
      pickerLayer.remove(child);
      child = next;
    }
  }

  /** Rebuild the picker layer from state; hidden whenever no pick is pending. */
  function renderPicker(): void {
    clearPickerHost();
    if (!svgPickerOpen || pendingSvgPick === null) {
      pickerLayer.set_visible(false);
      return;
    }
    pickerLayer.set_visible(true);
    const card = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 10, css_classes: ["wb-picker-card"] });
    card.set_size_request(640, -1);
    card.set_halign(Gtk.Align.CENTER);
    card.set_valign(Gtk.Align.CENTER);
    card.set_vexpand(true);

    card.append(label("Choose an SVG", "wb-picker-title"));
    card.append(label("Current folder", "wb-field-label"));
    const current = label(svgPickerDir, "wb-picker-current", true);
    current.set_xalign(0);
    current.set_hexpand(true);
    current.set_selectable(true);
    card.append(current);

    const pathRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
    const pathEntry = new Gtk.Entry({
      text: svgPickerInput,
      placeholder_text: "Folder path or .svg file path",
      hexpand: true,
      css_classes: ["wb-input", "wb-picker-entry"],
    });
    pathEntry.connect("changed", () => {
      svgPickerInput = pathEntry.get_text();
    });
    pathEntry.connect("activate", () => {
      goToSvgLocation(pathEntry.get_text());
    });
    pathRow.append(pathEntry);
    pathRow.append(
      button("Go", ["wb-fbtn", "wb-picker-go"], () => {
        goToSvgLocation(pathEntry.get_text());
      }),
    );
    card.append(pathRow);

    const parent = GLib.path_get_dirname(svgPickerDir);
    const navRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
    const up = button("Up", "wb-axisbtn", () => {
      if (parent !== svgPickerDir) navigateSvgDir(parent);
    });
    up.set_sensitive(parent !== svgPickerDir);
    navRow.append(up);
    navRow.append(label("Click a folder to open it, or an SVG file to choose it.", "wb-note", true));
    card.append(navRow);

    if (svgPickerError !== "") {
      const errorLabel = label(svgPickerError, "wb-picker-error", true);
      errorLabel.set_xalign(0);
      errorLabel.set_hexpand(true);
      card.append(errorLabel);
    }

    const list = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 2, css_classes: ["wb-picker-list"] });
    if (svgPickerEntries.length === 0) {
      list.append(
        label(
          svgPickerError === "" ? "No SVG files in this folder." : "No folders or SVG files to show here.",
          "wb-picker-empty",
          true,
        ),
      );
    } else {
      for (const entry of svgPickerEntries) {
        const row = new Gtk.Button({ css_classes: ["wb-picker-row"] });
        const line = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
        line.set_hexpand(true);
        line.append(
          label(
            entry.kind === "dir" ? "▸" : "SVG",
            entry.kind === "dir" ? "wb-picker-glyph" : "wb-picker-glyph wb-picker-glyph-file",
          ),
        );
        const name = label(entry.name, entry.kind === "dir" ? "wb-picker-name wb-picker-folder" : "wb-picker-name");
        name.set_xalign(0);
        name.set_hexpand(true);
        name.set_ellipsize(Pango.EllipsizeMode.MIDDLE);
        line.append(name);
        row.set_child(line);
        row.set_halign(Gtk.Align.FILL);
        row.connect("clicked", () => {
          if (entry.kind === "dir") navigateSvgDir(entry.path);
          else chooseSvgPath(entry.path);
        });
        list.append(row);
      }
    }
    const scroller = new Gtk.ScrolledWindow({
      hscrollbar_policy: Gtk.PolicyType.NEVER,
      vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
      css_classes: ["wb-picker-scroll"],
    });
    scroller.set_size_request(-1, Math.min(320, Math.max(96, svgPickerEntries.length * 34 + 12)));
    scroller.set_child(list);
    card.append(scroller);

    const footerRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
    footerRow.append(label("The row changes only when you choose a file.", "wb-note", true));
    footerRow.append(new Gtk.Box({ hexpand: true }));
    footerRow.append(
      button("Cancel", "wb-ghost", () => {
        resetSvgPicker();
        renderAll();
      }),
    );
    card.append(footerRow);
    pickerLayer.append(card);
  }

  /** A display-only preview of chosen SVG bytes (preview substitution never throws). */
  function previewArt(raw: string): string {
    const prepared = prepareSvgImport(raw);
    if (!prepared.ok) return "";
    const template =
      prepared.env.COLOR_FOREGROUND === "COLOR_FOREGROUND"
        ? tokenizeForeground(prepared.svg)
        : prepared.svg;
    const env: Record<string, string> = {
      ...TOKEN_ROLES,
      COLOR_FOREGROUND: engine.surfaceContract("wallpaper").role,
    };
    for (const [token, value] of Object.entries(prepared.env)) {
      if (token === "COLOR_FOREGROUND") continue;
      if (/^#[0-9a-fA-F]{6}$/.test(value) || /^[a-z][a-z0-9_]*$/.test(value)) env[token] = value;
      else if (/^-?\d+(?:\.\d+)?$/.test(value)) env[token] = value;
    }
    return substitute(template, env, props.palette(), "preview");
  }

  function iconLabel(groupId: string): string {
    return engine.groups[groupId]?.group ?? groupId;
  }

  function friendlyName(id: string): string {
    const known: Record<string, string> = {
      wifi: "Wi-Fi",
      "wifi-status": "Wi-Fi status",
      "wifi-radio": "Wi-Fi radio",
      "bluetooth-signal": "Bluetooth signal",
      "app-icons": "App icons",
      "power-menu": "Power menu",
      "power-mode": "Power mode",
      media: "Media transport",
      "wallpaper-progress": "Wallpaper progress",
      "wallpaper-selector": "Wallpaper selector",
      "capture-tool": "Capture tool",
      "email-client": "Email",
      "bluetooth": "Bluetooth",
    };
    return known[id] ?? humanize(id);
  }

  function humanize(id: string): string {
    const cut = id.replace(/^panel-/, "").replace(/^bar-/, "").replace(/^row-/, "");
    const words = cut.replace(/[-_]+/g, " ").trim().split(/\s+/);
    const first = words.shift() ?? cut;
    return [first.charAt(0).toUpperCase() + first.slice(1), ...words].join(" ");
  }

  /** The glyph a place currently shows, at its surface, as a small picture. */
  function placeGlyph(slot: UsageSlot): Gtk.Widget {
    const group = engine.groups[slot.group];
    if (group === undefined) return label("?", "wb-place-family");
    const style = engine.styleOf(slot.group, slot.surface);
    const variant =
      slot.variant ??
      engine.variantFor(slot.group, slot.state ?? "", slot.surface) ??
      Object.keys(group.variants)[0];
    if (variant === undefined) return label("?", "wb-place-family");
    const state = slot.state ?? group.variants[variant]?.state ?? variant;
    const art = engine.renderState(slot.group, state, variant, slot.surface, style);
    return art.trim() === "" ? label("", "wb-place-family") : iconPicture(art, 18);
  }

  function slotLabel(slot: UsageSlot): string {
    return slot.text !== undefined && slot.text.trim() !== "" ? slot.text : humanize(slot.id);
  }

  function placeRow(consumer: UsageConsumer, panelLabel: string, slot: UsageSlot): Gtk.Widget {
    const row = new Gtk.Button({ css_classes: ["wb-place-row", ...(selectedSlot?.id === slot.id ? ["wb-sel"] : [])] });
    const line = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
    line.append(placeGlyph(slot));
    line.append(label(slotLabel(slot), "wb-place-name"));
    line.append(new Gtk.Box({ hexpand: true }));
    row.set_child(line);
    row.connect("clicked", () => selectPlace(consumer, panelLabel, slot));
    return row;
  }

  function renderSidebar(): void {
    clearHost(sideHost);
    sideHost.append(label("Your desktop", "wb-inv-title"));
    sideHost.append(label("A place shows an icon. It never picks a drawing.", "wb-inv-notice", true));
    const places = consumers.filter((consumer) => consumer.id === "bar");
    let panelsStarted = false;
    for (const consumer of places) {
      for (const panel of consumer.panels) {
        const isBarStrip = panel.id.endsWith(":slots");
        if (isBarStrip) {
          const barExpander = new Gtk.Expander({ label: "Bar", expanded: true, css_classes: ["wb-panel-head"] });
          const barRows = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 1, margin_start: 14 });
          for (const slot of panel.slots) barRows.append(placeRow(consumer, "Bar", slot));
          barExpander.set_child(barRows);
          sideHost.append(barExpander);
          continue;
        }
        if (!panelsStarted) {
          sideHost.append(label("Panels", "wb-inv-title"));
          sideHost.append(
            label(
              "Rows and widgets inside the bar's panels; their icons follow the panel look.",
              "wb-inv-notice",
              true,
            ),
          );
          panelsStarted = true;
        }
        const expander = new Gtk.Expander({
          label: panel.label.replace(/ popup$/i, ""),
          expanded: true,
          css_classes: ["wb-panel-head"],
        });
        const rows = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 1, margin_start: 14 });
        for (const slot of panel.slots) rows.append(placeRow(consumer, panel.label, slot));
        expander.set_child(rows);
        sideHost.append(expander);
      }
    }
    sideHost.append(new Gtk.Separator({ margin_top: 10, margin_bottom: 6 }));
    const iconsHead = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
    iconsHead.append(label("Icons", "wb-inv-title"));
    iconsHead.append(new Gtk.Box({ hexpand: true }));
    iconsHead.append(
      button("+ New icon", "wb-axisbtn", () => openNewIcon()),
    );
    sideHost.append(iconsHead);
    sideHost.append(label("An icon owns its drawings, colors and where it draws.", "wb-inv-notice", true));
    const groups = Object.keys(engine.groups).sort();
    for (const groupId of groups) {
      const row = new Gtk.Button({ css_classes: ["wb-place-row", ...(selectedGroup === groupId ? ["wb-sel"] : [])] });
      const line = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
      const group = engine.groups[groupId];
      const first = group === undefined ? undefined : Object.keys(group.variants)[0];
      const art = first === undefined ? "" : engine.renderState(groupId, group?.variants[first]?.state ?? first, first, "wallpaper", engine.styleOf(groupId, "wallpaper"));
      if (art.trim() !== "") line.append(iconPicture(art, 18));
      line.append(label(humanize(groupId), "wb-place-name"));
      line.append(new Gtk.Box({ hexpand: true }));
      line.append(label(groupId, "wb-place-family"));
      row.set_child(line);
      row.connect("clicked", () => selectIcon(groupId));
      sideHost.append(row);
    }
  }

  /** The menu choices for a missing cell: the automatic default or another drawn style. */
  function substitutionMenu(
    groupId: string,
    state: string,
    style: string,
    current: string,
    explicit: string | null,
    onChanged: () => void,
  ): MenuEntry[] {
    const styles = engine.stylesOf(groupId);
    const defaultStyle = engine.defaultStyleOf(groupId);
    const drawn = (candidate: string): boolean =>
      engine.tilesForStyle(groupId, candidate).some((entry) => entry.state === state && entry.hasRow);
    const defaultDraws = defaultStyle !== style && drawn(defaultStyle);
    const choices: Array<{ value: string; text: string; label: string }> = [];
    if (defaultStyle !== style && (defaultDraws || explicit !== null)) {
      choices.push({
        value: "default",
        text: "default",
        label: defaultDraws ? "shows the default drawing" : "uses the default drawing when it exists",
      });
    }
    for (const candidate of styles) {
      if (candidate === style || candidate === defaultStyle || !drawn(candidate)) continue;
      choices.push({ value: candidate, text: `show ${candidate}`, label: `shows the ${candidate} drawing` });
    }
    return choices.map((choice) => ({
      text: choice.text,
      selected: choice.value === current || (choice.value === "default" && current === defaultStyle),
      onPick: () => {
        if (choice.value === current) return;
        const cell = `${state}/${style}`;
        if (choice.value === "default") engine.unsetSubstitution(groupId, cell);
        else if (!engine.setSubstitution(groupId, cell, choice.value)) {
          toast(`${choice.value} cannot fill ${cell}`);
          return;
        }
        toast(`${friendlyName(groupId)}: ${state} × ${style} ${choice.label}`);
        onChanged();
      },
    }));
  }

  type MissingCellInfo = {
    borrowStyle: string | null;
    borrowVariant: string | null;
    caption: string;
    current: string;
    explicit: string | null;
    defaultStyle: string;
    candidates: string[];
  };

  /** What a missing cell currently borrows (preview art + honest caption). */
  function missingCellInfo(groupId: string, state: string, style: string): MissingCellInfo {
    const defaultStyle = engine.defaultStyleOf(groupId);
    const group = engine.groups[groupId];
    if (group === undefined) {
      return {
        borrowStyle: null,
        borrowVariant: null,
        caption: "not drawn yet",
        current: "none",
        explicit: null,
        defaultStyle,
        candidates: [],
      };
    }
    const styles = engine.stylesOf(groupId);
    const drawn = (candidate: string): boolean =>
      engine.tilesForStyle(groupId, candidate).some((entry) => entry.state === state && entry.hasRow);
    const candidates = styles.filter(
      (candidate) => candidate !== style && candidate !== defaultStyle && drawn(candidate),
    );
    const explicit = engine.substitutionOverride(groupId, state, style);
    const automaticDefault = engine.substitutionOf(groupId, state, style) === "default";
    const resolved = explicit ?? (automaticDefault ? defaultStyle : null);
    if (resolved !== null) {
      const tile = engine.tilesForStyle(groupId, resolved).find(
        (entry) => entry.state === state && entry.hasRow,
      );
      return {
        borrowStyle: resolved,
        borrowVariant: tile?.variant ?? `${state}-${resolved}`,
        caption: explicit !== null ? `uses ${explicit}` : "uses default",
        current: explicit ?? "default",
        explicit,
        defaultStyle,
        candidates,
      };
    }
    return {
      borrowStyle: null,
      borrowVariant: null,
      caption: "not drawn yet",
      current: "none",
      explicit: null,
      defaultStyle,
      candidates,
    };
  }

  /** Append borrowed art + its caption, or the honest empty marker. */
  function appendMissingCell(
    box: Gtk.Box,
    groupId: string,
    state: string,
    info: MissingCellInfo,
    surface: UsageSlot["surface"],
    size: number,
  ): void {
    if (info.borrowStyle !== null && info.borrowVariant !== null) {
      const art = engine.renderState(groupId, state, info.borrowVariant, surface, info.borrowStyle);
      if (art.trim() !== "") {
        box.append(iconPicture(art, size));
        box.append(label(info.caption, "wb-cell-state", false));
        return;
      }
    }
    box.append(label("not drawn yet", "wb-note", false));
  }

  function canShowState(
    groupId: string,
    liveKey: string | undefined,
    variant: string | undefined,
  ): boolean {
    const target = engine.groups[groupId];
    if (target === undefined) return false;
    if (liveKey !== undefined) {
      return (
        engine.stateKeys(groupId).includes(liveKey) ||
        target.states[liveKey] !== undefined ||
        Object.values(target.variants).some((row) => row.state === liveKey) ||
        target.variants[liveKey] !== undefined
      );
    }
    if (variant !== undefined) {
      return (
        target.variants[variant] !== undefined ||
        engine.variantsOf(groupId).includes(variant) ||
        engine.tilesForStyle(groupId, engine.defaultStyleOf(groupId)).some(
          (tile) => tile.variant === variant && tile.hasRow,
        )
      );
    }
    return true;
  }

  /** Write the authored app manifest and refresh the stale projection YAML. */
  function writeAuthoredManifest(
    consumerId: string,
    prepared: import("../../lib/workbench/manifests.ts").PreparedManifest,
  ): { ok: true } | { ok: false; reason: string } {
    const source = manifestLoad.sources[consumerId];
    if (source?.checkout === undefined) {
      return {
        ok: false,
        reason: "This app's icon file is not in a repo checkout; Shows cannot be saved there.",
      };
    }
    const writes = manifestPersistenceWrites({
      checkout: source.checkout,
      prepared,
      exists: (path) => GLib.file_test(path, GLib.FileTest.EXISTS),
      projectionYamlPath: consumerProjectionYamlPath(GLib.get_user_data_dir(), consumerId),
    });
    for (const write of writes) {
      const dir = GLib.path_get_dirname(write.path);
      GLib.mkdir_with_parents(dir, 0o755);
      if (!GLib.file_set_contents(write.path, write.contents)) {
        return { ok: false, reason: `could not write ${write.path}` };
      }
    }
    return { ok: true };
  }

  function assignGroup(slot: UsageSlot, next: string): void {
    const liveKey = engine.slot(slot.id)?.stateKey;
    if (!canShowState(next, liveKey, slot.variant)) {
      toast(`${friendlyName(next)} cannot show this place's state${liveKey === undefined ? "" : ` (${liveKey})`}; pick a family that declares it`);
      renderAll();
      return;
    }
    const manifest = manifestLoad.manifests.find((entry) => entry.id === slot.consumer);
    if (manifest === undefined) {
      toast("this app's icon list is not loaded");
      return;
    }
    const prepared = prepareSlotEdit(manifest, slot.id, next, engine.groups);
    if (!prepared.ok) {
      toast(prepared.reason);
      renderAll();
      return;
    }
    const validation = validatePreparedManifest(
      slot.consumer,
      prepared.prepared,
      engine.groups,
      manifestLoad.registries[slot.consumer],
    );
    if (!validation.ok) {
      toast(`refused: ${validation.issues.join("; ")}`);
      renderAll();
      return;
    }
    const saved = writeAuthoredManifest(slot.consumer, prepared.prepared);
    if (!saved.ok) {
      toast(saved.reason);
      renderAll();
      return;
    }
    const result = applyToDesktop(
      slot.consumer,
      prepared.prepared,
      engine.groups,
      manifestLoad.registries[slot.consumer],
    );
    if (!result.ok) {
      toast(`Shows saved, but the desktop update was refused: ${result.issues.join("; ")}`);
      reloadManifests();
      renderAll();
      return;
    }
    toast(`Shows ${friendlyName(next)} — saved and live now`);
    reloadManifests();
    renderAll();
  }

  /**
   * Every drawing of the family this place shows: states as rows, styles as
   * columns, the live cell ringed, holes marked. Inspection only — the place
   * keeps showing whatever the live state resolves.
   */
  function drawingsGrid(slot: UsageSlot): Gtk.Widget {
    const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6, css_classes: ["wb-ins-section"] });
    const group = engine.groups[slot.group];
    if (group === undefined) return box;
    box.append(label(`Drawings — ${friendlyName(slot.group)}`, "wb-ins-title"));
    box.append(label("The same icon in every state and style; a missing drawing shows the default drawing.", "wb-note", true));
    const styles = engine.stylesOf(slot.group);
    const states = engine.stateKeys(slot.group);
    const liveKey = engine.slot(slot.id)?.stateKey;
    const liveStyle = engine.styleOf(slot.group, slot.surface);
    const grid = new Gtk.Grid({ column_spacing: 8, row_spacing: 8, css_classes: ["wb-vgrid"] });
    let column = 1;
    for (const style of styles) {
      const head = label(style, "wb-note");
      head.set_xalign(0.5);
      grid.attach(head, column, 0, 1, 1);
      column += 1;
    }
    let row = 1;
    for (const state of states) {
      const name = label(state, "wb-note");
      name.set_xalign(0);
      grid.attach(name, 0, row, 1, 1);
      let at = 1;
      for (const style of styles) {
        const tile = engine.tilesForStyle(slot.group, style).find((entry) => entry.state === state);
        const drawn = tile !== undefined && tile.hasRow;
        const cell = new Gtk.Box({
          orientation: Gtk.Orientation.VERTICAL,
          spacing: 2,
          css_classes: [
            "wb-cell",
            ...(drawn ? [] : ["wb-cell-borrow"]),
            ...(state === liveKey && style === liveStyle ? ["wb-cell-live"] : []),
          ],
        });
        cell.set_size_request(96, 84);
        if (drawn && tile !== undefined) {
          const art = engine.renderState(slot.group, state, tile.variant, slot.surface, style);
          cell.append(iconPicture(art, 28));
          cell.append(label(style, "wb-place-family"));
        } else {
          const info = missingCellInfo(slot.group, state, style);
          appendMissingCell(cell, slot.group, state, info, slot.surface, 24);
        }
        const click = new Gtk.GestureClick();
        click.connect("pressed", () => {
          selectIcon(slot.group, style, state);
        });
        cell.add_controller(click);
        grid.attach(cell, at, row, 1, 1);
        at += 1;
      }
      row += 1;
    }
    box.append(grid);
    return box;
  }

  /** The place drawn in its panel: the rows around it, with their glyphs. */
  function panelContext(slot: UsageSlot): Gtk.Widget | null {
    const consumer = consumers.find((entry) => entry.id === slot.consumer);
    if (consumer === undefined) return null;
    const panel = consumer.panels.find((entry) => entry.id === slot.panel);
    if (panel === undefined || panel.id.endsWith(":slots")) return null;
    const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 2, css_classes: ["wb-ins-section"] });
    box.append(label(panel.label, "wb-ins-title"));
    for (const rowSlot of panel.slots) {
      const row = new Gtk.Button({ css_classes: ["wb-place-row", ...(rowSlot.id === slot.id ? ["wb-sel"] : [])] });
      const line = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
      line.append(placeGlyph(rowSlot));
      line.append(label(slotLabel(rowSlot), "wb-place-name"));
      line.append(new Gtk.Box({ hexpand: true }));
      line.append(label(friendlyName(rowSlot.group), "wb-place-family"));
      row.set_child(line);
      row.connect("clicked", () => selectPlace(consumer, panel.label, rowSlot));
      box.append(row);
    }
    return box;
  }

  function newIconIdHint(): string {
    const trimmed = newIconName.trim();
    if (trimmed === "") return "Shown in the sidebar and stored as a lowercase manifest id.";
    const id = iconIdFromName(trimmed);
    if (id === "") return "Use at least one letter or number for the icon name.";
    return `Shown in the sidebar as ${humanize(id)} · stored as ${id}`;
  }

  function createNewIcon(): void {
    const surfaces: Array<"wallpaper" | "dark-glass" | "solid"> = [];
    if (newIconSurfaces.wallpaper) surfaces.push("wallpaper");
    if (newIconSurfaces["dark-glass"]) surfaces.push("dark-glass");
    if (newIconSurfaces.solid) surfaces.push("solid");
    const drawings = newIconDrawings.map((row) => ({ state: row.state.trim(), svg: row.svg }));
    const checked = validateNewIcon(engine.groups, newIconName, surfaces, drawings);
    if (!checked.ok) {
      newIconError = checked.reason;
      toast(checked.reason);
      renderAll();
      return;
    }
    const preparedRows: Array<{ state: string; svg: string; env: Record<string, string> }> = [];
    for (const row of drawings) {
      const prepared = prepareSvgImport(row.svg);
      if (!prepared.ok) {
        newIconError = prepared.reason;
        toast(prepared.reason);
        renderAll();
        return;
      }
      preparedRows.push({ state: row.state, svg: prepared.svg, env: prepared.env });
    }
    if (!engine.createGroup(checked.id, checked.primarySurface, checked.serves)) {
      const reason = `An icon named ${checked.id} already exists.`;
      newIconError = reason;
      toast(reason);
      renderAll();
      return;
    }
    for (const row of preparedRows) {
      if (!engine.importVariant(checked.id, row.state, row.svg, row.env, checked.primarySurface)) {
        const reason = `Could not add the ${row.state} drawing.`;
        newIconError = reason;
        toast(reason);
        renderAll();
        return;
      }
    }
    const issues = engine.preflight(engine.writeInstructions(), props.inputs().templateRoot);
    if (issues.length > 0) {
      const reason = issues.join("; ");
      newIconError = reason;
      toast(`new icon refused: ${reason}`);
      renderAll();
      return;
    }
    const name = humanize(checked.id);
    const count = preparedRows.length;
    resetNewIconDraft();
    selectIcon(checked.id);
    toast(`${name} and ${count} drawing${count === 1 ? "" : "s"} staged — Save & regenerate writes them`);
  }

  function newIconPane(): Gtk.Widget {
    const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 10, css_classes: ["wb-pane-card"] });
    box.append(label("New icon", "wb-ins-title"));
    box.append(
      label(
        "A named icon family that owns its drawings. You can assign it to existing places later from a place's Shows.",
        "wb-note",
        true,
      ),
    );

    const nameSection = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6, css_classes: ["wb-ins-section"] });
    nameSection.append(label("Name & where it can draw", "wb-ins-title"));
    nameSection.append(label("Icon name", "wb-field-label"));
    const nameEntry = new Gtk.Entry({
      text: newIconName,
      placeholder_text: "e.g. Signal or Clipboard history",
      hexpand: true,
      css_classes: ["wb-input"],
    });
    const errorLabel = label(newIconError, "wb-add-error", true);
    errorLabel.set_visible(newIconError !== "");
    const idHint = label(newIconIdHint(), "wb-note", true);
    nameEntry.connect("changed", () => {
      newIconName = nameEntry.get_text();
      newIconError = "";
      errorLabel.set_visible(false);
      idHint.set_label(newIconIdHint());
    });
    nameSection.append(nameEntry);
    nameSection.append(idHint);
    nameSection.append(errorLabel);

    const where = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6, css_classes: ["wb-ins-section"] });
    where.append(label("Where can it draw?", "wb-ins-title"));
    const pills = new Gtk.Box({ spacing: 4, css_classes: ["wb-axis"] });
    const surfaceOptions: Array<{
      surface: "wallpaper" | "dark-glass" | "solid";
      text: string;
    }> = [
      { surface: "wallpaper", text: "In the bar (wallpaper)" },
      { surface: "dark-glass", text: "In panels (dark glass)" },
      { surface: "solid", text: "On solid backgrounds" },
    ];
    for (const option of surfaceOptions) {
      const toggle = new Gtk.ToggleButton({
        label: option.text,
        active: newIconSurfaces[option.surface],
        css_classes: ["wb-laddbtn"],
      });
      toggle.connect("toggled", () => {
        newIconSurfaces[option.surface] = toggle.get_active();
        newIconError = "";
        errorLabel.set_visible(false);
      });
      pills.append(toggle);
    }
    where.append(pills);
    where.append(
      label(
        "These are the surfaces the icon's drawings are valid for. Most icons need the bar and panels; solid is optional.",
        "wb-note",
        true,
      ),
    );
    box.append(nameSection);
    box.append(where);

    const drawings = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6, css_classes: ["wb-ins-section"] });
    const drawingsHead = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
    drawingsHead.append(
      label(
        `Drawings · ${newIconDrawings.length} ${newIconDrawings.length === 1 ? "drawing" : "drawings"}`,
        "wb-ins-title",
      ),
    );
    drawingsHead.append(new Gtk.Box({ hexpand: true }));
    drawingsHead.append(label("default style", "wb-place-family"));
    drawings.append(drawingsHead);
    drawings.append(
      label(
        "Every icon needs at least one drawing. Add as many named states as you need — for example full, high, medium, low, or a single default. They all start in the icon's default style; add more styles later on the icon page.",
        "wb-note",
        true,
      ),
    );
    const header = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
    header.append(label("State name", "wb-field-label"));
    header.append(label("Drawing (SVG)", "wb-field-label"));
    drawings.append(header);

    newIconDrawings.forEach((row, index) => {
      const rowBox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4, css_classes: ["wb-addform"] });
      const line = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
      const stateEntry = new Gtk.Entry({
        text: row.state,
        width_chars: 14,
        placeholder_text: "default",
        css_classes: ["wb-input"],
      });
      stateEntry.connect("changed", () => {
        row.state = stateEntry.get_text();
        newIconError = "";
        errorLabel.set_visible(false);
      });
      line.append(stateEntry);
      const preview = row.svg.trim() !== "" ? previewArt(row.svg) : "";
      if (preview.trim() !== "") line.append(iconPicture(preview, 24));
      line.append(
        label(
          row.svg.trim() !== "" ? `${row.fileName || "SVG"} · loaded` : "no drawing yet",
          "wb-place-family",
        ),
      );
      const choose = button(
        row.svg.trim() !== "" ? "Replace" : "Choose SVG…",
        "wb-axisbtn",
        () => {
          openSvgPicker((picked) => {
            row.svg = picked.text;
            row.fileName = picked.fileName;
            newIconError = "";
            renderAll();
          });
        },
      );
      line.append(choose);
      const remove = button("×", "wb-ghost", () => {
        if (newIconDrawings.length <= 1) return;
        newIconDrawings.splice(index, 1);
        newIconError = "";
        renderAll();
      });
      remove.set_sensitive(newIconDrawings.length > 1);
      line.append(remove);
      rowBox.append(line);
      drawings.append(rowBox);
    });
    const addDrawing = button("+ Add drawing", "wb-axisbtn", () => {
      newIconDrawings.push({ state: "", svg: "", fileName: "" });
      newIconError = "";
      renderAll();
    });
    addDrawing.set_halign(Gtk.Align.START);
    drawings.append(addDrawing);
    drawings.append(
      label(
        "Missing states later (for example another state you add without art) automatically use the default drawing. Add more styles on the icon page when you need a second look.",
        "wb-note",
        true,
      ),
    );
    box.append(drawings);

    const actions = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
    actions.append(button("Create icon", "wb-fbtn", () => createNewIcon()));
    actions.append(
      button("Cancel", "wb-ghost", () => {
        resetNewIconDraft();
        renderAll();
      }),
    );
    box.append(actions);
    box.append(
      label(
        "Stages the new icon and its drawings; Save & regenerate writes them. No place is changed yet.",
        "wb-note",
        true,
      ),
    );
    return box;
  }

  function openAddStyle(groupId: string): void {
    resetAddStyleDraft();
    addStyleGroup = groupId;
    addStyleOpen = true;
    addStyleName = "";
    addStyleError = "";
    addStyleRows = engine.stateKeys(groupId).map((state) => ({ state, svg: "", fileName: "" }));
    closeMenu();
    renderAll();
  }

  function addStyle(groupId: string): void {
    const name = addStyleName.trim();
    const nameError = styleNameError(name, engine.stylesOf(groupId));
    if (nameError !== null) {
      addStyleError = nameError;
      toast(nameError);
      renderAll();
      return;
    }
    const loaded: Array<{ state: string; svg: string; env: Record<string, string> }> = [];
    for (const row of addStyleRows) {
      if (row.svg.trim() === "") continue;
      const prepared = prepareSvgImport(row.svg);
      if (!prepared.ok) {
        addStyleError = prepared.reason;
        toast(prepared.reason);
        renderAll();
        return;
      }
      loaded.push({ state: row.state, svg: prepared.svg, env: prepared.env });
    }
    if (!engine.createStyle(groupId, name)) {
      const reason = styleNameError(name, engine.stylesOf(groupId)) ?? `Style ${name} was refused.`;
      addStyleError = reason;
      toast(reason);
      renderAll();
      return;
    }
    let added = 0;
    for (const item of loaded) {
      const variant = representativeVariantForState(engine, groupId, item.state);
      if (!engine.loadStyleArt(groupId, name, variant, item.svg, item.env, "wallpaper")) {
        const reason = `Could not load the ${item.state} drawing into ${name}.`;
        addStyleError = reason;
        toast(reason);
        renderAll();
        return;
      }
      added += 1;
    }
    const issues = engine.preflight(engine.writeInstructions(), props.inputs().templateRoot);
    if (issues.length > 0) {
      const reason = issues.join("; ");
      addStyleError = reason;
      toast(`style refused: ${reason}`);
      renderAll();
      return;
    }
    selectedStyle = name;
    resetAddStyleDraft();
    toast(
      `Style ${name} added${added > 0 ? ` with ${added} drawing${added === 1 ? "" : "s"}` : ""}. ` +
        "It is now selectable under Where it draws; states without a drawing show the default drawing automatically.",
    );
    renderAll();
  }

  function addStyleForm(groupId: string): Gtk.Widget {
    const form = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6, css_classes: ["wb-addform"] });
    form.append(label("Add a style", "wb-ins-title"));
    form.append(
      label(
        `A style is another set of drawings across the icon's states. Drawings are optional now: states you leave empty keep using the default drawing (${engine.defaultStyleOf(groupId)}).`,
        "wb-note",
        true,
      ),
    );
    form.append(label("Style name", "wb-field-label"));
    const nameEntry = new Gtk.Entry({
      text: addStyleName,
      placeholder_text: "lowercase word, e.g. outline, badge, filled",
      hexpand: true,
      css_classes: ["wb-input"],
    });
    const errorLabel = label(addStyleError, "wb-add-error", true);
    errorLabel.set_visible(addStyleError !== "");
    nameEntry.connect("changed", () => {
      addStyleName = nameEntry.get_text();
      addStyleError = "";
      errorLabel.set_visible(false);
    });
    form.append(nameEntry);
    form.append(label("Drawings for this style (optional — choose an SVG per state)", "wb-field-label"));
    if (addStyleRows.length === 0) {
      form.append(
        label(
          "This icon has no named states yet. The style will be created with cells that keep using the default drawing.",
          "wb-note",
          true,
        ),
      );
    }
    for (const row of addStyleRows) {
      const line = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
      const stateLabel = label(row.state, "wb-token-name");
      stateLabel.set_size_request(84, -1);
      line.append(stateLabel);
      const preview = row.svg.trim() !== "" ? previewArt(row.svg) : "";
      if (preview.trim() !== "") line.append(iconPicture(preview, 22));
      line.append(
        label(
          row.svg.trim() !== ""
            ? `${row.fileName || "SVG"} · loaded`
            : `no drawing yet — will use default ${engine.defaultStyleOf(groupId)}`,
          "wb-place-family",
        ),
      );
      const choose = button(
        row.svg.trim() !== "" ? "Replace" : "Choose SVG…",
        "wb-axisbtn",
        () => {
          openSvgPicker((picked) => {
            row.svg = picked.text;
            row.fileName = picked.fileName;
            addStyleError = "";
            renderAll();
          });
        },
      );
      line.append(choose);
      form.append(line);
    }
    const actions = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
    actions.append(button("Add style", "wb-fbtn", () => addStyle(groupId)));
    actions.append(
      button("Cancel", "wb-ghost", () => {
        resetAddStyleDraft();
        renderAll();
      }),
    );
    form.append(actions);
    form.append(errorLabel);
    return form;
  }

  function placePane(): Gtk.Widget {
    const slot = selectedSlot;
    const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 10, css_classes: ["wb-inspector", "wb-pane-card"] });
    if (slot === null) {
      box.append(label("Pick a place on the left.", "wb-ins-title"));
      box.append(label("The places are the bar's rows and every row inside a panel.", "wb-note", true));
      return box;
    }
    const isBarStrip = slot.panel.endsWith(":slots");
    box.append(label(isBarStrip ? "Bar" : `${selectedConsumerLabel} · ${selectedPanelLabel}`, "wb-ins-meta"));
    const group = engine.groups[slot.group];
    const liveKey = engine.slot(slot.id)?.stateKey;
    const compatible = (candidate: string): boolean => canShowState(candidate, liveKey, slot.variant);
    const groupNames = Object.keys(engine.groups)
      .filter((candidate) => compatible(candidate) || candidate === slot.group)
      .sort((left, right) => friendlyName(left).localeCompare(friendlyName(right)));
    const showsRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 10, css_classes: ["wb-axis"] });
    showsRow.append(label("Shows", "wb-ins-title"));
    const shows = new Gtk.Button({ css_classes: ["wb-select"] });
    shows.set_child(selectChild(friendlyName(slot.group)));
    shows.set_size_request(180, -1);
    shows.set_halign(Gtk.Align.START);
    shows.connect("clicked", () => {
      openDropdown(
        shows,
        groupNames.map((candidate) => ({
          text: friendlyName(candidate),
          selected: candidate === slot.group,
          onPick: () => {
            if (candidate !== slot.group) assignGroup(slot, candidate);
          },
        })),
        240,
      );
    });
    showsRow.append(shows);
    box.append(showsRow);
    box.append(
      label(
        "This place decides only which icon it shows; its drawing follows where it lives (bar or panel).",
        "wb-note",
        true,
      ),
    );
    const ownCategory: "bar" | "panel" = isBarStrip ? "bar" : "panel";
    const ownSurface = ownCategory === "bar" ? ("wallpaper" as const) : ("dark-glass" as const);
    const ownStyle = engine.styleOf(slot.group, ownSurface);
    box.append(
      label(
        `This place lives in ${ownCategory === "bar" ? "the bar" : "panels"}, so it automatically draws the In ${
          ownCategory === "bar" ? "bar" : "panels"
        } style (currently ${ownStyle}).`,
        "wb-note",
        true,
      ),
    );
    const decide = button(`Decide how ${friendlyName(slot.group)} draws →`, "wb-link", () => selectIcon(slot.group));
    box.append(decide);
    box.append(drawingsGrid(slot));
    const panelRows = panelContext(slot);
    if (panelRows !== null) box.append(panelRows);
    return box;
  }

  function iconPane(): Gtk.Widget {
    const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 10, css_classes: ["wb-pane-card"] });
    const groupId = selectedGroup;
    if (groupId === null) {
      box.append(label("Pick an icon on the left.", "wb-ins-title"));
      return box;
    }
    const group = engine.groups[groupId];
    if (group === undefined) {
      box.append(label(`${friendlyName(groupId)} is not in the corpus.`, "wb-note", true));
      return box;
    }
    const styles = engine.stylesOf(groupId);
    if (!styles.includes(selectedStyle)) selectedStyle = styles[0] ?? "default";

    box.append(label(friendlyName(groupId), "wb-ins-title"));
    box.append(label("The drawings, the colors and where it draws — every place that shows it follows these.", "wb-note", true));

    // Where it draws: the one look decision.
    const where = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6, css_classes: ["wb-ins-section"] });
    where.append(label("Where it draws", "wb-ins-title"));
    where.append(
      label(
        "Every icon has a default drawing. A place follows where it lives; the bar and panels can override the default.",
        "wb-note",
        true,
      ),
    );
    const defaultRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6, css_classes: ["wb-axis"] });
    defaultRow.append(label("Default drawing", "wb-note", false));
    for (const style of styles) {
      const pick = new Gtk.Button({
        label: style,
        css_classes: ["wb-axisbtn", ...(style === engine.defaultStyleOf(groupId) ? ["wb-sel"] : [])],
      });
      pick.connect("clicked", () => {
        if (!engine.setDefaultStyle(groupId, style)) {
          toast(`${style} is not a drawing of ${friendlyName(groupId)}`);
          return;
        }
        toast(`${friendlyName(groupId)}: the default drawing is ${style}`);
        renderAll();
      });
      defaultRow.append(pick);
    }
    where.append(defaultRow);
    for (const category of ["bar", "panel"] as const) {
      const current = engine.categoryStyleOf(groupId, category);
      const row = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6, css_classes: ["wb-axis"] });
      row.append(label(category === "bar" ? "In the bar" : "In panels", "wb-note", false));
      for (const style of styles) {
        const pick = new Gtk.Button({ label: style, css_classes: ["wb-axisbtn", ...(style === current ? ["wb-sel"] : [])] });
        pick.connect("clicked", () => {
          if (!engine.setCategoryStyle(groupId, category, style)) {
            toast(`${style} is not a drawing of ${friendlyName(groupId)}`);
            return;
          }
          toast(
            `${friendlyName(groupId)}: ${category === "bar" ? "the bar" : "panels"} ${
              style === engine.defaultStyleOf(groupId) ? "back to the default drawing" : `now draw ${style}`
            }`,
          );
          renderAll();
        });
        row.append(pick);
      }
      if (current !== engine.defaultStyleOf(groupId)) {
        const reset = new Gtk.Button({ label: "use default", css_classes: ["wb-ghost"] });
        reset.connect("clicked", () => {
          engine.unsetCategoryStyle(groupId, category);
          toast(`${friendlyName(groupId)}: ${category === "bar" ? "the bar" : "panels"} back to the default drawing`);
          renderAll();
        });
        row.append(reset);
      }
      where.append(row);
    }
    box.append(where);

    // The drawings: every state x style, the selected cell ringed.
    const drawings = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6, css_classes: ["wb-ins-section"] });
    const drawingsHead = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
    drawingsHead.append(label("Its drawings", "wb-ins-title"));
    drawingsHead.append(new Gtk.Box({ hexpand: true }));
    drawingsHead.append(button("+ Style", "wb-axisbtn", () => openAddStyle(groupId)));
    drawings.append(drawingsHead);
    drawings.append(
      label(
        "The same icon in every state and style. A missing drawing uses the default drawing automatically.",
        "wb-note",
        true,
      ),
    );
    if (addStyleOpen && addStyleGroup === groupId) drawings.append(addStyleForm(groupId));
    const states = engine.stateKeys(groupId);
    const grid = new Gtk.Grid({ column_spacing: 8, row_spacing: 8, css_classes: ["wb-vgrid"] });
    let column = 1;
    for (const style of styles) {
      const head = label(style, "wb-note");
      head.set_xalign(0.5);
      grid.attach(head, column, 0, 1, 1);
      column += 1;
    }
    let rowIndex = 1;
    for (const state of states) {
      const name = label(state, "wb-note");
      grid.attach(name, 0, rowIndex, 1, 1);
      let at = 1;
      for (const style of styles) {
        const tile = engine.tilesForStyle(groupId, style).find((entry) => entry.state === state);
        const drawn = tile !== undefined && tile.hasRow;
        const cell = new Gtk.Box({
          orientation: Gtk.Orientation.VERTICAL,
          spacing: 3,
          css_classes: [
            "wb-cell",
            ...(drawn ? [] : ["wb-cell-borrow"]),
            ...(state === selectedState && style === selectedStyle ? ["wb-cell-live"] : []),
          ],
        });
        cell.set_size_request(100, 96);
        cell.set_halign(Gtk.Align.START);
        if (drawn && tile !== undefined) {
          cell.append(iconPicture(engine.renderState(groupId, state, tile.variant, "wallpaper", style), 28));
          cell.append(label(style, "wb-place-family"));
          const click = new Gtk.GestureClick();
          click.connect("pressed", () => {
            selectedState = state;
            selectedStyle = style;
            renderAll();
          });
          cell.add_controller(click);
        } else {
          const info = missingCellInfo(groupId, state, style);
          const pick = new Gtk.Button({ css_classes: ["wb-cell-pick"] });
          const pickBox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 2 });
          pickBox.set_halign(Gtk.Align.CENTER);
          appendMissingCell(pickBox, groupId, state, info, "wallpaper", 24);
          pick.set_child(pickBox);
          pick.connect("clicked", () => {
            selectedState = state;
            selectedStyle = style;
            renderAll();
          });
          cell.append(pick);
          if (info.candidates.length > 0 || info.explicit !== null) {
            const currentText =
              info.explicit !== null ? info.explicit : info.current === "default" ? "default" : "choose";
            const shows = new Gtk.Button({ css_classes: ["wb-select", "wb-cell-select"] });
            shows.set_child(selectChild(currentText, true));
            shows.set_halign(Gtk.Align.FILL);
            shows.connect("clicked", () => {
              openDropdown(
                shows,
                substitutionMenu(groupId, state, style, info.current, info.explicit, renderAll),
                200,
              );
            });
            cell.append(shows);
          }
        }
        grid.attach(cell, at, rowIndex, 1, 1);
        at += 1;
      }
      rowIndex += 1;
    }
    drawings.append(grid);
    drawings.append(
      label(
        "A missing cell uses the default drawing automatically; when another drawing is available, the cell's dropdown can override it.",
        "wb-note",
        true,
      ),
    );
    box.append(drawings);

    box.append(placeholdersSection(groupId));
    return box;
  }

  /**
   * The color-centric shape editor of ONE drawing (REQ-150): pick a shape,
   * see the color it currently paints with, and apply a palette color or an
   * opacity value. Token names and role overrides stay internal.
   */
  function placeholdersSection(groupId: string): Gtk.Widget {
    const section = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6, css_classes: ["wb-ins-section"] });
    const states = engine.stateKeys(groupId);
    if (states.length === 0) return section;
    const state = selectedState !== null && states.includes(selectedState) ? selectedState : states[0];
    selectedState = state;
    const cell = engine.tilesForStyle(groupId, selectedStyle).find((entry) => entry.state === state);
    const variant = cell !== undefined && cell.hasRow ? cell.variant : "";
    section.append(label(`Colors — ${friendlyName(groupId)} · ${state} · ${selectedStyle}`, "wb-ins-title"));
    const pills = new Gtk.Box({ spacing: 4, css_classes: ["wb-axis"] });
    for (const candidate of states) {
      const pill = new Gtk.Button({ label: candidate, css_classes: ["wb-axisbtn", ...(candidate === state ? ["wb-sel"] : [])] });
      pill.connect("clicked", () => {
        selectedState = candidate;
        resetAddDraft();
        renderAll();
      });
      pills.append(pill);
    }
    section.append(pills);
    if (variant === "" || engine.groups[groupId]?.variants[variant] === undefined) {
      section.append(
        label("This drawing is not drawn yet — it has no colors to select.", "wb-note", true),
      );
      return section;
    }
    const drawingKey = `${groupId}|${state}|${selectedStyle}|${variant}`;
    if (addDrawingKey !== drawingKey) {
      addDrawingKey = drawingKey;
      resetAddDraft();
    }
    const fields = engine.tokenFields(groupId, variant, "wallpaper", selectedStyle);
    section.append(
      label(
        "Click a shape in the drawing to select it. Pick the color it should paint with.",
        "wb-pe-sub",
        true,
      ),
    );

    // ---- graphical shape editor (REQ-150) ---------------------------------
    const rawTemplate = engine.artFor(groupId, variant, "wallpaper", selectedStyle);
    const hasTemplate = rawTemplate.trim().includes("<svg");
    const shapes = hasTemplate ? extractShapes(rawTemplate) : [];
    if (typeof shapeSelection === "number" && !shapes.some((shape) => shape.id === shapeSelection)) {
      shapeSelection = null;
    }
    const selectionKey = `${drawingKey}|${
      shapeSelection === null ? "none" : shapeSelection === "all" ? "all" : `shape:${shapeSelection}`
    }`;
    if (editorSelectionKey !== selectionKey) {
      editorSelectionKey = selectionKey;
      addError = "";
      if (typeof shapeSelection === "number") {
        const selectedNow = shapes.find((shape) => shape.id === shapeSelection);
        if (selectedNow !== undefined) {
          const colorStateNow = shapeColorState(selectedNow, fields);
          pendingColor =
            colorStateNow.kind === "automatic"
              ? ""
              : colorStateNow.kind === "role"
                ? colorStateNow.role
                : null;
          const opacityNow = shapeInitialOpacity(selectedNow, fields);
          addAttr = opacityNow?.attr ?? "fill-opacity";
          addValue = opacityNow?.value ?? "0.5";
        } else {
          pendingColor = null;
          addAttr = "fill-opacity";
          addValue = "0.5";
        }
      } else {
        pendingColor = null;
        addAttr = "fill-opacity";
        addValue = "0.5";
      }
    }
    const visibleBase = hasTemplate
      ? withHatchDefs(engine.renderState(groupId, state, variant, "wallpaper", selectedStyle))
      : "";
    const paintedCount = shapes.filter(
      (shape) => shape.placeholder !== null || shape.literal !== "none",
    ).length;
    const editor = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 14,
      css_classes: ["wb-pe-editor"],
    });
    const leftCol = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 10 });
    leftCol.set_size_request(310, -1);
    const rightCol = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, hexpand: true });
    rightCol.set_hexpand(true);
    editor.append(leftCol);
    editor.append(rightCol);

    const previewCard = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      css_classes: ["wb-pe-preview-card"],
    });
    const stage = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-pe-stage"] });
    stage.set_size_request(-1, 300);
    const idPixbuf = hasTemplate ? idPixbufFor(rawTemplate) : null;
    let previewHover: number | null = null;
    if (idPixbuf === null || visibleBase.trim() === "") {
      const fallback = label("Preview unavailable for this drawing.", "wb-pe-fallback", true);
      fallback.set_halign(Gtk.Align.CENTER);
      fallback.set_valign(Gtk.Align.CENTER);
      fallback.set_hexpand(true);
      stage.append(fallback);
    } else {
      const picture = new Gtk.Picture({
        content_fit: Gtk.ContentFit.CONTAIN,
        width_request: SHAPE_PREVIEW_SIZE,
        height_request: SHAPE_PREVIEW_SIZE,
        can_shrink: true,
        css_classes: ["wb-pe-picture"],
      });
      picture.set_halign(Gtk.Align.CENTER);
      picture.set_valign(Gtk.Align.CENTER);
      const refreshPicture = (): void => {
        let svg = visibleBase;
        const selectedNow = typeof shapeSelection === "number" ? shapeSelection : null;
        if (previewHover !== null && previewHover !== selectedNow) {
          const hoverShape = shapes.find((shape) => shape.id === previewHover);
          if (hoverShape) svg = withHighlight(svg, hoverShape, SHAPE_HOVER_COLOR, SHAPE_HOVER_WIDTH);
        }
        if (selectedNow !== null) {
          const selectedShape = shapes.find((shape) => shape.id === selectedNow);
          if (selectedShape) {
            svg = withHighlight(svg, selectedShape, SHAPE_SELECT_COLOR, SHAPE_SELECT_WIDTH);
          }
        }
        picture.set_paintable(textureForSvg(svg, SHAPE_PREVIEW_SIZE));
      };
      refreshPicture();
      const shapeAt = (x: number, y: number): ShapeInfo | null => {
        const alloc = picture.get_allocation();
        const point = mapClickToPixbuf(
          x,
          y,
          alloc.width,
          alloc.height,
          idPixbuf.get_width(),
          idPixbuf.get_height(),
        );
        if (point === null) return null;
        const pixels = idPixbuf.get_pixels();
        const stride = idPixbuf.get_rowstride();
        const channels = idPixbuf.get_n_channels();
        const offset = point.py * stride + point.px * channels;
        if (offset < 0 || offset + Math.max(0, channels - 1) >= pixels.length) return null;
        const alpha = channels === 4 ? pixels[offset + 3] : 255;
        const id = shapeIdFromPixel(pixels[offset], pixels[offset + 1], pixels[offset + 2], alpha);
        if (id === 0) return null;
        return shapes.find((shape) => shape.id === id) ?? null;
      };
      const click = new Gtk.GestureClick();
      click.connect("pressed", (_gesture: object, _presses: number, x: number, y: number) => {
        const shape = shapeAt(x, y);
        const next = shape === null ? null : shape.id;
        if (shapeSelection === next) return;
        shapeSelection = next;
        addError = "";
        renderAll();
      });
      picture.add_controller(click);
      const motion = new Gtk.EventControllerMotion();
      motion.connect("motion", (_controller: object, x: number, y: number) => {
        const shape = shapeAt(x, y);
        const nextHover = shape === null ? null : shape.id;
        if (nextHover === previewHover) return;
        previewHover = nextHover;
        refreshPicture();
      });
      motion.connect("leave", () => {
        if (previewHover === null) return;
        previewHover = null;
        refreshPicture();
      });
      picture.add_controller(motion);
      stage.append(picture);
    }
    previewCard.append(stage);

    const hintRow = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 6,
      css_classes: ["wb-pe-hint"],
    });
    const currentShape =
      typeof shapeSelection === "number"
        ? shapes.find((shape) => shape.id === shapeSelection)
        : undefined;
    const hintMain = label(
      shapeSelection === "all"
        ? "Whole drawing selected"
        : currentShape !== undefined
          ? `Shape ${currentShape.id} selected · ${currentShape.tag}`
          : "Click a shape to select it",
      "wb-pe-hint-main",
    );
    hintMain.set_hexpand(true);
    hintMain.set_ellipsize(Pango.EllipsizeMode.END);
    hintRow.append(hintMain);
    hintRow.append(label("Click background to clear", "wb-pe-hint-side"));
    previewCard.append(hintRow);
    leftCol.append(previewCard);

    const shapesCard = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      css_classes: ["wb-pe-shapes"],
    });
    const shapesHead = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 6,
      css_classes: ["wb-pe-shapes-head"],
    });
    const shapesHeadLabel = label("Shapes in this drawing", "wb-pe-shapes-title");
    shapesHeadLabel.set_hexpand(true);
    shapesHead.append(shapesHeadLabel);
    shapesHead.append(label(String(shapes.length), "wb-pe-shapes-count"));
    shapesCard.append(shapesHead);
    const shapeList = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      css_classes: ["wb-pe-shapes-list"],
    });
    if (shapes.length === 0) {
      shapeList.append(label("No shapes in this drawing.", "wb-pe-shapes-empty", true));
    } else {
      for (const shape of shapes) {
        const summary = shapeColorSummary(shape, fields);
        const row = new Gtk.Button({
          css_classes: ["wb-pe-shape-row", ...(shapeSelection === shape.id ? ["wb-sel"] : [])],
        });
        row.set_halign(Gtk.Align.FILL);
        row.set_hexpand(true);
        const line = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
        line.set_hexpand(true);
        line.append(label(`Shape ${shape.id}`, "wb-pe-shape-sid"));
        line.append(label(shape.tag, "wb-pe-shape-tag"));
        const summaryLabel = label(
          summary.text,
          summary.muted ? "wb-pe-shape-bare" : "wb-pe-shape-tok",
        );
        summaryLabel.set_hexpand(true);
        summaryLabel.set_ellipsize(Pango.EllipsizeMode.END);
        line.append(summaryLabel);
        row.set_child(line);
        row.connect("clicked", () => {
          if (shapeSelection === shape.id) return;
          shapeSelection = shape.id;
          addError = "";
          renderAll();
        });
        shapeList.append(row);
      }
    }
    const shapesScroll = new Gtk.ScrolledWindow({
      hscrollbar_policy: Gtk.PolicyType.NEVER,
      vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
      css_classes: ["wb-pe-shapes-scroll"],
    });
    shapesScroll.set_size_request(-1, Math.min(Math.max(shapes.length, 1), 6) * 36 + 8);
    shapesScroll.set_child(shapeList);
    shapesCard.append(shapesScroll);
    leftCol.append(shapesCard);

    const buildEmptyAssign = (): Gtk.Widget => {
      const empty = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        css_classes: ["wb-pe-assign", "wb-pe-assign-empty"],
      });
      empty.append(label("No shape selected", "wb-pe-assign-title"));
      const note = label(
        "Click a shape in the drawing on the left, or pick one from the shapes list.",
        "wb-pe-note",
        true,
      );
      note.set_margin_top(6);
      note.set_margin_bottom(10);
      empty.append(note);
      const wholeButton = button("Select whole drawing (every painted shape)", ["wb-ghost", "wb-pe-ghost"], () => {
        shapeSelection = "all";
        addError = "";
        renderAll();
      });
      wholeButton.set_halign(Gtk.Align.START);
      empty.append(wholeButton);
      const hintBox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-pe-hintbox"] });
      hintBox.set_margin_top(10);
      hintBox.append(
        label(
          "Whole drawing applies the same color or opacity to every painted shape at once — useful for a simple single-color icon.",
          "wb-pe-note",
          true,
        ),
      );
      empty.append(hintBox);
      return empty;
    };

    const buildAssign = (): Gtk.Widget => {
      const selection = shapeSelection;
      if (selection === null) return buildEmptyAssign();
      const whole = selection === "all";
      const shape = typeof selection === "number" ? shapes.find((entry) => entry.id === selection) : undefined;
      if (!whole && shape === undefined) return buildEmptyAssign();
      const colorState = shape !== undefined ? shapeColorState(shape, fields) : undefined;
      const shapeOpacities = shape !== undefined ? shapeOpacityOn(shape, fields) : [];
      const assign = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        css_classes: ["wb-pe-assign"],
      });
      const header = new Gtk.Box({
        orientation: Gtk.Orientation.HORIZONTAL,
        spacing: 8,
        css_classes: ["wb-pe-assign-head"],
      });
      if (whole) {
        header.append(label("Whole drawing", "wb-pe-assign-title"));
        header.append(label("every painted shape", "wb-pe-badge"));
        assign.append(header);
        const line = label(
          `Applies the chosen color or opacity to all ${paintedCount} painted shapes.`,
          "wb-pe-paint-text",
          true,
        );
        line.set_margin_bottom(10);
        assign.append(line);
      } else {
        if (shape === undefined || colorState === undefined) return buildEmptyAssign();
        header.append(label(`Shape ${shape.id} · ${shape.tag}`, "wb-pe-assign-title"));
        header.append(
          label(
            colorStateBadge(colorState),
            colorState.kind === "fixed" ? "wb-pe-badge wb-pe-badge-warn" : "wb-pe-badge",
          ),
        );
        assign.append(header);
        const paint = new Gtk.Box({
          orientation: Gtk.Orientation.VERTICAL,
          spacing: 2,
          css_classes: ["wb-pe-paint"],
        });
        paint.set_margin_bottom(10);
        const paintRow = new Gtk.Box({
          orientation: Gtk.Orientation.HORIZONTAL,
          spacing: 5,
          css_classes: ["wb-pe-paint-row"],
        });
        paintRow.append(label("Paints with", "wb-pe-paint-label"));
        if (colorState.kind === "role") {
          paintRow.append(roleDot(roleColorFor(colorState.role)));
          paintRow.append(label(colorState.role, "wb-pe-paint-code"));
        } else if (colorState.kind === "automatic") {
          paintRow.append(roleDot(roleColorFor("")));
          paintRow.append(label("automatic surface ink", "wb-pe-paint-code"));
        } else if (colorState.kind === "computed") {
          paintRow.append(label("computed", "wb-pe-paint-code"));
        } else {
          if (/^#[0-9a-fA-F]{6}$/.test(colorState.literal)) {
            paintRow.append(roleDot(roleColorFor(colorState.literal)));
          }
          paintRow.append(label(`fixed ${fixedLiteralLabel(colorState.literal)}`, "wb-pe-paint-code wb-pe-paint-bare"));
        }
        for (const opacity of shapeOpacities) {
          paintRow.append(label(`· opacity ${opacity.value}`, "wb-pe-paint-label"));
        }
        paint.append(paintRow);
        let note: string;
        if (shape.inheritedFromGroup !== undefined) {
          note =
            shape.placeholder === null
              ? "Paint is inherited from an ancestor group; add the paint attribute in the source art first."
              : "Paint is inherited from an ancestor group — assigning a new color cannot override it; opacity keeps it.";
        } else if (colorState.kind === "automatic") {
          note = "This shape uses the automatic surface ink. Pick a color below to give this shape its own color.";
        } else if (colorState.kind === "fixed") {
          note = "This shape paints with a fixed color. Pick a color below to replace it.";
        } else if (colorState.kind === "role") {
          note = `This shape paints with ${colorState.role}. Pick another color below to change it.`;
        } else {
          note = "This shape's color is computed. Pick a color below to change it.";
        }
        paint.append(label(note, "wb-pe-paint-note", true));
        assign.append(paint);
      }

      const modeTabs = new Gtk.Box({
        orientation: Gtk.Orientation.HORIZONTAL,
        spacing: 2,
        css_classes: ["wb-pe-mode-tabs"],
      });
      modeTabs.set_halign(Gtk.Align.START);
      for (const mode of ["color", "opacity"] as const) {
        const tab = new Gtk.Button({
          label: mode === "color" ? "Color" : "Opacity",
          css_classes: ["wb-pe-mode-tab", ...(addMode === mode ? ["wb-sel"] : [])],
        });
        tab.connect("clicked", () => {
          if (addMode === mode) return;
          addMode = mode;
          addError = "";
          renderAll();
        });
        modeTabs.append(tab);
      }
      assign.append(modeTabs);
      assign.append(
        label(
          addMode === "color"
            ? "Paints the shape with a palette color, or the automatic surface ink supplied by the surface."
            : "Controls how transparent this shape is with a number from 0 to 1. The shape keeps its current paint color.",
          "wb-pe-mode-note",
          true,
        ),
      );

      const styleCount = engine.styleDrawingCount(groupId, selectedStyle);
      const styleScopeOk = engine.styleScopeAvailable(groupId, selectedStyle);
      if (!styleScopeOk && applyScope === "style") applyScope = "drawing";
      if (styleScopeOk) {
        const scopeRow = new Gtk.Box({
          orientation: Gtk.Orientation.HORIZONTAL,
          spacing: 8,
          css_classes: ["wb-pe-scope"],
        });
        scopeRow.append(label("Apply to:", "wb-pe-field-label"));
        const scopeSeg = new Gtk.Box({
          orientation: Gtk.Orientation.HORIZONTAL,
          spacing: 5,
          css_classes: ["wb-pe-segmented"],
        });
        const drawingScope = new Gtk.Button({
          label: "This drawing",
          css_classes: ["wb-pe-seg", ...(applyScope === "drawing" ? ["wb-sel"] : [])],
        });
        drawingScope.connect("clicked", () => {
          if (applyScope === "drawing") return;
          applyScope = "drawing";
          addError = "";
          renderAll();
        });
        const styleScope = new Gtk.Button({
          label: `All drawings in the ${selectedStyle} style (${styleCount})`,
          css_classes: ["wb-pe-seg", ...(applyScope === "style" ? ["wb-sel"] : [])],
        });
        styleScope.connect("clicked", () => {
          if (applyScope === "style") return;
          applyScope = "style";
          addError = "";
          renderAll();
        });
        scopeSeg.append(drawingScope);
        scopeSeg.append(styleScope);
        scopeRow.append(scopeSeg);
        assign.append(scopeRow);
      }

      let valueEntry: Gtk.Entry | null = null;
      let afterLine: Gtk.Label | null = null;
      let errorLabel: Gtk.Label | null = null;
      let lastOpacityError = "";
      let attrBeforeCommit: OpacityAttr = addAttr;
      let opacityInputBefore = addValue;
      let refreshLabels: () => void = () => {};
      let chooseColor: (color: string) => void = () => {};
      let commitOpacity: (
        rawInput: string,
        source: "live" | "enter" | "attr",
      ) => { render: boolean } = () => ({ render: false });

      function liveShapeView(): {
        fields: TokenFieldLike[];
        shapes: ShapeInfo[];
        shapeEntry: ShapeInfo | undefined;
        colorStateNow: ShapeColorState | undefined;
      } {
        const fieldsNow = engine.tokenFields(groupId, variant, "wallpaper", selectedStyle);
        const artNow = engine.artFor(groupId, variant, "wallpaper", selectedStyle);
        const shapesNow = artNow.trim().includes("<svg") ? extractShapes(artNow) : [];
        const shapeIdNow = typeof shapeSelection === "number" ? shapeSelection : null;
        const shapeEntry =
          shapeIdNow === null ? undefined : shapesNow.find((entry) => entry.id === shapeIdNow);
        const colorStateNow =
          shapeEntry === undefined ? undefined : shapeColorState(shapeEntry, fieldsNow);
        return { fields: fieldsNow, shapes: shapesNow, shapeEntry, colorStateNow };
      }

      function currentChangeKey(): string {
        const selectionKey =
          shapeSelection === null ? "none" : shapeSelection === "all" ? "all" : `shape:${shapeSelection}`;
        return `${groupId}|${state}|${selectedStyle}|${variant}|${selectionKey}|${applyScope}|${addMode}`;
      }

      function paintedTargets(view: ReturnType<typeof liveShapeView>): ShapeInfo[] {
        return whole
          ? view.shapes.filter((entry) => entry.literal !== "none" || entry.placeholder !== null)
          : view.shapeEntry !== undefined
            ? [view.shapeEntry]
            : [];
      }

      function styleSubject(what: string): string {
        const drawings = `${styleCount} drawing${styleCount === 1 ? "" : "s"}`;
        return `${selectedStyle} style (${drawings}) · ${what}`;
      }

      function styleRulePinValue(token: string): string | undefined {
        return engine.styleMappingsOf(groupId, selectedStyle).find((pin) => pin.token === token)?.value;
      }

      function sentenceCase(text: string): string {
        return text.length === 0 ? text : text[0].toUpperCase() + text.slice(1);
      }

      function colorOutcomeText(color: string): string {
        const verb = color === "" ? "uses" : "paints";
        const colorText = color === "" ? "automatic surface ink" : color;
        if (applyScope === "style") {
          const subject = whole
            ? `every painted shape of all ${styleCount} drawings in the ${selectedStyle} style`
            : `the selected shape of all ${styleCount} drawings in the ${selectedStyle} style`;
          return `${sentenceCase(subject)} now ${verb} ${colorText} · new drawings in this style follow automatically.`;
        }
        return whole
          ? `Every painted shape now ${verb} ${colorText}.`
          : `Shape ${shape?.id ?? ""} now ${verb} ${colorText}.`;
      }

      function colorStatusText(): string {
        if (
          styleRemoveStatus !== null &&
          styleRemoveStatus.group === groupId &&
          styleRemoveStatus.style === selectedStyle
        ) {
          return styleRemoveStatus.text;
        }
        const key = currentChangeKey();
        if (lastApplied !== null && lastApplied.key === key && lastApplied.mode === "color") {
          return lastApplied.appliedStatus;
        }
        if (lastReverted !== null && lastReverted.key === key && lastReverted.mode === "color") {
          return lastReverted.status;
        }
        const view = liveShapeView();
        const targets = paintedTargets(view);
        const targetText =
          applyScope === "style"
            ? `${whole ? "every painted shape" : "the selected shape"} of all ${styleCount} drawings in the ${selectedStyle} style`
            : whole
              ? "every painted shape"
              : `Shape ${shape?.id ?? ""}`;
        const suffix =
          applyScope === "style" ? " · new drawings in this style follow automatically." : ".";
        if (pendingColor === null) {
          return `Pick a color to apply it immediately to ${targetText}${suffix}`;
        }
        const matches =
          targets.length > 0 &&
          targets.every((entry) => pendingColorMatches(shapeColorState(entry, view.fields), pendingColor));
        if (matches) return colorOutcomeText(pendingColor);
        return `Click a color to apply it immediately to ${targetText}${suffix}`;
      }

      function opacityOutcomeText(raw: string): string {
        const view = liveShapeView();
        if (applyScope === "style") {
          const subject = whole
            ? `every painted shape of all ${styleCount} drawings in the ${selectedStyle} style`
            : `the selected shape of all ${styleCount} drawings in the ${selectedStyle} style`;
          return `${sentenceCase(subject)} now has opacity ${raw} on ${addAttr} · new drawings in this style follow automatically.`;
        }
        if (whole) return `Every painted shape now has opacity ${raw} on ${addAttr}. Colors stay.`;
        const state = view.colorStateNow;
        const colorClause =
          state?.kind === "fixed"
            ? "Its fixed color stays."
            : state?.kind === "computed"
              ? "Its computed color stays."
              : `Its color stays ${state === undefined ? "unchanged" : colorStateLabel(state)}.`;
        return `Shape ${shape?.id ?? ""} now has opacity ${raw} on ${addAttr}. ${colorClause}`;
      }

      function opacityMatches(raw: string): boolean {
        const draft = parseOpacityDraft(raw);
        if (!draft.ok) return false;
        const number = draft.number;
        const view = liveShapeView();
        const targets = whole
          ? view.shapes.filter((entry) => entry.literal !== "none" || entry.placeholder !== null)
          : view.shapeEntry !== undefined
            ? [view.shapeEntry]
            : [];
        return (
          targets.length > 0 &&
          targets.every((entry) => {
            const current = shapeOpacityValueOn(entry, addAttr, view.fields);
            return (
              current !== null &&
              Number.isFinite(Number(current)) &&
              Number(current) === number
            );
          })
        );
      }

      function opacityStatusText(): string {
        if (
          styleRemoveStatus !== null &&
          styleRemoveStatus.group === groupId &&
          styleRemoveStatus.style === selectedStyle
        ) {
          return styleRemoveStatus.text;
        }
        const draft = parseOpacityDraft(addValue);
        if (!draft.ok) return draft.message;
        const key = currentChangeKey();
        if (lastApplied !== null && lastApplied.key === key && lastApplied.mode === "opacity") {
          return lastApplied.appliedStatus;
        }
        if (lastReverted !== null && lastReverted.key === key && lastReverted.mode === "opacity") {
          return lastReverted.status;
        }
        if (opacityMatches(draft.value)) return opacityOutcomeText(draft.value);
        const targetText =
          applyScope === "style"
            ? `${whole ? "every painted shape" : "the selected shape"} of all ${styleCount} drawings in the ${selectedStyle} style`
            : whole
              ? "every painted shape"
              : `Shape ${shape?.id ?? ""}`;
        return `Type a value from 0 to 1 to set opacity ${draft.value} on ${targetText}${
          applyScope === "style" ? " immediately · new drawings follow automatically." : " immediately."
        }`;
      }

      function applyColorNow(color: string): {
        ok: boolean;
        noop: boolean;
        message: string;
        error?: string;
        applied?: {
          snapshot: WorkbenchStagingSnapshot;
          status: string;
          revertedStatusText: string;
        };
      } {
        const targetId = whole ? null : shape?.id ?? null;
        if (applyScope === "style") {
          const view = liveShapeView();
          const targets = paintedTargets(view);
          const choice = engine.colorTokenChoice(
            groupId,
            variant,
            "wallpaper",
            selectedStyle,
            color,
            { scope: "style", shapeId: targetId },
          );
          const snapshot = engine.captureStaging();
          const before = JSON.stringify(engine.writeInstructions());
          const stylePin = styleRulePinValue(choice.token);
          const beforeLabel =
            stylePin !== undefined && stylePin !== ""
              ? stylePin
              : uniqueTransitionLabel(
                  targets.map((entry) =>
                    transitionColorLabel(shapeColorState(entry, view.fields)),
                  ),
                );
          const afterLabel = transitionColorText(color);
          const part = humanTokenPart(choice.token);
          const status = styleColorChangeStatus(
            selectedStyle,
            styleCount,
            part,
            beforeLabel,
            afterLabel,
          );
          const reverted = revertedStatus(styleSubject(part), beforeLabel);
          const result = engine.addPlaceholder({
            group: groupId,
            variant,
            shapeId: targetId,
            token: choice.token,
            ...(color === "" ? {} : { role: color }),
            pin: color === "" ? false : choice.pin,
            scope: "style",
            style: selectedStyle,
          });
          if (!result.ok) {
            engine.restoreStaging(snapshot);
            return {
              ok: false,
              noop: false,
              message: "",
              error: result.reason ?? "could not apply the color to the style",
            };
          }
          const noop = before === JSON.stringify(engine.writeInstructions());
          return {
            ok: true,
            noop,
            message: colorOutcomeText(color),
            applied: { snapshot, status, revertedStatusText: reverted },
          };
        }
        const view = liveShapeView();
        const targets = paintedTargets(view);
        if (targets.length === 0) {
          return { ok: false, noop: false, message: "", error: "no shape to apply the color to" };
        }
        const already = targets.every((entry) =>
          pendingColorMatches(shapeColorState(entry, view.fields), color),
        );
        const message = colorOutcomeText(color);
        if (already) return { ok: true, noop: true, message };
        const snapshot = engine.captureStaging();
        const before = JSON.stringify(engine.writeInstructions());
        const beforeLabel = uniqueTransitionLabel(
          targets.map((entry) => transitionColorLabel(shapeColorState(entry, view.fields))),
        );
        const afterLabel = transitionColorText(color);
        const subject = whole ? "Every painted shape" : `Shape ${shape?.id ?? ""}`;
        const status = colorChangeStatus(subject, beforeLabel, afterLabel);
        const reverted = revertedStatus(subject, beforeLabel);
        const choice = engine.colorTokenChoice(groupId, variant, "wallpaper", selectedStyle, color);
        const result = engine.addPlaceholder({
          group: groupId,
          variant,
          shapeId: targetId,
          token: choice.token,
          ...(color === "" || !choice.pin ? {} : { role: color }),
          pin: choice.pin,
        });
        if (!result.ok) {
          engine.restoreStaging(snapshot);
          return {
            ok: false,
            noop: false,
            message: "",
            error: result.reason ?? "could not apply the color",
          };
        }
        const noop = before === JSON.stringify(engine.writeInstructions());
        return {
          ok: true,
          noop,
          message,
          applied: { snapshot, status, revertedStatusText: reverted },
        };
      }

      chooseColor = (color: string) => {
        const key = currentChangeKey();
        const previousPendingColor = pendingColor;
        const previousAddValue = addValue;
        const previousAddAttr = addAttr;
        const outcome = applyColorNow(color);
        if (!outcome.ok) {
          addError = outcome.error ?? "could not apply the color";
          toast(addError);
          refreshLabels();
          return;
        }
        addError = "";
        pendingColor = color;
        styleRemoveStatus = null;
        if (!outcome.noop) {
          if (outcome.applied !== undefined) {
            lastApplied = {
              key,
              mode: "color",
              snapshot: outcome.applied.snapshot,
              appliedStatus: outcome.applied.status,
              revertedStatusText: outcome.applied.revertedStatusText,
              previousPendingColor,
              previousAddValue,
              previousAddAttr,
            };
          }
          lastReverted = null;
          toast(outcome.message);
        }
        renderAll();
      };

      commitOpacity = (rawInput: string, source: "live" | "enter" | "attr") => {
        if (source === "live") addValue = rawInput;
        const draft = parseOpacityDraft(rawInput);
        if (!draft.ok) {
          const message = draft.message;
          addError = source === "enter" ? message : "";
          if (source === "enter") toast(message);
          refreshLabels();
          return { render: false };
        }
        const raw = draft.value;
        const number = draft.number;
        addError = "";
        const key = currentChangeKey();
        const view = liveShapeView();
        const previousPendingColor = pendingColor;
        const previousAddValue = source === "live" ? opacityInputBefore : addValue;
        const previousAddAttr = source === "attr" ? attrBeforeCommit : addAttr;
        const applyError = (reason: string): { render: boolean } => {
          const repeated = lastOpacityError === reason;
          lastOpacityError = reason;
          addError = reason;
          if (!repeated || source !== "live") toast(reason);
          refreshLabels();
          return { render: false };
        };
        const recordApplied = (
          snapshot: WorkbenchStagingSnapshot,
          status: string,
          reverted: string,
          beforeText: string,
        ): void => {
          lastApplied = {
            key,
            mode: "opacity",
            snapshot,
            appliedStatus: status,
            revertedStatusText: reverted,
            previousPendingColor,
            previousAddValue: parseOpacityDraft(beforeText).ok ? beforeText : previousAddValue,
            previousAddAttr,
          };
          lastReverted = null;
        };
        if (applyScope === "style") {
          const targetId = whole ? null : shape?.id ?? null;
          const targets = paintedTargets(view);
          const choice = engine.opacityTokenChoice(
            groupId,
            variant,
            "wallpaper",
            selectedStyle,
            targetId,
            addAttr,
            raw,
            { scope: "style" },
          );
          const snapshot = engine.captureStaging();
          const before = JSON.stringify(engine.writeInstructions());
          const stylePin = styleRulePinValue(choice.token);
          const beforeText =
            stylePin !== undefined && stylePin !== ""
              ? stylePin
              : uniqueTransitionLabel(
                  targets.map(
                    (entry) => shapeOpacityValueOn(entry, addAttr, view.fields) ?? "none",
                  ),
                );
          const status = styleOpacityChangeStatus(
            selectedStyle,
            styleCount,
            addAttr,
            beforeText,
            raw,
          );
          const reverted = revertedStatus(styleSubject(addAttr), beforeText);
          const result = engine.addPlaceholder({
            group: groupId,
            variant,
            shapeId: targetId,
            token: choice.token,
            attr: addAttr,
            value: raw,
            pin: choice.pin,
            scope: "style",
            style: selectedStyle,
          });
          if (!result.ok) {
            engine.restoreStaging(snapshot);
            return applyError(result.reason ?? "could not apply opacity to the style");
          }
          const noop = before === JSON.stringify(engine.writeInstructions());
          if (!noop) {
            styleRemoveStatus = null;
            lastOpacityError = "";
            recordApplied(snapshot, status, reverted, beforeText);
            const subject = whole
              ? `every painted shape of all ${styleCount} drawings in the ${selectedStyle} style`
              : `the selected shape of all ${styleCount} drawings in the ${selectedStyle} style`;
            toast(`${subject} now has opacity ${raw} on ${addAttr}`);
          }
          refreshLabels();
          return { render: !noop };
        }
        const used = new Set<string>();
        for (const field of view.fields) used.add(field.token);
        for (const mapping of engine.colorMappings(groupId, variant)) used.add(mapping.token);
        if (whole) {
          const targets = paintedTargets(view);
          if (targets.length === 0) return applyError("no painted shape to change");
          const already = targets.every((entry) => {
            const current = shapeOpacityValueOn(entry, addAttr, view.fields);
            return (
              current !== null &&
              Number.isFinite(Number(current)) &&
              Number(current) === number
            );
          });
          if (already) {
            lastOpacityError = "";
            refreshLabels();
            return { render: false };
          }
          const snapshot = engine.captureStaging();
          const before = JSON.stringify(engine.writeInstructions());
          const beforeText = uniqueTransitionLabel(
            targets.map((entry) => shapeOpacityValueOn(entry, addAttr, view.fields) ?? "none"),
          );
          const status = opacityChangeStatus("Every painted shape", addAttr, beforeText, raw);
          const reverted = revertedStatus(`Every painted shape ${addAttr}`, beforeText);
          const tokens = targets.map((entry) =>
            opacityPlaceholderToken(shapeAttrValue(entry.element, addAttr)),
          );
          const shared =
            tokens.length > 0 && tokens[0] !== null && tokens.every((token) => token === tokens[0])
              ? tokens[0]
              : null;
          if (shared !== null) {
            if (
              !engine.stageScopedTokens(groupId, variant, selectedStyle, {
                [shared]: { value: raw, scope: "drawing" },
              })
            ) {
              engine.restoreStaging(snapshot);
              return applyError("could not change opacity for the drawing");
            }
          } else {
            const token = opacityTokenForAttr({ attr: addAttr, shapeId: null, used });
            const result = engine.addPlaceholder({
              group: groupId,
              variant,
              shapeId: null,
              token,
              attr: addAttr,
              value: raw,
            });
            if (!result.ok) {
              engine.restoreStaging(snapshot);
              return applyError(result.reason ?? "could not apply opacity");
            }
          }
          lastOpacityError = "";
          recordApplied(snapshot, status, reverted, beforeText);
          toast(`every painted shape now has opacity ${raw} on ${addAttr}`);
          refreshLabels();
          return { render: true };
        }
        const shapeNow =
          typeof shapeSelection === "number"
            ? view.shapes.find((entry) => entry.id === shapeSelection)
            : undefined;
        if (shapeNow === undefined) return { render: false };
        const current = shapeOpacityValueOn(shapeNow, addAttr, view.fields);
        const already =
          current !== null && Number.isFinite(Number(current)) && Number(current) === number;
        if (already) {
          lastOpacityError = "";
          refreshLabels();
          return { render: false };
        }
        const snapshot = engine.captureStaging();
        const beforeText = current ?? "none";
        const subject = `Shape ${shapeNow.id}`;
        const status = opacityChangeStatus(subject, addAttr, beforeText, raw);
        const reverted = revertedStatus(`${subject} ${addAttr}`, beforeText);
        const existingToken = opacityPlaceholderToken(shapeAttrValue(shapeNow.element, addAttr));
        if (existingToken !== null) {
          if (
            !engine.stageScopedTokens(groupId, variant, selectedStyle, {
              [existingToken]: { value: raw, scope: "drawing" },
            })
          ) {
            engine.restoreStaging(snapshot);
            return applyError("could not change opacity for this shape");
          }
        } else {
          const token = opacityTokenForAttr({ attr: addAttr, shapeId: shapeNow.id, used });
          const result = engine.addPlaceholder({
            group: groupId,
            variant,
            shapeId: shapeNow.id,
            token,
            attr: addAttr,
            value: raw,
          });
          if (!result.ok) {
            engine.restoreStaging(snapshot);
            return applyError(result.reason ?? "could not apply opacity");
          }
        }
        lastOpacityError = "";
        recordApplied(snapshot, status, reverted, beforeText);
        toast(`Shape ${shapeNow.id} now has opacity ${raw} on ${addAttr}`);
        refreshLabels();
        return { render: true };
      };

      if (addMode === "color") {
        const colorSection = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4 });
        colorSection.add_css_class("wb-pe-form-row");
        colorSection.append(label("Color", "wb-pe-field-label"));
        const autoButton = new Gtk.Button({
          css_classes: [
            "wb-pe-role",
            "wb-pe-auto-option",
            ...(pendingColor === "" ? ["wb-sel"] : []),
          ],
        });
        autoButton.set_hexpand(true);
        autoButton.set_halign(Gtk.Align.FILL);
        const autoContent = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
        autoContent.append(roleDot(roleColorFor("")));
        autoContent.append(label("Automatic surface ink", "wb-pe-role-name"));
        autoButton.set_child(autoContent);
        autoButton.connect("clicked", () => {
          chooseColor("");
        });
        colorSection.append(autoButton);
        const roleOptions = engine.roleOptions(pendingColor ?? "").filter((option) => option.role !== "");
        if (roleOptions.length === 0) {
          colorSection.append(label("No palette roles are available in the current skin.", "wb-pe-tiny", true));
        } else {
          const roleGrid = new Gtk.Grid({
            column_spacing: 5,
            row_spacing: 5,
            column_homogeneous: true,
            css_classes: ["wb-pe-role-grid"],
          });
          let col = 0;
          let row = 0;
          for (const option of roleOptions) {
            const roleButton = new Gtk.Button({
              css_classes: [
                "wb-pe-role",
                ...(pendingColor === option.role ? ["wb-sel"] : []),
                ...(option.available ? [] : ["wb-pe-role-unavailable"]),
              ],
            });
            roleButton.set_sensitive(option.available);
            roleButton.set_hexpand(true);
            roleButton.set_halign(Gtk.Align.FILL);
            const content = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 1 });
            const nameLine = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
            nameLine.append(roleDot(option.color));
            const nameLabel = label(option.role, "wb-pe-role-name");
            nameLabel.set_hexpand(true);
            nameLabel.set_ellipsize(Pango.EllipsizeMode.END);
            nameLine.append(nameLabel);
            content.append(nameLine);
            if (!option.available) content.append(label("not in palette", "wb-pe-role-hint"));
            roleButton.set_child(content);
            roleButton.connect("clicked", () => {
              if (!option.available) return;
              chooseColor(option.role);
            });
            roleGrid.attach(roleButton, col, row, 1, 1);
            col += 1;
            if (col === 2) {
              col = 0;
              row += 1;
            }
          }
          const roleScroll = new Gtk.ScrolledWindow({
            hscrollbar_policy: Gtk.PolicyType.NEVER,
            vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
            css_classes: ["wb-pe-role-scroll"],
          });
          roleScroll.set_size_request(-1, 280);
          roleScroll.set_child(roleGrid);
          colorSection.append(roleScroll);
        }
        colorSection.append(
          label(
            "The live color of this role is shown by the swatch. The provider supplies the actual color. Clicking a color applies it immediately.",
            "wb-pe-tiny",
            true,
          ),
        );
        assign.append(colorSection);
      } else {
        const attrSection = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4 });
        attrSection.add_css_class("wb-pe-form-row");
        attrSection.append(label("Which opacity attribute?", "wb-pe-field-label"));
        const segmented = new Gtk.Box({
          orientation: Gtk.Orientation.HORIZONTAL,
          spacing: 5,
          css_classes: ["wb-pe-segmented"],
        });
        for (const attr of OPACITY_ATTRS) {
          const seg = new Gtk.Button({
            label: attr,
            css_classes: ["wb-pe-seg", ...(attr === addAttr ? ["wb-sel"] : [])],
          });
          seg.connect("clicked", () => {
            if (addAttr === attr) return;
            attrBeforeCommit = addAttr;
            addAttr = attr;
            addError = "";
            const currentText = valueEntry?.get_text() ?? addValue;
            commitOpacity(currentText, "attr");
            renderAll();
          });
          segmented.append(seg);
        }
        attrSection.append(segmented);
        assign.append(attrSection);
        const valueSection = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4 });
        valueSection.add_css_class("wb-pe-form-row");
        valueSection.append(label("Value (0 to 1)", "wb-pe-field-label"));
        const valueInput = new Gtk.Entry({
          text: addValue,
          width_chars: 8,
          css_classes: ["wb-pe-input", "wb-pe-value"],
        });
        valueInput.set_halign(Gtk.Align.START);
        valueInput.set_size_request(130, -1);
        valueInput.connect("changed", () => {
          opacityInputBefore = addValue;
          addValue = valueInput.get_text();
          const outcome = commitOpacity(addValue, "live");
          if (outcome.render) scheduleTypingRender(valueInput);
          else {
            if (typingRenderQueued) pendingTypingCaret = valueInput.get_position();
            refreshLabels();
          }
        });
        valueInput.connect("activate", () => {
          addValue = valueInput.get_text();
          const outcome = commitOpacity(addValue, "enter");
          if (outcome.render) renderAll();
          else refreshLabels();
        });
        valueEntry = valueInput;
        if (pendingTypingCaret !== null) {
          const caret = pendingTypingCaret;
          pendingTypingCaret = null;
          GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (valueInput.get_parent() !== null) {
              valueInput.grab_focus();
              valueInput.set_position(
                Math.max(0, Math.min(caret, valueInput.get_text().length)),
              );
            }
            return false;
          });
        }
        valueSection.append(valueInput);
        assign.append(valueSection);
        assign.append(
          label(
            "Values from 0 to 1 apply as you type. The shape keeps its current paint color.",
            "wb-pe-tiny",
            true,
          ),
        );
      }

      afterLine = new Gtk.Label({
        label: addMode === "color" ? colorStatusText() : opacityStatusText(),
        xalign: 0,
        wrap: true,
        css_classes: ["wb-pe-note", "wb-pe-status"],
      });
      afterLine.set_lines(STATUS_LINES);
      afterLine.set_ellipsize(Pango.EllipsizeMode.END);
      afterLine.set_wrap_mode(Pango.WrapMode.WORD_CHAR);
      afterLine.set_size_request(-1, STATUS_HEIGHT);
      afterLine.set_hexpand(true);
      afterLine.set_valign(Gtk.Align.START);
      afterLine.set_margin_top(8);
      assign.append(afterLine);
      errorLabel = new Gtk.Label({
        label: addError,
        xalign: 0,
        wrap: true,
        css_classes: ["wb-add-error", "wb-pe-error"],
      });
      errorLabel.set_lines(ERROR_LINES);
      errorLabel.set_ellipsize(Pango.EllipsizeMode.END);
      errorLabel.set_wrap_mode(Pango.WrapMode.WORD_CHAR);
      errorLabel.set_size_request(-1, ERROR_HEIGHT);
      errorLabel.set_hexpand(true);
      errorLabel.set_valign(Gtk.Align.START);
      errorLabel.set_margin_top(2);
      refreshLabels = () => {
        if (afterLine !== null) {
          afterLine.set_label(addMode === "color" ? colorStatusText() : opacityStatusText());
        }
        if (errorLabel !== null) {
          errorLabel.set_label(addError);
        }
      };
      const actions = new Gtk.Box({
        orientation: Gtk.Orientation.HORIZONTAL,
        spacing: 8,
        css_classes: ["wb-pe-actions"],
      });
      actions.append(
        button("Clear selection", ["wb-ghost", "wb-pe-ghost"], () => {
          shapeSelection = null;
          addError = "";
          lastApplied = null;
          lastReverted = null;
          styleRemoveStatus = null;
          renderAll();
        }),
      );
      const revertButton = button("Revert", ["wb-ghost", "wb-pe-revert"], () => {
        if (lastApplied === null) return;
        const change = lastApplied;
        engine.restoreStaging(change.snapshot);
        lastApplied = null;
        styleRemoveStatus = null;
        lastReverted = { key: change.key, mode: change.mode, status: change.revertedStatusText };
        addError = "";
        pendingColor = change.previousPendingColor;
        addValue = change.previousAddValue;
        addAttr = change.previousAddAttr;
        addMode = change.mode;
        renderAll();
      });
      revertButton.set_visible(lastApplied !== null && lastApplied.key === currentChangeKey());
      actions.append(revertButton);
      assign.append(actions);
      assign.append(errorLabel);
      return assign;
    };
    rightCol.append(buildAssign());
    section.append(editor);

    const stylePins = engine.styleMappingsOf(groupId, selectedStyle);
    const defined = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 6,
      css_classes: ["wb-pe-style-defined"],
    });
    defined.append(label(`Defined for the ${selectedStyle} style`, "wb-pe-field-label"));
    if (stylePins.length === 0) {
      defined.append(label("No colors are defined for this style yet.", "wb-pe-note", true));
    } else {
      for (const pin of stylePins) {
        const row = new Gtk.Box({
          orientation: Gtk.Orientation.HORIZONTAL,
          spacing: 6,
          css_classes: ["wb-pe-style-row"],
        });
        if (pin.family === "color") row.append(roleDot(roleColorFor(pin.value)));
        const summary = styleMappingSummary(pin.token, pin.value);
        const summaryLabel = label(summary, "wb-pe-style-summary");
        summaryLabel.set_hexpand(true);
        summaryLabel.set_ellipsize(Pango.EllipsizeMode.END);
        row.append(summaryLabel);
        row.append(
          button("Change", ["wb-ghost", "wb-pe-ghost"], () => {
            applyScope = "style";
            addError = "";
            if (pin.family === "color") {
              addMode = "color";
              pendingColor = pin.value;
              const match = shapes.find((entry) => entry.placeholder === pin.token);
              if (match !== undefined) shapeSelection = match.id;
            } else {
              addMode = "opacity";
              addValue = pin.value;
              const match = shapes.find((entry) =>
                OPACITY_ATTRS.some(
                  (attr) => opacityPlaceholderToken(shapeAttrValue(entry.element, attr)) === pin.token,
                ),
              );
              if (match !== undefined) {
                shapeSelection = match.id;
                const found = OPACITY_ATTRS.find(
                  (attr) => opacityPlaceholderToken(shapeAttrValue(match.element, attr)) === pin.token,
                );
                if (found !== undefined) addAttr = found;
              }
            }
            renderAll();
          }),
        );
        row.append(
          button("Remove", ["wb-ghost", "wb-pe-ghost"], () => {
            const result = engine.removeStylePinResult(groupId, selectedStyle, pin.token);
            if (result.ok) {
              addError = "";
              lastApplied = null;
              lastReverted = null;
              const message = styleRuleRemovedStatus(selectedStyle, summary, result.restored === true);
              styleRemoveStatus = { group: groupId, style: selectedStyle, text: message };
              toast(message);
            } else {
              const message = result.reason ?? "Could not remove this style color.";
              styleRemoveStatus = null;
              addError = message;
              toast(message);
            }
            renderAll();
          }),
        );
        defined.append(row);
      }
    }
    section.append(defined);
    return section;
  }

  /**
   * Identity of the right pane's current content. In-place edits (shape
   * selection, palette color click, live opacity, scope/tab switch, style
   * Change/Remove) keep it unchanged so renderPane() preserves the scroll
   * offset. Navigating to another icon, drawing (state/style), place or New
   * icon changes it and starts the fresh pane at the top.
   */
  function rightPaneIdentity(): string {
    if (newIconOpen) return "new-icon";
    if (selectedGroup !== null) {
      const groupId = selectedGroup;
      const styles = engine.stylesOf(groupId);
      const style = styles.includes(selectedStyle) ? selectedStyle : (styles[0] ?? "default");
      const states = engine.stateKeys(groupId);
      const state =
        selectedState !== null && states.includes(selectedState) ? selectedState : (states[0] ?? "");
      return `icon|${groupId}|${style}|${state}`;
    }
    const slot = selectedSlot;
    return slot === null
      ? "place|none"
      : `place|${slot.consumer}|${slot.panel}|${slot.id}`;
  }

  function cancelPendingRightScroll(): void {
    if (pendingRightScroll === null) return;
    const adjustment = rightScroll.get_vadjustment();
    if (adjustment !== null) {
      try {
        adjustment.disconnect(pendingRightScroll.changedId);
      } catch {
        // The adjustment can already be disposed while the view tears down.
      }
    }
    pendingRightScroll = null;
  }

  /**
   * Restore the captured right-pane scroll after the replacement child is
   * laid out: the `changed` signal fires once GTK publishes the new upper
   * bound, and the post-layout idle settles short panes/clamps the target.
   * A naive synchronous set_value before allocation would clamp to 0.
   */
  function restoreRightScrollAfterLayout(target: number): void {
    cancelPendingRightScroll();
    if (target <= 0) return;
    const adjustment = rightScroll.get_vadjustment();
    if (adjustment === null) return;
    let changedId = 0;
    let settled = false;
    const apply = (final: boolean): void => {
      if (settled || pendingRightScroll?.changedId !== changedId) return;
      const lower = adjustment.get_lower();
      const max = Math.max(lower, adjustment.get_upper() - adjustment.get_page_size());
      if (!final && max <= lower) return;
      adjustment.set_value(Math.min(target, max));
      if (final) {
        settled = true;
        adjustment.disconnect(changedId);
        pendingRightScroll = null;
      }
    };
    changedId = adjustment.connect("changed", () => apply(false));
    pendingRightScroll = { changedId, value: target };
    GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
      apply(true);
      return false;
    });
  }

  function renderPane(): void {
    const identity = rightPaneIdentity();
    const samePane = identity === rightPaneKey;
    const adjustment = rightScroll.get_vadjustment();
    const previousScroll =
      samePane && adjustment !== null
        ? (pendingRightScroll?.value ?? adjustment.get_value())
        : 0;
    cancelPendingRightScroll();
    clearHost(right);
    if (newIconOpen) right.append(newIconPane());
    else if (selectedGroup !== null) right.append(iconPane());
    else right.append(placePane());
    rightPaneKey = identity;
    const postAdjustment = rightScroll.get_vadjustment();
    if (postAdjustment !== null) {
      if (samePane && previousScroll > 0) restoreRightScrollAfterLayout(previousScroll);
      else if (!samePane) postAdjustment.set_value(postAdjustment.get_lower());
    }
    const notice = props.notice();
    status.set_label(
      notice !== null
        ? notice
        : engine.stagedCount() === 0
          ? "No changes yet. A Shows change is saved to the app's icon file and applied live; Save keeps drawing changes in the repo."
          : `${engine.stagedCount()} change${engine.stagedCount() === 1 ? "" : "s"} to save - Save writes the repo, then the desktop refreshes.`,
    );
  }

  /** Rebuild after a live opacity edit, restoring the entry caret on the next idle. */
  function scheduleTypingRender(entry: Gtk.Entry): void {
    pendingTypingCaret = entry.get_position();
    if (typingRenderQueued) return;
    typingRenderQueued = true;
    GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
      typingRenderQueued = false;
      renderAll();
      return false;
    });
  }

  function renderAll(): void {
    closeMenu();
    renderSidebar();
    renderPane();
    renderPicker();
    const inputs = props.inputs();
    targetLabel.set_label(
      targetFooterLabel(isSpinePath(inputs.iconsYaml) ? "installed" : "repo", props.repoRoot()),
    );
    renderFooter();
  }

  function renderFooter(): void {
    discard.set_sensitive(engine.stagedCount() > 0);
    save.set_sensitive(engine.stagedCount() > 0);
    save.set_label(
      engine.stagedCount() === 0
        ? "Save & regenerate"
        : `Save & regenerate (${engine.stagedCount()})`,
    );
  }

  async function saveAll(): Promise<void> {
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
    if (result.ok) engine.captureSnapshot(current.iconsYaml, current.templateRoot);
    if (result.ok) {
      lastApplied = null;
      lastReverted = null;
    }
    loadCorpus();
    reloadManifests();
    renderAll();
    if (result.ok) {
      status.set_label(`done - ${result.pipeline.join(" -> ")} - the desktop now runs your icons`);
      toast("saved -> runtime regenerated -> apps refreshed");
      props.onSaved();
    } else {
      status.set_label(`save failed: ${result.error ?? "unknown error"}`);
      toast("save failed - staging is intact");
    }
  }

  loadCorpus();
  reloadManifests();
  // Open on a real place so the pane is never empty: the network icon is the
  // one every session touches (state ladder, bar and panel drawings).
  for (const consumer of consumers) {
    if (consumer.id !== "bar") continue;
    for (const panel of consumer.panels) {
      const target = panel.slots.find((slot) => slot.id === "bar-network") ?? panel.slots[0];
      if (target !== undefined) {
        selectedSlot = target;
        selectedPanelLabel = "Bar";
        selectedConsumerLabel = consumer.label;
        break;
      }
    }
  }
  renderAll();
  // The mapping show is loaded asynchronously (and refreshed after a save or a
  // target change); rebuild the corpus so an initially empty pane fills in.
  createEffect(() => {
    props.show();
    props.inputs().iconsYaml;
    loadCorpus();
    reloadManifests();
    renderAll();
  });
  // A wallpaper change repaints the provider palette while this window stays
  // open. Track the roles so previews, role swatches and dropdown dots follow
  // the live theme instead of the palette captured at construction.
  let paletteFp = paletteFingerprint(props.palette());
  createEffect(() => {
    const next = props.palette();
    const fp = paletteFingerprint(next);
    if (fp === paletteFp) return;
    paletteFp = fp;
    engine.setPalette(next);
    renderAll();
  });
  return overlay;
}
