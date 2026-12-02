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
  groupsServing,
  labelForId,
  type LibraryGroup,
  type SlotLookup,
  type UsageSlot,
} from "../../lib/workbench/manifests.ts";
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

  body.append(section("Style - the drawing chosen by the surface"));
  const tabs = new Gtk.Box({ spacing: 5, css_classes: ["wb-axis"] });
  for (const style of group.styles) {
    const tab = button(style, ["wb-axisbtn"], () => props.onStyle(style));
    if (style === props.style) tab.add_css_class("wb-sel");
    tabs.append(tab);
  }
  body.append(tabs);
  body.append(
    label(
      "Bare vs badge is a style axis: one group, many drawings, no duplicate group.",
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
    body.append(label("this style has no drawing rows yet - import art to fill them", "wb-note", true));
  } else {
    body.append(grid);
  }

  body.append(section("Used by - references, not copies"));
  if (group.usedBy.length === 0) {
    body.append(label("no consumer manifest references this group yet", "wb-note", true));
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
      "Assignment changes only an existing slot's group. Slots and panels are authored in the app; this bench cannot create them.",
      "wb-note",
      true,
    ),
  );
  body.append(button("Assign to a consumer slot...", ["wb-fbtn", "wb-ghost"], () => props.onAssign(group.id, props.surface)));
  body.append(
    label(
      "No skin or surface picker: the palette/skin is the system's, the preview surface is the group's.",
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
  path?: string;
  message?: string;
}

export interface SlotInspectorProps {
  engine: Workbench;
  corpus: Corpus;
  lookup: SlotLookup;
  onOpenLibrary(group: string, surface: Surface): void;
  onPrepare(group: string): AssignResult;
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
      "The slot id and the state/variant are the app's; assignment changes only which group the slot draws.",
      "wb-note",
      true,
    ),
  );

  body.append(section("Current icon"));
  const current = new Gtk.Box({ spacing: 10, css_classes: ["wb-ins-row"] });
  current.append(picture(engineSlotArt(props.engine, slot), 40));
  const currentText = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 1 });
  const group = props.corpus[slot.group];
  currentText.append(label(labelForId(slot.group), "wb-ins-name"));
  currentText.append(
    textMeta(
      group === undefined
        ? "group missing from the corpus"
        : `${group.styles.length || 1} style${group.styles.length === 1 ? "" : "s"} - ${Object.keys(group.variants).length} drawings`,
    ),
  );
  current.append(currentText);
  body.append(current);

  body.append(section("Assign a different group"));
  const choices = groupsServing(props.corpus, slot.surface);
  const names = choices.map((id) => `${labelForId(id)} (${id})`);
  const dropdown = Gtk.DropDown.new_from_strings(names.length > 0 ? names : ["no group serves this surface"]);
  const currentIndex = choices.indexOf(slot.group);
  dropdown.set_selected(currentIndex >= 0 ? currentIndex : 0);
  body.append(dropdown);
  body.append(
    label(
      groupsServing(props.corpus, slot.surface).length === 0
        ? "no corpus group serves this surface"
        : `only groups that serve ${slot.surface} are offered (the engine rejects the rest)`,
      "wb-hint",
      true,
    ),
  );
  const resultHost = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 5 });
  const prepare = button("Prepare manifest edit", ["wb-fbtn"], () => {
    const chosen = choices[dropdown.get_selected()];
    if (chosen === undefined) return;
    const result = props.onPrepare(chosen);
    for (let child = resultHost.get_first_child(); child; ) {
      const next = child.get_next_sibling();
      resultHost.remove(child);
      child = next;
    }
    if (!result.ok) {
      resultHost.append(label(result.message ?? "assignment refused", "wb-note", true));
      return;
    }
    resultHost.append(
      label(
        result.path !== undefined
          ? `Prepared (uncommitted) at ${result.path}. The app owns the final commit.`
          : "Prepared (not committed). No writable app checkout was found - copy the snippet into the app's icon-consumer.yaml.",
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
        button("Copy slot manifest", ["wb-fbtn", "wb-ghost"], () => copyText(result.yaml ?? "")),
      );
    }
  });
  body.append(prepare);
  body.append(resultHost);

  body.append(button("Open in library", ["wb-fbtn", "wb-ghost"], () => props.onOpenLibrary(slot.group, slot.surface)));
  body.append(
    label(
      "No new slot or panel can be created here: apps are descriptive-only for structure (bar panel phase 2 is deferred).",
      "wb-hint",
      true,
    ),
  );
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
    label: "Select a group in the library, or a slot in Consumers.",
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
