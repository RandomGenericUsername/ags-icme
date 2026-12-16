// The library and consumer inspectors (doc 118 §8, REQ-019).
//
// Left-pane structure lives in `Workbench.ts`; this file renders the two
// read-only/assignment panes:
//
//   group inspector: states for the selected style + used-by references
//   slot inspector:  consumer/panel/slot, the fixed state and the compatible
//                    group choice; "prepare" writes/copies the manifest edit
//
// Neither pane offers a skin/surface picker. The surface is the manifest's (or
// the group's primary surface in the library). Pure structure comes from
// `lib/workbench/manifests.ts`; this file owns GTK only.

import { Gdk, Gtk } from "ags/gtk4";
import Pango from "gi://Pango?version=1.0";
import type { Workbench } from "../../lib/workbench/engine.ts";
import type { Corpus } from "../../lib/workbench/corpus.ts";
import type { Surface } from "../../lib/workbench/layout.ts";
import {
  addSpotEligibility,
  APP_DRAWN_CONSUMER,
  APP_DRAWN_PANEL,
  consumerSupportsManifestPanels,
  groupsServing,
  labelForId,
  SPOT_ELEMENT_KINDS,
  type AddPanelSpec,
  type AddSpotSpec,
  type LibraryGroup,
  type PreparedManifest,
  type SlotLookup,
  type SpotElementKind,
  type UsageConsumer,
  type UsagePanel,
  type UsageSlot,
} from "../../lib/workbench/manifests.ts";
import type { ApplyResult } from "../../lib/workbench/apply.ts";
import {
  ADD_PANEL_LABEL,
  ADD_SPOT_LABEL,
  APPLY_LABEL,
  BUTTON_ACTION_HELP,
  NO_REGISTERED_ACTIONS,
  STRUCTURE_BOUNDARY,
  stagedStyleToast,
  surfaceStyleSummary,
} from "../../lib/workbench/copy.ts";
import { spotInspectorModel } from "../../lib/workbench/spot.ts";
import { glyphPicture, iconPicture, GLYPHS } from "./glyph.ts";

function label(text: string, css: string, wrap = false): Gtk.Label {
  return new Gtk.Label({ label: text, xalign: 0, css_classes: [css], wrap });
}

function section(text: string): Gtk.Label {
  return label(text.toUpperCase(), "wb-sec");
}

function button(text: string, css: string[], onClick: () => void): Gtk.Button {
  const control = new Gtk.Button({ label: text, css_classes: css });
  control.connect("clicked", onClick);
  return control;
}

function picture(svg: string, size: number): Gtk.Picture {
  return iconPicture(svg, size);
}

function textMeta(text: string): Gtk.Label {
  return new Gtk.Label({
    label: text,
    xalign: 0,
    css_classes: ["wb-ins-meta"],
    ellipsize: Pango.EllipsizeMode.END,
    wrap: false,
  });
}

function chip(text: string, css: string): Gtk.Label {
  return new Gtk.Label({ label: text, css_classes: ["wb-chip", css] });
}

function scrollable(child: Gtk.Widget): Gtk.ScrolledWindow {
  const scroll = new Gtk.ScrolledWindow({
    hscrollbar_policy: Gtk.PolicyType.NEVER,
    vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
    hexpand: true,
    vexpand: true,
  });
  scroll.set_child(child);
  return scroll;
}

export interface GroupInspectorProps {
  engine: Workbench;
  group: LibraryGroup;
  style: string;
  surface: Surface;
  onStyle(style: string): void;
  onDrawing(state: string, style: string): void;
  onOpenSlot(slot: UsageSlot): void;
  onAssign(group: string, surface: Surface): void;
  /** Re-render the pane and footer after a staged style pick. */
  onChanged(): void;
  /** Show a refusal for a style the surface cannot render. */
  onToast(message: string): void;
}

