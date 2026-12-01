// The inventory tree (REQ-016).
//
// The left pane renders the pure hierarchy from `lib/workbench/inventory.ts`:
// consumer -> icon rows -> the panel that icon opens -> its sections/icons.
// Every icon row is a selection target; the Workbench shows the existing
// manager in the right pane. Panels/sections expand and collapse; their count
// badge is the number of icons nested below them.
//
// This file owns GTK widgets only. Structure, counts and honest unsupported
// reasons come from the pure builder (unit-tested without GTK).

import { Gtk } from "ags/gtk4";
import Pango from "gi://Pango?version=1.0";
import type { IconConsumerDeclaration } from "ags-platform/ports/icon-consumers";
import type { Workbench } from "../../lib/workbench/engine.ts";
import {
  buildInventory,
  inventoryIcons,
  type InventoryNode,
} from "../../lib/workbench/inventory.ts";
import type { BarLayoutDescriptor } from "../../lib/workbench/descriptor.ts";
import type { Surface } from "../../lib/workbench/layout.ts";
import { glyphPicture, iconPicture, GLYPHS } from "./glyph.ts";

export interface InventoryProps {
  engine: Workbench;
  /** The emitted descriptor, or null when the artifact is absent/unusable. */
  descriptor: BarLayoutDescriptor | null;
  /** The loaded consumer declarations (the tree's owners). */
  declarations: readonly IconConsumerDeclaration[];
  /** Malformed/duplicate/absent-declaration notices, naming the file. */
  notices: readonly string[];
  onSelect(slotId: string): void;
  /** Open the read-only wiring hint for an Unassigned group. */
  onSelectGroup(group: string, surface: Surface): void;
  onToast(message: string): void;
}

export interface InventoryView {
  widget: Gtk.Widget;
  /** Rebuild from the declarations + descriptor + the engine's warm corpus. */
  rebuild(): void;
  /** Swap the declaration/descriptor inputs after a refresh, then rebuild. */
  setModel(
    descriptor: BarLayoutDescriptor | null,
    declarations: readonly IconConsumerDeclaration[],
    notices: readonly string[],
  ): void;
  /** Highlight the selected icon row (null clears it). */
  setSelected(slotId: string | null): void;
  /** The first icon row, used to give the manager a useful initial pane. */
  firstSlot(): string | null;
}

