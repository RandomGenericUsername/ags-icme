// The selected icon's manager (the right inventory pane, REQ-016).
//
// The content is the existing manager unchanged: title, ink line, style axis,
// group-scoped inspection tiles, the fixed read-only state map, the import
// flows and the per-variant placeholder editor. It is a PANE now, not a
// pane, so a tree click re-renders it in place. A state tile opens that
// state's drawing (navigation only): it never re-points the fixed map.

import { Gtk } from "ags/gtk4";
import type { ManagerModel, PinScope, TokenField, VariantTile, Workbench } from "../../lib/workbench/engine.ts";
import type { TokenRoleOption } from "../../lib/workbench/art.ts";
import type { Surface } from "../../lib/workbench/layout.ts";
import { SPOT_BACK_LABEL, STAGED_TOAST, stagedStyleToast } from "../../lib/workbench/copy.ts";
import { glyphPicture, iconPicture, GLYPHS } from "./glyph.ts";

/** The three placeholder-pin scopes (REQ-026), in the order the editor shows. */
const PIN_SCOPES: ReadonlyArray<{ value: PinScope; label: string }> = [
  { value: "drawing", label: "This drawing" },
  { value: "style", label: "All states in this style" },
  { value: "group", label: "Whole group" },
];

export interface ManagerProps {
  engine: Workbench;
  onChanged(): void;
  onToast(message: string): void;
  pickSvgFiles(): Promise<string[]>;
  /** Clear the selection (the manager's close glyph). */
  onClear?(): void;
  /** Open the prepared-assignment panel for this group. */
  onAssign?(group: string, surface: Surface): void;
}

export interface ManagerView {
  widget: Gtk.Widget;
  /** Select a slot and render its group-scoped manager. */
  show(slotId: string): void;
  /** Open one library drawing (group/state/style/surface). */
  showDrawing(group: string, state: string, style: string, surface: Surface): void;
  /** Show a Back to spot control when opened from a spot (REQ-024). */
  setBack(action: (() => void) | null, label?: string): void;
  rerender(): void;
  /** Show the "pick an icon" notice. */
  clear(): void;
  selected(): string | null;
}

function label(text: string, css: string, wrap = false): Gtk.Label {
  return new Gtk.Label({ label: text, xalign: 0, css_classes: [css], wrap });
}

function section(text: string): Gtk.Label {
  return label(text.toUpperCase(), "wb-sec");
}

function note(text: string): Gtk.Label {
  return label(text, "wb-note", true);
}

/** A copyable monospace snippet in the read-only wiring panel. */
function code(text: string): Gtk.Label {
  return new Gtk.Label({
    label: text,
    xalign: 0,
    wrap: true,
    selectable: true,
    css_classes: ["wb-wire-code"],
  });
}

function flatButton(text: string, css: string[], onClick: () => void): Gtk.Button {
  const button = new Gtk.Button({ label: text, css_classes: css });
  button.connect("clicked", onClick);
  return button;
}

function glyphButton(svg: string, css: string[], tooltip: string, onClick: () => void): Gtk.Button {
  const button = new Gtk.Button({ css_classes: css });
  button.set_child(glyphPicture(svg, 11, 11));
  button.set_tooltip_text(tooltip);
  button.connect("clicked", onClick);
  return button;
}

function entry(placeholder: string, onChanged?: () => void): Gtk.Entry {
  const input = new Gtk.Entry({ placeholder_text: placeholder, css_classes: ["wb-input"] });
  if (onChanged) input.connect("changed", onChanged);
  return input;
}

function bandClass(surface: Surface): string {
  return surface === "wallpaper" ? "wb-band-wallpaper" : "wb-band-glass";
}