export function groupInspector(props: GroupInspectorProps): Gtk.Widget {
  const group = props.group;
  const corpus = props.engine.groups[group.id];
  const body = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0, css_classes: ["wb-inspector"] });

  const head = new Gtk.Box({ spacing: 10, css_classes: ["wb-ins-head"] });
  const first = corpus ? props.engine.tilesForStyle(group.id, props.style)[0] : undefined;
  const art =
    first !== undefined && corpus
      ? props.engine.renderState(group.id, first.state, first.variant, props.surface, props.style)
      : "";
  head.append(picture(art, 42));
  const titles = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 1 });
  titles.append(label(group.label, "wb-ins-title"));
  const chipRow = new Gtk.Box({ spacing: 4 });
  for (const surface of group.serves) chipRow.append(chip(surface, `wb-chip-${surface}`));
  titles.append(chipRow);
  titles.append(
    textMeta(
      `${group.states.length} states - ${group.styles.length} style${group.styles.length === 1 ? "" : "s"} - ${group.variantCount} drawings - surface ${props.surface}`,
    ),
  );
  titles.append(textMeta(`used by ${group.usedBy.length} slot${group.usedBy.length === 1 ? "" : "s"}`));
  head.append(titles);
  body.append(head);

  body.append(section("Style - how this icon is drawn"));
  const tabs = new Gtk.Box({ spacing: 5, css_classes: ["wb-axis"] });
  for (const style of group.styles) {
    const staged = props.engine.surfaceStyleAction(group.id, style, props.surface)?.staged === true;
    const tab = button(style + (staged ? " *" : ""), ["wb-axisbtn"], () => props.onStyle(style));
    if (style === props.style) tab.add_css_class("wb-sel");
    if (staged) tab.add_css_class("wb-staged-new");
    tabs.append(tab);
  }
  body.append(tabs);
  body.append(
    label(
      "Bare and badge are two ways to draw the same icon.",
      "wb-note",
      true,
    ),
  );
  body.append(section("Where it draws"));
  for (const category of ["bar", "panel"] as const) {
    const current = props.engine.categoryStyleOf(group.id, category);
    const row = new Gtk.Box({ spacing: 5, css_classes: ["wb-axis"] });
    row.append(label(category === "bar" ? "In the bar" : "In panels", "wb-note", false));
    for (const style of group.styles) {
      const pick = button(style, ["wb-axisbtn"], () => {
        if (!props.engine.setCategoryStyle(group.id, category, style)) {
          props.onToast(`${style} is not a drawing of ${group.id}`);
          return;
        }
        props.onChanged();
        props.onToast(`${group.id}: ${category === "bar" ? "the bar" : "panels"} now draw ${style}`);
      });
      if (style === current) pick.add_css_class("wb-sel");
      row.append(pick);
    }
    if (props.engine.categoryOverridden(group.id, category)) {
      const reset = button("use default", ["wb-fbtn"], () => {
        props.engine.unsetCategoryStyle(group.id, category);
        props.onChanged();
        props.onToast(`${group.id}: ${category === "bar" ? "the bar" : "panels"} back to the default drawing`);
      });
      row.append(reset);
    }
    body.append(row);
  }
  body.append(
    label(
      "A place follows where it lives; the place itself never picks a drawing.",
      "wb-note",
      true,
    ),
  );

  body.append(section(`States - ${props.style}`));
  const grid = new Gtk.Grid({ column_spacing: 8, row_spacing: 8, column_homogeneous: true });
  grid.add_css_class("wb-vgrid");
  const tiles = corpus ? props.engine.tilesForStyle(group.id, props.style) : [];
  let column = 0;
  let row = 0;
  for (const tile of tiles) {
    const frame = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-tile"] });
    const artBox = new Gtk.Box({ css_classes: ["wb-tile-art", `wb-band-${props.surface}`], halign: Gtk.Align.FILL });
    artBox.append(picture(props.engine.renderState(group.id, tile.state, tile.variant, props.surface, props.style), 30));
    artBox.set_size_request(-1, 38);
    frame.append(artBox);
    frame.append(label(tile.state, "wb-tile-cap"));
    frame.set_tooltip_text(`${group.id}/${tile.state}/${props.style}`);
    const click = new Gtk.GestureClick();
    click.set_button(1);
    frame.add_controller(click);
    click.connect("pressed", () => props.onDrawing(tile.state, props.style));
    grid.attach(frame, column, row, 1, 1);
    column += 1;
    if (column === 4) {
      column = 0;
      row += 1;
    }
  }
  if (tiles.length === 0) {
    body.append(label("This style has no art yet. Import art to fill it.", "wb-note", true));
  } else {
    body.append(grid);
    const missing: Array<{ state: string }> = [];
    if (corpus) {
      for (const state of props.engine.stateKeys(group.id)) {
        if (!props.engine.tilesForStyle(group.id, props.style).some((tile) => tile.state === state && tile.hasRow)) {
          missing.push({ state });
        }
      }
    }
    if (missing.length > 0) {
      body.append(section("Missing drawings - what a hole shows"));
      for (const entry of missing) {
        const rowBox = new Gtk.Box({ spacing: 6, css_classes: ["wb-axis"] });
        rowBox.append(label(entry.state, "wb-note", false));
        const current = props.engine.substitutionOf(group.id, entry.state, props.style);
        const defaultStyle = props.engine.defaultStyleOf(group.id);
        const styles = props.engine.stylesOf(group.id);
        const drawn = (style: string): boolean =>
          props.engine
            .tilesForStyle(group.id, style)
            .some((tile) => tile.state === entry.state && tile.hasRow);
        const options = [
          "default",
          ...styles.filter(
            (style) => style !== props.style && style !== defaultStyle && drawn(style),
          ),
        ];
        const at = options.indexOf(current);
        const next = options[(at + 1) % options.length];
        const currentLabel =
          current === "default"
            ? "shows the default drawing"
            : styles.includes(current)
              ? `shows the ${current} drawing`
              : "not drawn yet";
        const shows = button(currentLabel, ["wb-axisbtn"], () => {
          if (next === "default") {
            props.engine.unsetSubstitution(group.id, `${entry.state}/${props.style}`);
          } else if (!props.engine.setSubstitution(group.id, `${entry.state}/${props.style}`, next)) {
            props.onToast(`${next} cannot fill ${entry.state}/${props.style}`);
            return;
          }
          props.onChanged();
          props.onToast(
            `${group.id}: ${entry.state} x ${props.style} now ${
              next === "default" ? "uses the default drawing" : `uses the ${next} drawing`
            }`,
          );
        });
        rowBox.append(shows);
        body.append(rowBox);
      }
      body.append(label("Nothing is silent: a missing drawing follows the default or your explicit choice.", "wb-note", true));
    }
  }

  body.append(section("Used by"));
  if (group.usedBy.length === 0) {
    body.append(label("No spot uses this icon yet.", "wb-note", true));
  } else {
    for (const slot of group.usedBy) {
      const rowBox = new Gtk.Box({ spacing: 8, css_classes: ["wb-ins-row"] });
      rowBox.append(picture(engineSlotArt(props.engine, slot), 20));
      const text = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0, hexpand: true });
      text.append(label(`${slot.consumerLabel} - ${slot.panelLabel}`, "wb-ins-name"));
      text.append(textMeta(`${slot.id} - ${slot.state !== undefined ? `state ${slot.state}` : `variant ${slot.variant}`}`));
      rowBox.append(text);
      rowBox.append(chip(slot.surface, `wb-chip-${slot.surface}`));
      const open = button("open", ["wb-axisbtn", "wb-ghost"], () => props.onOpenSlot(slot));
      rowBox.append(open);
      body.append(rowBox);
    }
  }

  body.append(section("Assign this group"));
  body.append(
    label(
      "Assignment changes only which icon this spot uses.",
      "wb-note",
      true,
    ),
  );
  body.append(button("Assign to a spot...", ["wb-fbtn", "wb-ghost"], () => props.onAssign(group.id, props.surface)));
  body.append(label(STRUCTURE_BOUNDARY, "wb-hint", true));
  body.append(
    label(
      "The system palette is used; previews use this spot's surface.",
      "wb-hint",
      true,
    ),
  );
  return scrollable(body);
}