export function Inventory(props: InventoryProps): InventoryView {
  const host = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL,
    css_classes: ["wb-inv-tree"],
    spacing: 1,
  });
  const scroll = new Gtk.ScrolledWindow({
    hscrollbar_policy: Gtk.PolicyType.NEVER,
    vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
    propagate_natural_width: false,
    propagate_natural_height: false,
    hexpand: true,
    vexpand: true,
    css_classes: ["wb-inv-scroll"],
  });
  scroll.set_child(host);
  const expanded = new Map<string, boolean>();
  const rowBySlot = new Map<string, Gtk.Widget>();
  let selected: string | null = null;
  let root: InventoryNode | null = null;
  let descriptor = props.descriptor;
  let declarations = props.declarations;
  let notices = props.notices;

  function resolveArt(node: InventoryNode): string {
    const address = node.address;
    if (address !== undefined) {
      const bytes = props.engine.slotBytes(address.slotId);
      if (bytes.includes("<svg")) return bytes;
      const variant = props.engine.variantFor(address.group, address.stateKey, address.surface);
      return variant === undefined ? "" : props.engine.render(address.group, variant, address.surface);
    }
    if (node.group !== undefined && node.variant !== undefined && node.surface !== undefined) {
      return props.engine.render(node.group, node.variant, node.surface);
    }
    return "";
  }

  function badge(node: InventoryNode): string {
    if (node.kind === "icon") return `${node.groupCount ?? 1}`;
    if (node.kind === "unsupported") return "not modeled";
    if (node.kind === "variant") return "";
    return `${node.itemCount ?? node.count}`;
  }

  function badgeTooltip(node: InventoryNode): string {
    if (node.kind === "icon") {
      return `${node.groupCount ?? 1} deployed icon${node.groupCount === 1 ? "" : "s"} use ${node.label}`;
    }
    if (node.kind === "unsupported") return node.reason ?? "not modeled";
    if (node.kind === "variant") return "a corpus row, not a live call site";
    if (node.kind === "group") return `${node.variantCount ?? 0} corpus variants`;
    if (node.kind === "unassigned") return `${node.groupCount ?? 0} unassigned corpus groups`;
    return `${node.itemCount ?? node.count} item${(node.itemCount ?? node.count) === 1 ? "" : "s"} nested here`;
  }

  function meta(node: InventoryNode): string {
    if (node.kind === "icon") {
      const state = node.address?.stateKey ?? "";
      return `${node.where} - ${state}`;
    }
    if (node.kind === "unsupported") return node.reason ?? "not modeled";
    if (node.kind === "group") {
      const parts: string[] = [];
      if (node.surface !== undefined) parts.push(`surface ${node.surface}`);
      if (node.styles !== undefined) parts.push(`styles ${node.styles.join(", ")}`);
      if (node.variantCount !== undefined) parts.push(`${node.variantCount} variants`);
      if (node.unassigned === true) parts.unshift("no consumer");
      else if (node.consumerId === "bar" && node.declared === true && node.modeled === false) {
        parts.push("declared by bar, not modeled by the live descriptor");
      }
      return parts.join(" - ");
    }
    return node.where;
  }

  function rowWidget(node: InventoryNode, depth: number): Gtk.Widget {
    const row = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 8,
      css_classes: ["wb-inv-row", `wb-inv-${node.kind}`],
    });
    row.set_margin_start(depth * 10);
    const art = resolveArt(node);
    if (node.kind === "icon") {
      row.append(iconPicture(art, 18));
    } else if (node.kind === "variant") {
      row.append(iconPicture(art, 14));
    } else if (node.kind === "unsupported") {
      row.append(glyphPicture(GLYPHS.close(), 14, 14));
    } else if (node.kind === "unassigned") {
      row.append(glyphPicture(GLYPHS.sliders(), 14, 14));
    } else {
      row.append(glyphPicture(GLYPHS.chevron(), 10, 10));
    }

    const text = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0, hexpand: true });
    const title = new Gtk.Label({
      label: node.label,
      xalign: 0,
      css_classes: ["wb-inv-name"],
      ellipsize: Pango.EllipsizeMode.END,
    });
    const where = new Gtk.Label({
      label: meta(node),
      xalign: 0,
      css_classes: ["wb-inv-where"],
      ellipsize: Pango.EllipsizeMode.END,
    });
    text.append(title);
    text.append(where);
    row.append(text);
    row.append(
      new Gtk.Label({
        label: badge(node),
        css_classes: ["wb-inv-count"],
        tooltip_text: badgeTooltip(node),
        xalign: 1,
      }),
    );

    if (node.address !== undefined) {
      rowBySlot.set(node.address.slotId, row);
      if (node.address.slotId === selected) row.add_css_class("wb-inv-sel");
      if (props.engine.ops().some((op) => op.group === node.label)) row.add_css_class("wb-staged");
      const click = new Gtk.GestureClick();
      click.set_button(1);
      row.add_controller(click);
      click.connect("pressed", () => {
        if (node.address !== undefined) props.onSelect(node.address.slotId);
      });
      row.set_tooltip_text(`${node.label} - ${node.where}`);
    } else if (node.kind === "unassigned" || (node.unassigned === true && node.group !== undefined)) {
      row.set_tooltip_text(`${node.label} - no consumer declares this group`);
      const click = new Gtk.GestureClick();
      click.set_button(1);
      row.add_controller(click);
      click.connect("pressed", () => {
        if (node.group !== undefined) props.onSelectGroup(node.group, node.surface ?? "wallpaper");
      });
    } else if (node.kind === "unsupported") {
      row.set_tooltip_text(node.reason ?? "not modeled");
      const click = new Gtk.GestureClick();
      click.set_button(1);
      row.add_controller(click);
      click.connect("pressed", () => props.onToast(node.reason ?? "not modeled"));
    } else if (node.kind === "group") {
      row.set_tooltip_text(meta(node));
    }

    return row;
  }

  function renderNode(node: InventoryNode, depth: number): Gtk.Widget {
    const row = rowWidget(node, depth);
    if (node.children.length === 0) return row;
    const expander = new Gtk.Expander({
      expanded: expanded.get(node.id) ?? true,
    });
    expander.add_css_class("wb-inv-expander");
    expander.set_label_widget(row);
    const kids = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 1,
      css_classes: ["wb-inv-kids"],
    });
    for (const child of node.children) kids.append(renderNode(child, depth + 1));
    expander.set_child(kids);
    expander.connect("notify::expanded", () => {
      expanded.set(node.id, expander.get_expanded());
    });
    return expander;
  }

  function clearHost(): void {
    for (let child = host.get_first_child(); child; ) {
      const next = child.get_next_sibling();
      host.remove(child);
      child = next;
    }
    rowBySlot.clear();
  }

  function rebuild(): void {
    clearHost();
    root = null;
    for (const message of notices) {
      host.append(
        new Gtk.Label({
          label: message,
          css_classes: ["wb-inv-notice"],
          wrap: true,
          xalign: 0,
          margin_top: 6,
          margin_start: 12,
          margin_end: 12,
        }),
      );
    }
    root = buildInventory({
      descriptor,
      declarations,
      corpus: props.engine.groups,
      resolve: () => "",
      render: (group, variant, surface) => props.engine.render(group, variant, surface),
    });
    // The resolver is called while the builder runs; fill the art after the
    // structure exists so the pure builder stays a single pass. This is the
    // same warm engine render the manager uses - no subprocess per node.
    const fill = (node: InventoryNode): void => {
      if (node.kind === "icon" || node.kind === "variant") node.art = resolveArt(node);
      for (const child of node.children) fill(child);
    };
    fill(root);
    host.append(renderNode(root, 0));
    setSelected(selected);
  }

  function setModel(
    next: BarLayoutDescriptor | null,
    nextDeclarations: readonly IconConsumerDeclaration[],
    nextNotices: readonly string[],
  ): void {
    descriptor = next;
    declarations = nextDeclarations;
    notices = nextNotices;
    rebuild();
  }

  function setSelected(slotId: string | null): void {
    selected = slotId;
    for (const [id, row] of rowBySlot) {
      if (id === slotId) row.add_css_class("wb-inv-sel");
      else row.remove_css_class("wb-inv-sel");
    }
  }

  function firstSlot(): string | null {
    if (root === null) return null;
    const icons = inventoryIcons(root);
    // Prefer a real bar slot: an unsupported bar widget's nested panel (the
    // tray) can appear before the first bar icon in emitted order.
    const barIcon = icons.find((node) => node.address?.where === "bar slot");
    return (barIcon ?? icons[0])?.address?.slotId ?? null;
  }

  return { widget: scroll, rebuild, setModel, setSelected, firstSlot };
}