export function Manager(props: ManagerProps): ManagerView {
  const host = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL,
    css_classes: ["wb-manager"],
    hexpand: true,
    vexpand: true,
  });
  const scroll = new Gtk.ScrolledWindow({
    hscrollbar_policy: Gtk.PolicyType.NEVER,
    vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
    propagate_natural_width: false,
    propagate_natural_height: false,
    hexpand: true,
    vexpand: true,
  });
  host.append(scroll);
  let selectedSlot: string | null = null;
  let backAction: (() => void) | null = null;
  let backLabel = SPOT_BACK_LABEL;

  function setBack(action: (() => void) | null, label?: string): void {
    backAction = action;
    if (label !== undefined) backLabel = label;
  }

  function showEmpty(): void {
    scroll.set_child(
      new Gtk.Label({
        label: "select an icon in the inventory to manage its group",
        css_classes: ["wb-manager-empty"],
        wrap: true,
        xalign: 0.5,
        halign: Gtk.Align.CENTER,
        valign: Gtk.Align.CENTER,
        vexpand: true,
      }),
    );
  }

  function rerender(): void {
    if (selectedSlot === null) {
      showEmpty();
      return;
    }
    scroll.set_child(build(props.engine.manager()));
  }

  function show(slotId: string): void {
    if (props.engine.slot(slotId) === undefined) return;
    selectedSlot = slotId;
    props.engine.open(slotId);
    rerender();
  }

  function showDrawing(group: string, state: string, style: string, surface: Surface): void {
    const model = props.engine.openDrawing(group, state, style, surface);
    selectedSlot = model.slotId;
    rerender();
  }

  function clear(): void {
    selectedSlot = null;
    showEmpty();
  }

  function build(model: ManagerModel): Gtk.Widget {
    const root = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
    root.add_css_class("wb-manager-card");

    // ---- head
    const head = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-manager-head"] });
    if (backAction !== null) {
      const backRow = new Gtk.Box({ spacing: 6 });
      backRow.append(flatButton(backLabel, ["wb-fbtn", "wb-ghost"], () => backAction?.()));
      head.append(backRow);
    }
    const titleRow = new Gtk.Box({ spacing: 8 });
    const title = label(model.title, "wb-manager-title");
    title.set_hexpand(true);
    titleRow.append(title);
    titleRow.append(
      glyphButton(GLYPHS.close(), ["wb-iconbtn"], "Clear selection", () => {
        selectedSlot = null;
        if (props.onClear) props.onClear();
        else showEmpty();
      }),
    );
    head.append(titleRow);
    head.append(
      label(
        model.library !== undefined
          ? `editing state ${model.stateKey} - ${model.library.group}`
          : `the desktop says: ${model.stateKey}`,
        "wb-manager-live",
      ),
    );
    root.append(head);

    // ---- ink line (ink is a result; role name is secondary)
    const inkLine = new Gtk.Box({ spacing: 8, css_classes: ["wb-inkline"] });
    inkLine.append(glyphPicture(GLYPHS.swatch(model.ink.band, model.ink.ink), 18, 14));
    const sentence = label(model.ink.sentence, "wb-ink-sentence", true);
    sentence.set_hexpand(true);
    inkLine.append(sentence);
    inkLine.append(label(model.ink.role, "wb-ink-role"));
    root.append(inkLine);

    // ---- body
    const body = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0, css_classes: ["wb-manager-body"] });
    body.set_hexpand(true);
    root.append(body);

    const activeGroup = groupOf(model);
    if (model.surfaceNote) body.append(note(model.surfaceNote));
    if (model.styleAxis) {
      body.append(section("Style - how this surface is drawn"));
      const axis = new Gtk.Box({ spacing: 6, css_classes: ["wb-axis"] });
      for (const item of model.styleAxis.items) {
        const button = flatButton(item.style + (item.staged ? " *" : ""), ["wb-axisbtn"], () => {
          if (model.library !== undefined) {
            props.engine.openDrawing(model.library.group, model.library.state, item.style, model.library.surface);
            props.onChanged();
            rerender();
            return;
          }
          if (!props.engine.applyStyle(groupOf(model), item.style, model.surface)) {
            props.onToast(`${item.style} cannot render on ${model.surface}`);
            return;
          }
          props.onChanged();
          props.onToast(stagedStyleToast(model.surface, item.style));
          rerender();
        });
        if (item.selected) button.add_css_class("wb-sel");
        if (item.staged) button.add_css_class("wb-staged-new");
        axis.append(button);
      }
      if (model.styleAxis.canUseDefault) {
        const useDefault = flatButton("use default", ["wb-axisbtn", "wb-ghost"], () => {
          if (!props.engine.useDefaultStyle(groupOf(model), model.surface)) {
            props.onToast("this surface is already on the default style");
            return;
          }
          props.onChanged();
          props.onToast(STAGED_TOAST);
          rerender();
        });
        useDefault.set_tooltip_text(
          `remove surface_styles[${model.surface}] - falls back to ${model.styleAxis.defaultStyle}`,
        );
        axis.append(useDefault);
      }
      if (model.styleAxis.canAddStyle) {
        const add = flatButton("+ style", ["wb-axisbtn", "wb-dashed"], () => {
          props.engine.beginNewStyle();
          rerender();
        });
        axis.append(add);
      }
      body.append(axis);
      body.append(note(model.styleAxis.note));
    }

    if (model.mode === "tiles") renderTiles(body, model);
    else if (model.mode === "import0") renderImport0(body, model);
    else if (model.mode === "drop") renderDrop(body, model);
    else if (model.mode === "name") renderName(body, model);
    else if (model.mode === "newgroup") renderNewGroup(body, model);
    else if (model.mode === "newstyle") renderNewStyle(body);
    else if (model.mode === "tokens") renderTokens(body, model);

    return root;
  }

  function groupOf(model: ManagerModel): string {
    return model.library?.group ?? props.engine.slot(model.slotId)?.group ?? "";
  }

  // ---- tiles (inspection only) -------------------------------------------
  function renderTiles(body: Gtk.Box, model: ManagerModel): void {
    const style = model.styleAxis?.items.find((item) => item.selected)?.style ?? "default";
    body.append(section(`Variants - ${groupOf(model)} at style ${style}`));
    const grid = new Gtk.Grid({ column_spacing: 8, row_spacing: 8, column_homogeneous: true });
    grid.add_css_class("wb-vgrid");
    let column = 0;
    let row = 0;
    for (const tile of model.tiles ?? []) {
      grid.attach(tileWidget(tile, model), column, row, 1, 1);
      column += 1;
      if (column === 3) {
        column = 0;
        row += 1;
      }
    }
    const add = new Gtk.Button({ css_classes: ["wb-tile", "wb-add"] });
    const addBox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 5 });
    addBox.append(glyphPicture(GLYPHS.plus(), 22, 22));
    addBox.append(label("import SVG", "wb-tile-cap"));
    add.set_child(addBox);
    add.connect("clicked", () => {
      props.engine.beginImportSearch();
      rerender();
    });
    grid.attach(add, column, row, 1, 1);
    body.append(grid);

    body.append(section("State resolution - how the app resolves this group (fixed data)"));
    const map = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-map"] });
    for (const entryRow of model.stateMap ?? []) {
      const line = new Gtk.Box({ spacing: 8, css_classes: ["wb-maprow"] });
      line.append(label(entryRow.stateKey, "wb-map-key"));
      const value = label(entryRow.variant, "wb-map-value");
      value.set_hexpand(true);
      value.set_xalign(1);
      line.append(value);
      map.append(line);
    }
    body.append(map);
    body.append(note(model.note ?? ""));
  }

  function tileWidget(tile: VariantTile, model: ManagerModel): Gtk.Widget {
    const frame = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-tile"] });
    if (tile.ringed) frame.add_css_class("wb-sel");
    if (tile.staged) frame.add_css_class("wb-staged-new");
    const tools = new Gtk.Box({ spacing: 4, css_classes: ["wb-tile-tools"] });
    if (tile.hasRow) {
      tools.append(
        glyphButton(GLYPHS.sliders(), ["wb-iconbtn"], "placeholders", () => {
          props.engine.openTokens(tile.variant);
          rerender();
        }),
      );
      const spacer = new Gtk.Box({ hexpand: true });
      tools.append(spacer);
      tools.append(
        glyphButton(GLYPHS.close(), ["wb-iconbtn", "wb-danger"], "remove variant", () => {
          const result = props.engine.deleteVariant(groupOf(model), tile.variant);
          if (!result.ok) {
            props.onToast(result.reason ?? "cannot delete");
            return;
          }
          props.onChanged();
          props.onToast(STAGED_TOAST);
          rerender();
        }),
      );
    }
    frame.append(tools);
    const art = new Gtk.Box({ css_classes: ["wb-tile-art", bandClass(model.surface)], halign: Gtk.Align.FILL });
    art.append(iconPicture(tile.art, 32));
    art.set_size_request(-1, 38);
    frame.append(art);
    frame.append(label(tile.variant, "wb-tile-cap"));
    // A state tile opens that state's drawing: same group/style/surface and
    // the same spot context. It never re-points the fixed state map.
    if (tile.hasRow) {
      const click = new Gtk.GestureClick();
      click.set_button(1);
      frame.add_controller(click);
      click.connect("pressed", () => {
        const style = model.styleAxis?.items.find((item) => item.selected)?.style ?? "default";
        const next = props.engine.openDrawing(groupOf(model), tile.state, style, model.surface);
        selectedSlot = next.slotId;
        props.onChanged();
        rerender();
      });
    }
    // inspection: hovering shows the artifact it resolves to, clicking opens it
    frame.set_tooltip_text(
      `${tile.inspect.template} -> ${tile.inspect.artifact} (ink ${tile.inspect.inkRole})` +
        (tile.hasRow ? " - click to edit this state" : ""),
    );
    return frame;
  }

  // ---- import step 0: reuse or introduce ---------------------------------
  function renderImport0(body: Gtk.Box, model: ManagerModel): void {
    const step = model.importStep;
    if (!step) return;
    body.append(section("Import - step 0: reuse or introduce"));
    body.append(label(step.searchLabel, "wb-field-label"));
    const results = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, css_classes: ["wb-reslist"] });
    results.append(label(step.hint, "wb-hint"));
    const search = entry(step.placeholder, () => {
      const query = search.get_text();
      for (let child = results.get_first_child(); child; ) {
        const next = child.get_next_sibling();
        results.remove(child);
        child = next;
      }
      const hits = props.engine.searchCorpus(query);
      if (query.trim() === "") {
        results.append(label(step.hint, "wb-hint"));
        return;
      }
      if (hits.length === 0) {
        results.append(label("no match - it is genuinely new: introduce it below", "wb-res-empty"));
        return;
      }
      for (const hit of hits) {
        const rowButton = flatButton(`${hit.group} - ${hit.description} - exists`, ["wb-resrow"], () => {
          props.onToast(`${hit.group} already exists - bind it in code (iconByStateKey), no import needed`);
        });
        results.append(rowButton);
      }
    });
    body.append(search);
    body.append(results);
    body.append(section("Nothing fits?"));
    body.append(
      flatButton(step.dropCurrentLabel, ["wb-fbtn", "wb-ghost"], () => {
        props.engine.beginDrop();
        rerender();
      }),
    );
    const newGroup = flatButton(step.newGroupLabel, ["wb-fbtn", "wb-ghost"], () => {
      props.engine.beginNewGroup();
      rerender();
    });
    body.append(newGroup);
    body.append(note(step.note));
  }

  // ---- drop / paste -------------------------------------------------------
  function renderDrop(body: Gtk.Box, model: ManagerModel): void {
    const drop = model.drop;
    if (!drop) return;
    body.append(
      section(drop.load ? `Load art into ${drop.target} - one SVG per state` : `Import - step 1: drop into ${drop.target}`),
    );
    const dropZone = flatButton("drop SVG files here - or click to pick", ["wb-drop"], () => {
      void props.pickSvgFiles().then((texts) => {
        if (texts.length === 0) return;
        props.engine.propose(texts);
        props.onChanged();
        rerender();
      });
    });
    body.append(dropZone);
    body.append(note(drop.hint));
    body.append(label("or paste SVG source", "wb-field-label"));
    const view = new Gtk.TextView({ wrap_mode: Gtk.WrapMode.WORD_CHAR, css_classes: ["wb-paste"] });
    view.set_size_request(-1, 64);
    const buffer = new Gtk.TextBuffer();
    view.set_buffer(buffer);
    const pasteBox = new Gtk.ScrolledWindow({
      hscrollbar_policy: Gtk.PolicyType.NEVER,
      vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
    });
    pasteBox.set_child(view);
    body.append(pasteBox);
    body.append(
      flatButton("Parse pasted SVG", ["wb-fbtn", "wb-ghost"], () => {
        const text = buffer.get_text(buffer.get_start_iter(), buffer.get_end_iter(), false);
        if (text.trim() === "") return;
        props.engine.propose([text]);
        props.onChanged();
        rerender();
      }),
    );
  }

  // ---- name step ----------------------------------------------------------
  function renderName(body: Gtk.Box, model: ManagerModel): void {
    const step = model.nameStep;
    if (!step) return;
    body.append(section("Import - step 2: tokens and name"));
    body.append(label(step.echo, "wb-shapes"));
    const values = new Map<string, string>();
    body.append(fieldRows(step.fields, values));
    if (step.ladderNote) body.append(note(step.ladderNote));
    body.append(label(step.nameLabel, "wb-field-label"));
    const nameInput = entry("unread");
    body.append(nameInput);
    body.append(
      flatButton("Stage this variant", ["wb-fbtn"], () => {
        props.engine.stageProposal(nameInput.get_text(), Object.fromEntries(values));
        props.onChanged();
        props.onToast(STAGED_TOAST);
        rerender();
      }),
    );
    body.append(
      flatButton("Cancel - stage nothing", ["wb-fbtn", "wb-ghost"], () => {
        props.engine.setMode("tiles");
        rerender();
      }),
    );
    body.append(note(step.note));
  }

  /** Token rows: COLOR_* choose a token/role, OPACITY_* take a number 0..1. */
  function fieldRows(
    fields: TokenField[],
    values: Map<string, string>,
    onChange?: () => void,
    scopes?: Map<string, PinScope>,
  ): Gtk.Widget {
    const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 5 });
    for (const field of fields) {
      const row = new Gtk.Box({ spacing: 6, css_classes: ["wb-tokrow"] });
      row.append(label(`{{${field.token}}}`, "wb-tok-name"));
      if (field.surfaceOwned === true) {
        row.append(label("surface-owned (read-only)", "wb-tok-origin"));
      } else if (field.family === "opacity") {
        const input = entry("0.5");
        input.set_text(field.value);
        input.set_hexpand(true);
        input.connect("changed", () => {
          values.set(field.token, input.get_text());
          onChange?.();
        });
        values.set(field.token, field.value);
        row.append(input);
        row.append(label(field.origin ?? "computed", "wb-tok-origin"));
      } else if (field.roleOptions !== undefined) {
        const roles = [...field.roleOptions];
        const dropdown = Gtk.DropDown.new_from_strings(roles.map((option) => option.label));
        const selected = roles.findIndex((option) => option.role === field.value);
        dropdown.set_selected(selected >= 0 ? selected : 0);
        dropdown.set_hexpand(true);
        const read = (): string => roles[dropdown.get_selected()]?.role ?? "";
        const describe = (): void => {
          const option: TokenRoleOption | undefined = roles[dropdown.get_selected()];
          dropdown.set_tooltip_text(
            option === undefined
              ? ""
              : option.role === ""
                ? "Leave the token unpinned: the computed surface ink wins."
                : option.available
                  ? `Skin role ${option.role} resolves to ${option.color}.`
                  : `Not in the skin palette${option.declared ? " (declared in the corpus vocabulary)" : ""} - selecting it renders icme-unresolved.`,
          );
          if (option !== undefined && !option.available && option.role !== "") {
            dropdown.add_css_class("wb-role-unavailable");
          } else {
            dropdown.remove_css_class("wb-role-unavailable");
          }
        };
        dropdown.connect("notify::selected", () => {
          describe();
          values.set(field.token, read());
          onChange?.();
        });
        describe();
        values.set(field.token, read());
        row.append(dropdown);
        row.append(label(field.origin ?? "computed", "wb-tok-origin"));
      } else {
        const options = [...(field.options ?? [])];
        const dropdown = Gtk.DropDown.new_from_strings(options.map((option) => option || "(computed - no pin)"));
        const selected = options.indexOf(field.value);
        dropdown.set_selected(selected >= 0 ? selected : 0);
        dropdown.set_hexpand(true);
        const read = (): string => options[dropdown.get_selected()] ?? "";
        dropdown.connect("notify::selected", () => {
          values.set(field.token, read());
          onChange?.();
        });
        values.set(field.token, read());
        row.append(dropdown);
        row.append(label(field.origin ?? "computed", "wb-tok-origin"));
      }
      if (scopes !== undefined && field.surfaceOwned !== true) {
        const scopeDrop = Gtk.DropDown.new_from_strings(PIN_SCOPES.map((scope) => scope.label));
        const initial = scopes.get(field.token) ?? field.scope ?? "drawing";
        const index = PIN_SCOPES.findIndex((scope) => scope.value === initial);
        scopeDrop.set_selected(index >= 0 ? index : 0);
        scopeDrop.add_css_class("wb-scope");
        scopeDrop.set_tooltip_text(
          "How far this placeholder edit reaches: this drawing, every state in " +
            "this style, or the whole group (every style and state).",
        );
        scopeDrop.connect("notify::selected", () => {
          const picked = PIN_SCOPES[scopeDrop.get_selected()];
          if (picked !== undefined) scopes.set(field.token, picked.value);
          onChange?.();
        });
        row.append(scopeDrop);
      }
      box.append(row);
    }
    return box;
  }

  // ---- new category -------------------------------------------------------
  function renderNewGroup(body: Gtk.Box, model: ManagerModel): void {
    const step = model.newGroup;
    if (!step) return;
    body.append(section("New category - first-class, not expert-only"));
    body.append(label(step.nameLabel, "wb-field-label"));
    const name = entry("email");
    body.append(name);
    body.append(label(step.surfaceLabel, "wb-field-label"));
    const surface = Gtk.DropDown.new_from_strings(step.surfaceOptions.map(String));
    body.append(surface);
    body.append(label(step.servesLabel, "wb-field-label"));
    const serves = new Gtk.Box({ spacing: 4, css_classes: ["wb-axis"] });
    const toggles: Array<{ value: Surface; button: Gtk.ToggleButton }> = [];
    for (const option of step.servesOptions) {
      const toggle = new Gtk.ToggleButton({ label: option });
      toggle.add_css_class("wb-laddbtn");
      if (option === step.surfaceOptions[0]) toggle.set_active(true);
      serves.append(toggle);
      toggles.push({ value: option, button: toggle });
    }
    body.append(serves);
    body.append(
      flatButton("Stage the category row", ["wb-fbtn"], () => {
        const chosenSurface = (step.surfaceOptions[surface.get_selected()] ?? "wallpaper") as Surface;
        const chosen = toggles.filter((toggle) => toggle.button.get_active()).map((toggle) => toggle.value);
        if (name.get_text().trim() === "") {
          props.onToast("name the category first");
          return;
        }
        props.engine.createGroup(name.get_text(), chosenSurface, chosen);
        props.engine.beginStyleDrop(name.get_text().trim(), chosenSurface, "default");
        props.onChanged();
        props.onToast(STAGED_TOAST);
        rerender();
      }),
    );
    body.append(note(step.note));
  }

  // ---- new style (name only) ---------------------------------------------
  function renderNewStyle(body: Gtk.Box): void {
    const step = props.engine.manager().newStyle;
    if (!step) return;
    body.append(section("New style - how the art is drawn"));
    body.append(label(step.nameLabel, "wb-field-label"));
    const name = entry("sharp");
    body.append(name);
    body.append(
      flatButton("Create the style", ["wb-fbtn"], () => {
        const value = name.get_text().trim();
        if (value === "") {
          props.onToast("name the style first");
          return;
        }
        const slot = props.engine.slot(props.engine.activeSlot());
        const group = props.engine.group(slot?.group ?? "");
        if (!group || !props.engine.createStyle(group.group, value)) return;
        props.engine.beginStyleDrop(group.group, slot?.surface ?? "wallpaper", value);
        props.onChanged();
        props.onToast(STAGED_TOAST);
        rerender();
      }),
    );
    body.append(
      flatButton("Cancel - stage nothing", ["wb-fbtn", "wb-ghost"], () => {
        props.engine.setMode("tiles");
        rerender();
      }),
    );
    body.append(note(step.note));
  }

  // ---- placeholder editor -------------------------------------------------
  function renderTokens(body: Gtk.Box, model: ManagerModel): void {
    const tokens = model.tokens;
    if (!tokens) return;
    body.append(section(`Placeholders - ${tokens.group}/${tokens.variant}`));
    const values = new Map<string, string>();
    // Scope is per token, so each row can reach its own distance without
    // losing the typed value when the selector changes (REQ-026).
    const scopes = new Map<string, PinScope>();
    for (const field of tokens.fields) scopes.set(field.token, field.scope ?? "drawing");
    body.append(section("Preview - exactly what save would render"));
    const previewHost = new Gtk.Box({
      css_classes: ["wb-tile-art", bandClass(model.surface)],
      halign: Gtk.Align.CENTER,
    });
    previewHost.set_size_request(-1, 44);
    previewHost.append(iconPicture(tokens.preview, 38));
    body.append(previewHost);

    const refresh = (): void => {
      const bytes = props.engine.previewTokens(
        tokens.group,
        tokens.variant,
        model.surface,
        tokens.style,
        Object.fromEntries(values),
        Object.fromEntries(scopes),
      );
      const existing = previewHost.get_first_child();
      if (existing) previewHost.remove(existing);
      previewHost.append(iconPicture(bytes, 38));
    };
    const rows = fieldRows(tokens.fields, values, refresh, scopes);
    body.append(rows);
    body.append(
      flatButton("Save staged placeholders", ["wb-fbtn"], () => {
        props.engine.stageScopedTokens(
          tokens.group,
          tokens.variant,
          tokens.style,
          Object.fromEntries(
            [...values].map(([token, value]) => [
              token,
              { value, scope: scopes.get(token) ?? "drawing" },
            ]),
          ),
        );
        props.onChanged();
        props.onToast(STAGED_TOAST);
        rerender();
      }),
    );
    if (props.onAssign !== undefined) {
      body.append(
        flatButton("Assign this group to a slot...", ["wb-fbtn", "wb-ghost"], () => {
          props.onAssign?.(tokens.group, model.surface);
        }),
      );
    }
    body.append(
      flatButton("Cancel - stage nothing", ["wb-fbtn", "wb-ghost"], () => {
        props.engine.setMode("tiles");
        rerender();
      }),
    );
    body.append(note(tokens.note));

    // ---- add a placeholder to existing art --------------------------------
    const add = tokens.add;
    body.append(section(add.label));
    const shapeOptions = [
      "whole art - every painted shape",
      ...add.targets.map(
        (target) => `shape ${target.id} - ${target.tag} ${target.paintAttr}=${target.value}`,
      ),
    ];
    const shapeDrop = Gtk.DropDown.new_from_strings(shapeOptions);
    shapeDrop.set_selected(0);
    body.append(shapeDrop);
    // COLOR_* pins a role; OPACITY_* writes fill-opacity/stroke-opacity/
    // opacity with a number (itr v0.6.0). The foreground/join role stays
    // surface-owned (doc 118 §3) - never offer it.
    const colorTokens = ["COLOR_ACCENT", "COLOR_CAUTION", "COLOR_BADGE_BG", "COLOR_ON_BADGE", "COLOR_HIGHLIGHT", "COLOR_CROSS"];
    const addTokens = [...colorTokens, ...add.opacityTokens];
    const tokenDrop = Gtk.DropDown.new_from_strings(addTokens);
    body.append(tokenDrop);
    body.append(label("Color role (COLOR tokens)", "wb-hint"));
    // Same palette-derived source as the pin editor: never a curated subset.
    const roleOptions = props.engine.roleOptions();
    const roleDrop = Gtk.DropDown.new_from_strings(roleOptions.map((option) => option.label));
    const defaultRole = roleOptions.findIndex((option) => option.role === "on_surface");
    roleDrop.set_selected(defaultRole >= 0 ? defaultRole : 0);
    body.append(roleDrop);
    body.append(label("Opacity attribute (OPACITY tokens)", "wb-hint"));
    const attrDrop = Gtk.DropDown.new_from_strings([...add.opacityAttrs]);
    attrDrop.set_selected(0);
    body.append(attrDrop);
    body.append(label("Opacity value 0..1", "wb-hint"));
    const valueEntry = new Gtk.Entry({ text: add.opacityDefault, css_classes: ["wb-input"] });
    body.append(valueEntry);
    const addError = label("", "wb-note", true);
    body.append(addError);
    body.append(
      flatButton("Insert + pin", ["wb-fbtn", "wb-ghost"], () => {
        const selected = shapeDrop.get_selected();
        const target = selected > 0 ? add.targets[selected - 1] : undefined;
        const token = addTokens[tokenDrop.get_selected()] ?? "";
        const opacity = token.startsWith("OPACITY_");
        const role = opacity ? "" : (roleOptions[roleDrop.get_selected()]?.role ?? "");
        const attr = add.opacityAttrs[attrDrop.get_selected()] ?? add.opacityAttrs[0];
        const result = props.engine.addPlaceholder({
          group: tokens.group,
          variant: tokens.variant,
          shapeId: selected > 0 ? (target?.id ?? null) : null,
          token,
          ...(opacity
            ? { attr, value: valueEntry.get_text() }
            : { role }),
        });
        if (!result.ok) {
          addError.set_label(result.reason ?? "add refused");
          props.onToast(result.reason ?? "add refused");
          return;
        }
        props.onChanged();
        props.onToast(STAGED_TOAST);
        rerender();
      }),
    );
    body.append(note(add.note));
    // live preview: every field change re-renders the save-truth bytes
    refresh();
  }

  return {
    widget: host,
    show,
    showDrawing,
    setBack,
    rerender,
    clear,
    selected: () => selectedSlot,
  };
}