function engineSlotArt(engine: Workbench, slot: UsageSlot): string {
  const group = engine.groups[slot.group];
  if (group === undefined) return "";
  const style = slot.style ?? engine.styleOf(slot.group, slot.surface);
  const variant =
    slot.variant ??
    engine.variantFor(slot.group, slot.state ?? "", slot.surface) ??
    Object.keys(group.variants)[0];
  if (variant === undefined) return "";
  return engine.renderState(slot.group, slot.state ?? group.variants[variant]?.state ?? variant, variant, slot.surface, style);
}

export interface AssignResult {
  ok: boolean;
  yaml?: string;
  /** The regenerated `icon-consumer.json`, when the app ships one. */
  json?: string;
  /** The merged `consumer-registry.json`, when a new host open flag is added. */
  registryJson?: string;
  /**
   * The prepared edit, kept so Apply writes exactly what Prepare previewed
   * (never a re-read of a form the user may have changed since).
   */
  prepared?: PreparedManifest;
  path?: string;
  message?: string;
}

/**
 * Apply and Prepare sit side by side. Apply stays insensitive until a prepare
 * succeeds, so it can only ever write a validated authored edit.
 */
function applyAction(onApply: (prepared: PreparedManifest) => ApplyResult): {
  button: Gtk.Button;
  host: Gtk.Box;
  set(prepared: PreparedManifest | undefined): void;
} {
  let prepared: PreparedManifest | undefined;
  const host = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4 });
  const control = button(APPLY_LABEL, ["wb-fbtn", "wb-ghost"], () => {
    if (prepared === undefined) return;
    clearBox(host);
    host.append(applyResultPanel(onApply(prepared)));
  });
  control.set_sensitive(false);
  return {
    button: control,
    host,
    set(next) {
      prepared = next;
      control.set_sensitive(next !== undefined);
    },
  };
}

function applyResultPanel(result: ApplyResult): Gtk.Widget {
  const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4 });
  if (!result.ok) {
    box.append(label("This edit was not applied:", "wb-note", true));
    for (const issue of result.issues) box.append(label(issue, "wb-note", true));
    return box;
  }
  if (result.warning !== undefined) box.append(label(result.warning, "wb-note", true));
  box.append(label(result.note, "wb-note", true));
  box.append(textMeta(result.path));
  return box;
}

export interface SlotInspectorProps {
  engine: Workbench;
  corpus: Corpus;
  lookup: SlotLookup;
  /** The style selected on the spot's style axis (REQ-024). */
  style: string;
  onStyle(style: string): void;
  onUseStyle(style: string): void;
  onAddStyle(): void;
  onLoadArt(style: string): void;
  onEditDrawing(state: string, style: string): void;
  onOpenLibrary(group: string, surface: Surface): void;
  onPrepare(group: string): AssignResult;
  onApply(prepared: PreparedManifest): ApplyResult;
  onAddSpot(panelId: string): void;
}

export function slotInspector(props: SlotInspectorProps): Gtk.Widget {
  const { consumer, panel, slot } = props.lookup;
  const body = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0, css_classes: ["wb-inspector"] });
  body.append(label(slot.id, "wb-ins-title"));
  body.append(
    textMeta(
      `${consumer.label} - ${panel.label} - ${slot.surface} - ${slot.state !== undefined ? `state ${slot.state}` : `variant ${slot.variant}`}`,
    ),
  );
  if (slot.text !== undefined) body.append(textMeta(slot.text));
  if (panel.trigger !== undefined) {
    body.append(textMeta(`opens from ${panel.trigger.slot} (${panel.trigger.open})`));
  }
  body.append(
    label(
      "The spot and its state belong to the app; you choose which icon it uses.",
      "wb-note",
      true,
    ),
  );

  const liveStateKey = props.engine.slot(slot.id)?.stateKey;
  const spot = spotInspectorModel(props.engine, slot, props.style, liveStateKey);

  body.append(section("Current icon"));
  const current = new Gtk.Box({ spacing: 10, css_classes: ["wb-ins-row"] });
  current.append(picture(engineSlotArt(props.engine, slot), 40));
  const currentText = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 1 });
  const group = props.corpus[slot.group];
  currentText.append(label(labelForId(slot.group), "wb-ins-name"));
  currentText.append(
    textMeta(
      group === undefined
        ? "This icon is missing from the library."
        : `${group.styles.length || 1} style${group.styles.length === 1 ? "" : "s"} - ${Object.keys(group.variants).length} drawings`,
    ),
  );
  current.append(currentText);
  body.append(current);
  body.append(
    textMeta(
      spot.state.key === null
        ? "The app sets this spot's state key."
        : `state ${spot.state.key} - ${spot.state.source === "live" ? "from the running bar" : "from the app's icon file"}`,
    ),
  );

  body.append(section("Assign a different group"));
  const names = spot.candidates.map((candidate) => `${candidate.label} (${candidate.group})`);
  const dropdown = Gtk.DropDown.new_from_strings(names.length > 0 ? names : ["No icon serves this surface"]);
  const currentIndex = spot.candidates.findIndex((candidate) => candidate.group === slot.group);
  dropdown.set_selected(currentIndex >= 0 ? currentIndex : 0);
  body.append(dropdown);
  body.append(
    label(
      spot.candidates.length === 0
        ? "No icon in the library can be used on this surface."
        : `Only icons that can be used on ${slot.surface} are offered.`,
      "wb-hint",
      true,
    ),
  );
  const guardLabel = label("", "wb-note", true);
  const showGuard = (): void => {
    const chosen = spot.candidates[dropdown.get_selected()];
    const message = chosen?.guard.message;
    guardLabel.set_label(message ?? "");
    guardLabel.set_visible(message !== undefined);
  };
  dropdown.connect("notify::selected", showGuard);
  showGuard();
  body.append(guardLabel);
  const resultHost = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 5 });
  const apply = applyAction(props.onApply);
  const prepare = button("Prepare manifest edit", ["wb-fbtn"], () => {
    const chosen = spot.candidates[dropdown.get_selected()];
    if (chosen === undefined) return;
    if (!chosen.guard.ok) {
      clearBox(resultHost);
      apply.set(undefined);
      resultHost.append(label(chosen.guard.message ?? "assignment refused", "wb-note", true));
      return;
    }
    const result = props.onPrepare(chosen.group);
    clearBox(resultHost);
    apply.set(result.ok ? result.prepared : undefined);
    if (!result.ok) {
      resultHost.append(label(result.message ?? "assignment refused", "wb-note", true));
      return;
    }
    resultHost.append(
      label(
        result.path !== undefined
          ? `Prepared (uncommitted) at ${result.path}. The app owns the final commit.`
          : "Prepared (not committed). No writable app folder was found; copy this into the app's icon file.",
        "wb-note",
        true,
      ),
    );
    if (result.yaml !== undefined) {
      const pre = new Gtk.Label({
        label: result.yaml,
        selectable: true,
        xalign: 0,
        wrap: true,
        css_classes: ["wb-code"],
      });
      resultHost.append(pre);
      resultHost.append(
        button("Copy spot edit", ["wb-fbtn", "wb-ghost"], () => copyText(result.yaml ?? "")),
      );
    }
  });
  const actions = new Gtk.Box({ spacing: 6 });
  actions.append(prepare);
  actions.append(apply.button);
  body.append(actions);
  body.append(resultHost);
  body.append(apply.host);

  if (group !== undefined) {
    body.append(section("Style - how this icon is drawn"));
    const axis = new Gtk.Box({ spacing: 5, css_classes: ["wb-axis"] });
    for (const style of spot.style.styles) {
      const staged = props.engine.surfaceStyleAction(spot.group, style, spot.surface)?.staged === true;
      const tab = button(style + (staged ? " *" : ""), ["wb-axisbtn"], () => props.onStyle(style));
      if (style === spot.style.selected) tab.add_css_class("wb-sel");
      if (staged) tab.add_css_class("wb-staged-new");
      axis.append(tab);
    }
    axis.append(button(spot.addStyleLabel, ["wb-axisbtn", "wb-dashed"], () => props.onAddStyle()));
    body.append(axis);
    body.append(label("Bare and badge are two ways to draw the same icon.", "wb-note", true));
    if (spot.style.action !== undefined) {
      body.append(
        label(surfaceStyleSummary(spot.style.action.current, spot.style.action.defaultStyle), "wb-note", true),
      );
      if (spot.style.action.available) {
        const useStyle = button(spot.style.action.label, ["wb-fbtn"], () => props.onUseStyle(spot.style.selected));
        if (spot.style.action.staged) useStyle.add_css_class("wb-staged-new");
        body.append(useStyle);
      }
    }

    body.append(section("This spot's icon"));
    const iconActions = new Gtk.Box({ spacing: 6 });
    iconActions.append(
      button(spot.loadArtLabel, ["wb-fbtn", "wb-ghost"], () => props.onLoadArt(spot.style.selected)),
    );
    iconActions.append(
      button(spot.editLabel, ["wb-fbtn"], () => props.onEditDrawing(spot.editState, spot.style.selected)),
    );
    body.append(iconActions);
    body.append(
      label(
        "Add a drawing or drop an SVG for this spot here; the Library tab is not needed.",
        "wb-note",
        true,
      ),
    );
  }

  body.append(button("Open in library", ["wb-fbtn", "wb-ghost"], () => props.onOpenLibrary(slot.group, slot.surface)));

  const manifestPanel = consumer.manifest.panels.find((entry) => entry.id === panel.id);
  if (manifestPanel !== undefined) {
    body.append(section("Add a spot"));
    const eligibility = addSpotEligibility(manifestPanel);
    if (eligibility.ok) {
      body.append(
        label("This panel is drawn from the app's icon file, so a new spot can be added here.", "wb-note", true),
      );
      body.append(button(ADD_SPOT_LABEL, ["wb-fbtn", "wb-ghost"], () => props.onAddSpot(panel.id)));
    } else {
      body.append(label(eligibility.reason, "wb-hint", true));
    }
  }
  body.append(label(STRUCTURE_BOUNDARY, "wb-hint", true));
  return scrollable(body);
}

// ---------------------------------------------------------------------------
// Add a spot / add a panel (the manifest-only, static slice)
// ---------------------------------------------------------------------------

const FORM_SURFACES: readonly Surface[] = ["wallpaper", "dark-glass", "solid"];

function clearBox(host: Gtk.Box): void {
  for (let child = host.get_first_child(); child; ) {
    const next = child.get_next_sibling();
    host.remove(child);
    child = next;
  }
}

function replaceDrop(host: Gtk.Box, names: readonly string[]): Gtk.DropDown {
  clearBox(host);
  const drop = Gtk.DropDown.new_from_strings(names.length > 0 ? [...names] : ["-"]);
  host.append(drop);
  return drop;
}

function formText(placeholder: string, value = ""): Gtk.Entry {
  return new Gtk.Entry({ placeholder_text: placeholder, text: value, css_classes: ["wb-input"] });
}

interface StaticSpotFields {
  widget: Gtk.Widget;
  read(): {
    surface: Surface;
    group: string;
    variant: string;
    style?: string;
    size?: number;
    text?: string;
    value?: string;
  };
}

/**
 * The shared static-slot form: surface -> compatible groups -> variants, plus
 * optional style/size/text and a registered value for switch/slider rows.
 */
function staticSpotFields(
  corpus: Corpus,
  values: readonly string[],
  textPlaceholder: string,
): StaticSpotFields {
  const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4 });
  let groups: string[] = [];
  let variants: string[] = [];
  let styles: string[] = [];
  let currentGroup = "";
  let groupDrop: Gtk.DropDown | null = null;
  let variantDrop: Gtk.DropDown | null = null;
  let styleDrop: Gtk.DropDown | null = null;
  const groupHost = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
  const variantHost = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
  const styleHost = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
  const spawnLabel = label("Group", "wb-hint");

  const rebuildVariants = (): void => {
    currentGroup = groups[groupDrop?.get_selected() ?? 0] ?? "";
    const group = corpus[currentGroup];
    variants = group === undefined ? [] : Object.keys(group.variants);
    styles = group === undefined ? [] : [...group.styles];
    variantDrop = replaceDrop(variantHost, variants.length > 0 ? variants : ["No drawing"]);
    styleDrop = replaceDrop(styleHost, ["(default style)", ...styles]);
    styleDrop.set_sensitive(styles.length > 0);
  };

  const rebuildGroups = (): void => {
    groups = groupsServing(corpus, surfaceDrop.get_selected() >= 0 ? FORM_SURFACES[surfaceDrop.get_selected()] : "wallpaper");
    groupDrop = replaceDrop(groupHost, groups.length > 0 ? groups : ["No icon serves this surface"]);
    groupDrop.connect("notify::selected", rebuildVariants);
    rebuildVariants();
  };

  box.append(spawnLabel);
  const surfaceDrop = Gtk.DropDown.new_from_strings([...FORM_SURFACES]);
  surfaceDrop.set_selected(0);
  box.append(surfaceDrop);
  box.append(groupHost);
  box.append(variantHost);
  box.append(styleHost);
  box.append(label("Size (empty = the panel's default)", "wb-hint"));
  const sizeEntry = formText("20");
  box.append(sizeEntry);
  box.append(label("Label or text", "wb-hint"));
  const textEntry = formText(textPlaceholder);
  box.append(textEntry);
  box.append(label("Live value (slider/switch only)", "wb-hint"));
  const valueDrop = Gtk.DropDown.new_from_strings(["(no live value)", ...values]);
  valueDrop.set_selected(0);
  box.append(valueDrop);
  surfaceDrop.connect("notify::selected", rebuildGroups);
  rebuildGroups();

  return {
    widget: box,
    read() {
      const styleIndex = styleDrop?.get_selected() ?? 0;
      const valueIndex = valueDrop.get_selected();
      const sizeText = sizeEntry.get_text().trim();
      const style = styleIndex > 0 ? styles[styleIndex - 1] : undefined;
      const text = textEntry.get_text().trim();
      const value = valueIndex > 0 ? values[valueIndex - 1] : undefined;
      return {
        surface: FORM_SURFACES[surfaceDrop.get_selected()] ?? "wallpaper",
        group: groups[groupDrop?.get_selected() ?? 0] ?? "",
        variant: variants[variantDrop?.get_selected() ?? 0] ?? "",
        ...(style === undefined ? {} : { style }),
        ...(sizeText === "" || !Number.isInteger(Number(sizeText)) ? {} : { size: Number(sizeText) }),
        ...(text === "" ? {} : { text }),
        ...(value === undefined ? {} : { value }),
      };
    },
  };
}

interface ButtonActionFields {
  widget: Gtk.Widget;
  setVisible(visible: boolean): void;
  read(): string | undefined;
}

/**
 * The button-only part of a spot: the action dropdown, sourced from the
 * selected app's `consumer-registry.json` `actions`. A button with no action
 * cannot be prepared; an app with no actions says so instead of offering a
 * dead control.
 */
function buttonActionFields(actions: readonly string[]): ButtonActionFields {
  const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4 });
  box.append(label("Action", "wb-hint"));
  box.append(label(BUTTON_ACTION_HELP, "wb-note", true));
  if (actions.length === 0) box.append(label(NO_REGISTERED_ACTIONS, "wb-note", true));
  const choices = actions.length === 0 ? [NO_REGISTERED_ACTIONS] : ["(choose an action)", ...actions];
  const drop = Gtk.DropDown.new_from_strings(choices);
  drop.set_selected(0);
  drop.set_sensitive(actions.length > 0);
  box.append(drop);
  return {
    widget: box,
    setVisible(visible: boolean) {
      box.set_visible(visible);
    },
    read() {
      const selected = drop.get_selected();
      return actions.length === 0 || selected <= 0 ? undefined : actions[selected - 1];
    },
  };
}

function resultPanel(result: AssignResult): Gtk.Widget {
  const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4 });
  if (!result.ok) {
    box.append(label(result.message ?? "That edit was refused.", "wb-note", true));
    return box;
  }
  box.append(
    label(
      result.path !== undefined
        ? `Prepared (uncommitted) at ${result.path}. The app owns the final commit and build.`
        : "Prepared (not committed). No writable app folder was found; copy this into the app's icon file.",
      "wb-note",
      true,
    ),
  );
  for (const [title, text] of [
    ["YAML", result.yaml],
    ["JSON", result.json],
    ["Registry", result.registryJson],
  ] as const) {
    if (text === undefined) continue;
    box.append(section(title));
    box.append(
      new Gtk.Label({
        label: text,
        selectable: true,
        xalign: 0,
        wrap: true,
        css_classes: ["wb-code"],
      }),
    );
    box.append(button(`Copy ${title.toLowerCase()}`, ["wb-fbtn", "wb-ghost"], () => copyText(text)));
  }
  return box;
}

export interface AddSpotFormProps {
  consumer: UsageConsumer;
  panel: UsagePanel;
  corpus: Corpus;
  values: readonly string[];
  /** The app's registered actions, for a button element. */
  actions: readonly string[];
  onPrepare(spec: AddSpotSpec): AssignResult;
  onApply(prepared: PreparedManifest): ApplyResult;
  onCancel(): void;
}

/** Add a static spot to a manifest-only standard panel. */
export function addSpotForm(props: AddSpotFormProps): Gtk.Widget {
  const body = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0, css_classes: ["wb-inspector"] });
  body.append(label(`${props.panel.label} - Add a spot`, "wb-ins-title"));
  body.append(textMeta(`${props.consumer.label} - ${props.panel.id}`));
  const manifestPanel = props.consumer.manifest.panels.find((panel) => panel.id === props.panel.id);
  if (manifestPanel === undefined) {
    body.append(label(APP_DRAWN_PANEL, "wb-note", true));
    return scrollable(body);
  }
  const eligibility = addSpotEligibility(manifestPanel);
  if (!eligibility.ok) {
    body.append(label(eligibility.reason, "wb-note", true));
    return scrollable(body);
  }

  const kindDrop = Gtk.DropDown.new_from_strings([...SPOT_ELEMENT_KINDS]);
  kindDrop.set_selected(0);
  body.append(section("What to add"));
  body.append(kindDrop);
  body.append(label("The spot's icon and where it sits", "wb-hint"));
  const spot = staticSpotFields(props.corpus, props.values, "Label (optional)");
  body.append(spot.widget);
  const buttonAction = buttonActionFields(props.actions);
  buttonAction.setVisible(SPOT_ELEMENT_KINDS[kindDrop.get_selected()] === "button");
  kindDrop.connect("notify::selected", () => {
    buttonAction.setVisible(SPOT_ELEMENT_KINDS[kindDrop.get_selected()] === "button");
  });
  body.append(buttonAction.widget);

  body.append(section("Where in the panel"));
  const positions = ["at the end", ...manifestPanel.elements.map((element) => `before ${element.id}`)];
  const positionDrop = Gtk.DropDown.new_from_strings(positions);
  positionDrop.set_selected(0);
  body.append(positionDrop);

  const resultHost = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4 });
  const apply = applyAction(props.onApply);
  const prepare = button("Prepare manifest edit", ["wb-fbtn"], () => {
    clearBox(resultHost);
    const kind = SPOT_ELEMENT_KINDS[kindDrop.get_selected()] as SpotElementKind;
    const fields = spot.read();
    const action = buttonAction.read();
    const selected = positionDrop.get_selected();
    const spec: AddSpotSpec = {
      kind,
      group: fields.group,
      surface: fields.surface,
      variant: fields.variant,
      ...(fields.style === undefined ? {} : { style: fields.style }),
      ...(fields.size === undefined ? {} : { size: fields.size }),
      ...(fields.text === undefined ? {} : { text: fields.text }),
      ...(fields.value === undefined ? {} : { value: fields.value }),
      ...(action === undefined ? {} : { action }),
      ...(selected <= 0 ? {} : { position: selected - 1 }),
    };
    const result = props.onPrepare(spec);
    apply.set(result.ok ? result.prepared : undefined);
    resultHost.append(resultPanel(result));
  });
  const actions = new Gtk.Box({ spacing: 6 });
  actions.append(prepare);
  actions.append(apply.button);
  body.append(actions);
  body.append(resultHost);
  body.append(apply.host);
  body.append(button("Cancel", ["wb-fbtn", "wb-ghost"], () => props.onCancel()));
  body.append(label(STRUCTURE_BOUNDARY, "wb-hint", true));
  return scrollable(body);
}

export interface AddPanelFormProps {
  consumer: UsageConsumer;
  corpus: Corpus;
  values: readonly string[];
  /** The app's registered actions, for a button element. */
  actions: readonly string[];
  onPrepare(spec: AddPanelSpec): AssignResult;
  onApply(prepared: PreparedManifest): ApplyResult;
  onCancel(): void;
}

/** Create a manifest-only standard panel (a new panel needs no app code). */
export function addPanelForm(props: AddPanelFormProps): Gtk.Widget {
  const body = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0, css_classes: ["wb-inspector"] });
  body.append(label(`${props.consumer.label} - New panel`, "wb-ins-title"));
  if (!consumerSupportsManifestPanels(props.consumer)) {
    body.append(label(APP_DRAWN_CONSUMER, "wb-note", true));
    return scrollable(body);
  }
  body.append(label("A panel opens from one spot on the bar. Pick an existing bar spot or make a new one.", "wb-note", true));
  body.append(section("Panel"));
  body.append(label("Panel id", "wb-hint"));
  const idEntry = formText("panel-quick");
  body.append(idEntry);
  body.append(label("Label", "wb-hint"));
  const labelEntry = formText("Quick controls");
  body.append(labelEntry);

  body.append(section("What opens it"));
  const freeSlots = props.consumer.manifest.slots
    .filter((slot) => !props.consumer.manifest.panels.some((panel) => panel.trigger.slot === slot.id))
    .map((slot) => slot.id);
  const triggerOptions = ["a new bar spot", ...freeSlots.map((slot) => `existing ${slot}`)];
  const triggerDrop = Gtk.DropDown.new_from_strings(triggerOptions);
  triggerDrop.set_selected(0);
  body.append(triggerDrop);
  const newBox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
  newBox.append(label("New bar spot id", "wb-hint"));
  const slotIdEntry = formText("bar-quick");
  newBox.append(slotIdEntry);
  const triggerSpot = staticSpotFields(props.corpus, props.values, "Label (unused here)");
  newBox.append(triggerSpot.widget);
  body.append(newBox);
  triggerDrop.connect("notify::selected", () => {
    newBox.set_visible(triggerDrop.get_selected() === 0);
  });

  body.append(section("What the panel shows"));
  body.append(label("The panel starts with a heading from its label, then one spot.", "wb-hint"));
  const kindDrop = Gtk.DropDown.new_from_strings([...SPOT_ELEMENT_KINDS]);
  kindDrop.set_selected(0);
  body.append(kindDrop);
  const bodySpot = staticSpotFields(props.corpus, props.values, "Label (optional)");
  body.append(bodySpot.widget);
  const buttonAction = buttonActionFields(props.actions);
  buttonAction.setVisible(SPOT_ELEMENT_KINDS[kindDrop.get_selected()] === "button");
  kindDrop.connect("notify::selected", () => {
    buttonAction.setVisible(SPOT_ELEMENT_KINDS[kindDrop.get_selected()] === "button");
  });
  body.append(buttonAction.widget);

  const resultHost = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4 });
  const apply = applyAction(props.onApply);
  const prepare = button("Prepare manifest edit", ["wb-fbtn"], () => {
    clearBox(resultHost);
    const id = idEntry.get_text().trim();
    const panelLabel = labelEntry.get_text().trim();
    const fields = bodySpot.read();
    const triggerFields = triggerSpot.read();
    const action = buttonAction.read();
    const kind = SPOT_ELEMENT_KINDS[kindDrop.get_selected()] as SpotElementKind;
    const useExisting = triggerDrop.get_selected() > 0;
    const trigger: AddPanelSpec["trigger"] = useExisting
      ? { kind: "existing", slot: freeSlots[triggerDrop.get_selected() - 1] ?? "" }
      : {
          kind: "new",
          slot: slotIdEntry.get_text().trim(),
          group: triggerFields.group,
          surface: triggerFields.surface,
          variant: triggerFields.variant,
          ...(triggerFields.style === undefined ? {} : { style: triggerFields.style }),
          ...(triggerFields.size === undefined ? {} : { size: triggerFields.size }),
        };
    const spec: AddPanelSpec = {
      id,
      label: panelLabel,
      trigger,
      elements: [
        { kind: "section-header", text: panelLabel },
        {
          kind,
          group: fields.group,
          surface: fields.surface,
          variant: fields.variant,
          ...(fields.style === undefined ? {} : { style: fields.style }),
          ...(fields.size === undefined ? {} : { size: fields.size }),
          ...(fields.text === undefined ? {} : { text: fields.text }),
          ...(fields.value === undefined ? {} : { value: fields.value }),
          ...(action === undefined ? {} : { action }),
        },
      ],
    };
    const result = props.onPrepare(spec);
    apply.set(result.ok ? result.prepared : undefined);
    resultHost.append(resultPanel(result));
  });
  const actions = new Gtk.Box({ spacing: 6 });
  actions.append(prepare);
  actions.append(apply.button);
  body.append(actions);
  body.append(resultHost);
  body.append(apply.host);
  body.append(button("Cancel", ["wb-fbtn", "wb-ghost"], () => props.onCancel()));
  body.append(label(STRUCTURE_BOUNDARY, "wb-hint", true));
  return scrollable(body);
}

function copyText(text: string): void {
  try {
    const display = Gdk.Display.get_default();
    const clipboard = display?.get_clipboard() as unknown as { set_text?: (value: string) => void };
    clipboard.set_text?.(text);
  } catch {
    // Clipboard access is best effort; the label stays selectable.
  }
}

export function emptyInspector(): Gtk.Widget {
  return new Gtk.Label({
    label: "Select an icon in the library, or a spot in Consumers.",
    css_classes: ["wb-manager-empty"],
    wrap: true,
    xalign: 0.5,
    halign: Gtk.Align.CENTER,
    valign: Gtk.Align.CENTER,
    vexpand: true,
  });
}

export function iconForUnused(): Gtk.Widget {
  return glyphPicture(GLYPHS.sliders(), 14, 14);
}
