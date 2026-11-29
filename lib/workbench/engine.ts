// The workbench engine: canvas truth, slot popovers, import, staging and the
// save pipeline. Pure and framework-free so plain node runs it; the GTK view
// (`ui/workbench/`) only renders the models this file returns and calls these
// methods for user actions.
//
// Invariants (REQ-149 design §4-§5, canvas/import/staging specs):
//   - one substitution implementation: `render()` calls `lib/substitute.ts`;
//   - browsing never mutates: readings are pure, staging is the only mutation;
//   - the state->variant map is fixed data: tiles inspect, never assign;
//   - styles are name-only + loaded art, no parameter knobs;
//   - a placeholder pin is a palette role (`color_mappings` parity);
//   - Save is the only write and the drawer states the promotion boundary.

import { substitute, tokenFamily } from "../substitute.ts";
import {
  CORPUS_INDEX,
  FALLBACK_PALETTE,
  GROUPS,
  PIN_ROLES,
  SURFACES,
  TOKEN_ROLES,
  emptyTemplate,
  type GroupDef,
  type Palette,
  type PaletteRole,
  type SurfaceContract,
} from "./art.ts";
import { analyzeFiles, EMPTY_PROPOSAL, type ArtProposal } from "./import.ts";
import {
  APP_LAYOUT,
  CHROME,
  ZOOM_MODES,
  deriveSlots,
  type CallSite,
  type Slot,
  type Surface,
  type ZoomMode,
} from "./layout.ts";
import { hasUnresolvedToken, tokenizeForeground } from "./serialize.ts";

export type OpKind = "import" | "newGroup" | "newStyle" | "styleArt" | "tokens" | "style" | "delete";

export interface StagedOp {
  kind: OpKind;
  group: string;
  variant?: string;
  style?: string;
  /** One human sentence for the drawer. */
  sentence: string;
  /** The exact `icons.yaml` rows this op writes, as plain YAML text. */
  yaml: string;
}

export interface ImportedArt {
  tpl: string;
  env: Record<string, string>;
}

type StyleArtStore = Record<string, Record<string, Record<string, ImportedArt>>>;
type ImportStore = Record<string, Record<string, ImportedArt>>;
type PinStore = Record<string, Record<string, Record<string, string>>>;

/**
 * One typed write the executor must perform. Rows are `icons.yaml` edits the
 * pinned itr CLI cannot express yet (style / category / style-art); the GJS
 * writer rejects them instead of guessing YAML.
 */
export type WriteInstruction =
  | { kind: "pin"; group: string; variant: string; token: string; value: string }
  | { kind: "template"; group: string; variant: string; style?: string; svg: string }
  | { kind: "register"; group: string; variant: string; templateRel: string; outputRel: string }
  | { kind: "row"; group: string; yaml: string };

export interface SavePlan {
  ops: StagedOp[];
  writes: WriteInstruction[];
}

/** The write seam: GJS implementation in `save-gio.ts`; tests inject a fake. */
export interface SaveWriter {
  apply(plan: SavePlan): Promise<void>;
}

export interface SaveResult {
  ok: boolean;
  /** writing -> saved -> regenerating -> refreshed */
  pipeline: string[];
  error?: string;
}

export const SAVE_PIPELINE: ReadonlyArray<{ stage: string; sentence: string }> = [
  { stage: "writing", sentence: "icons.yaml -> your checkout (staged rows only)" },
  { stage: "saved", sentence: "icme.saved emitted - the runtime is listening" },
  { stage: "regenerating", sentence: "itr render -> current/icons repointed" },
  { stage: "refreshed", sentence: "apps reloaded - the desktop now runs your icons" },
];

export const PROMOTION_NOTE =
  "Corpus promotion stays a deliberate git step (commit + tag, then the pin bump) - " +
  "this tool never writes a pin or a tag.";

// ---------------------------------------------------------------------------
// Model helpers
// ---------------------------------------------------------------------------

function cloneGroups(source: Record<string, GroupDef>): Record<string, GroupDef> {
  const out: Record<string, GroupDef> = {};
  for (const [name, group] of Object.entries(source)) {
    out[name] = {
      ...group,
      serves: [...group.serves],
      styles: [...group.styles],
      surfaceStyle: group.surfaceStyle ? { ...group.surfaceStyle } : undefined,
      states: { ...group.states },
      params: Object.fromEntries(
        Object.entries(group.params).map(([variant, params]) => [variant, { ...params }]),
      ),
      styleArt: Object.fromEntries(
        Object.entries(group.styleArt).map(([style, art]) => [style, { ...art }]),
      ),
      template: group.template,
    };
  }
  return out;
}

/** Variant names in state order (a variant can serve several states). */
export function variantsOf(group: GroupDef): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const variant of Object.values(group.states)) {
    if (!seen.has(variant)) {
      seen.add(variant);
      out.push(variant);
    }
  }
  return out;
}

export function tokenList(template: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of template.matchAll(/\{\{(\w+)\}\}/g)) {
    const token = match[1];
    if (!seen.has(token)) {
      seen.add(token);
      out.push(token);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Popover models
// ---------------------------------------------------------------------------

export type PopoverMode = "tiles" | "import0" | "drop" | "name" | "newgroup" | "newstyle" | "tokens";

export interface InkLine {
  surface: Surface;
  /** Background swatch of the surface band. */
  band: string;
  /** The computed ink, resolved from the palette. */
  ink: string;
  role: string;
  sentence: string;
}

export interface AxisItem {
  style: string;
  selected: boolean;
  staged: boolean;
}

export interface StyleAxis {
  items: AxisItem[];
  surfaceNote?: string;
  note: string;
  canAddStyle: boolean;
}

export interface TileInspection {
  template: string;
  artifact: string;
  inkRole: string;
  ink: string;
}

export interface VariantTile {
  variant: string;
  /** Save-truth bytes for this variant at the slot's surface/style. */
  art: string;
  /** The slot's live state resolves to this variant. */
  ringed: boolean;
  staged: boolean;
  /** Tiles inspect: they never re-point a state (owner decree). */
  inert: true;
  tokens: string[];
  inspect: TileInspection;
}

export interface StateMapRow {
  stateKey: string;
  variant: string;
}

export interface TokenField {
  token: string;
  family: "color" | "opacity";
  /** Current pin ("" = computed / no pin). */
  value: string;
  /** COLOR_* role choices; absent for OPACITY_*. */
  options?: readonly string[];
}

export interface ReuseHit {
  group: string;
  description: string;
}

export interface PopoverModel {
  mode: PopoverMode;
  width: number;
  slotId: string;
  title: string;
  where: string;
  stateKey: string;
  surface: Surface;
  ink: InkLine;
  styleAxis?: StyleAxis;
  tiles?: VariantTile[];
  addTile?: { label: string };
  stateMap?: StateMapRow[];
  note?: string;
  importStep?: {
    searchLabel: string;
    placeholder: string;
    hint: string;
    results: ReuseHit[];
    dropCurrentLabel: string;
    newGroupLabel: string;
    note: string;
  };
  drop?: { target: string; load: boolean; hint: string };
  nameStep?: {
    echo: string;
    fields: TokenField[];
    ladderNote?: string;
    nameLabel: string;
    note: string;
  };
  newGroup?: {
    nameLabel: string;
    surfaceLabel: string;
    surfaceOptions: ReadonlyArray<Surface>;
    servesLabel: string;
    servesOptions: ReadonlyArray<Surface>;
    note: string;
  };
  newStyle?: { nameLabel: string; note: string };
  tokens?: {
    group: string;
    variant: string;
    style: string;
    fields: TokenField[];
    preview: string;
    note: string;
  };
}

export interface FooterModel {
  staged: number;
  text: string;
  saveEnabled: boolean;
  discardEnabled: boolean;
  zoom: ZoomMode;
  zoomModes: ReadonlyArray<{ mode: ZoomMode; label: string }>;
}

export interface DrawerModel {
  sentences: StagedOp[];
  yaml: string;
  promotionNote: string;
}

export interface WorkbenchOptions {
  palette?: Palette;
  layout?: ReadonlyArray<CallSite>;
  /** Notified around a save so the appearance refresh can defer. */
  onBusy?: (busy: boolean) => void;
}

const DEFAULT_SLOT = "bar-volume";
/** Token names an imported ink may be proposed as (family-typed). */
const IMPORT_TOKEN_TARGETS: ReadonlyArray<string> = [
  "COLOR_FOREGROUND",
  "COLOR_ACCENT",
  "COLOR_CAUTION",
  "COLOR_BADGE_BG",
  "COLOR_ON_BADGE",
];
const POPOVER_NOTE =
  "A state means what it says - the map is fixed, not a design choice. " +
  "Change how the family draws via the style axis, or bring new art through import.";
const STYLE_NOTE =
  "A style switch redraws every state of this group - state and style are two axes. " +
  "New styles stage like everything else.";
const TOKEN_NOTE =
  "A pin maps a placeholder to a palette role (the corpus color_mappings). " +
  "Leave it empty and the computed surface ink wins. OPACITY_* take numbers 0..1.";

export class Workbench {
  palette: Palette;
  readonly layout: ReadonlyArray<CallSite>;
  readonly slots: readonly Slot[];
  groups: Record<string, GroupDef>;

  private imported: ImportStore = {};
  private newGroups: Record<string, { surface: Surface; serves: Surface[] }> = {};
  private stagedStyles: Record<string, Record<string, true>> = {};
  private stagedStyleArt: StyleArtStore = {};
  private savedStyleArt: StyleArtStore = {};
  private stagedTokens: PinStore = {};
  private savedTokens: PinStore = {};
  private stagedStyle: Record<string, string> = {};
  private savedStyle: Record<string, string> = {};
  private stagedOps: StagedOp[] = [];

  private activeSlotId: string = DEFAULT_SLOT;
  private mode: PopoverMode = "tiles";
  private importTarget: { group: string; surface: Surface; style?: string } | null = null;
  private proposal: ArtProposal = EMPTY_PROPOSAL;
  private tokenTarget: { group: string; variant: string; surface: Surface; style: string } | null = null;
  private pipeline: string[] = [];
  private busy = false;
  private readonly onBusy?: (busy: boolean) => void;

  constructor(options: WorkbenchOptions = {}) {
    this.palette = options.palette ?? { ...FALLBACK_PALETTE };
    this.layout = options.layout ?? APP_LAYOUT;
    this.slots = deriveSlots(this.layout);
    this.groups = cloneGroups(GROUPS);
    this.onBusy = options.onBusy;
  }

  // -- palette -------------------------------------------------------------

  setPalette(palette: Palette): void {
    this.palette = { ...palette };
  }

  surfaceContract(surface: Surface): SurfaceContract {
    return SURFACES[surface] ?? SURFACES["dark-glass"];
  }

  inkFor(surface: Surface): string {
    const role = this.surfaceContract(surface).role;
    return this.palette[role] ?? this.palette.on_surface ?? "#eedfe3";
  }

  // -- reading (pure: never mutates) ---------------------------------------

  slot(slotId: string): Slot | undefined {
    return this.slots.find((entry) => entry.id === slotId);
  }

  group(name: string): GroupDef | undefined {
    return this.groups[name];
  }

  stylesOf(groupName: string): string[] {
    const group = this.groups[groupName];
    if (!group) return [];
    return [...group.styles, ...Object.keys(this.stagedStyles[groupName] ?? {})];
  }

  styleOf(groupName: string): string {
    const group = this.groups[groupName];
    if (!group) return "default";
    return this.stagedStyle[groupName] ?? this.savedStyle[groupName] ?? group.styles[0];
  }

  /** Fixed resolution data: the state key's variant. Never remapped. */
  variantFor(groupName: string, stateKey: string): string | undefined {
    return this.groups[groupName]?.states[stateKey];
  }

  variantsOf(groupName: string): string[] {
    const group = this.groups[groupName];
    return group ? variantsOf(group) : [];
  }

  /** Resolve the art source for one variant at a surface (and optional style). */
  artFor(groupName: string, variant: string, surface: Surface, styleOverride?: string): string {
    const group = this.groups[groupName];
    if (!group) return `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"></svg>`;
    const style =
      styleOverride ??
      (group.surfaceStyle ? group.surfaceStyle[surface] ?? group.styles[0] : this.styleOf(groupName));
    if (this.stagedStyles[groupName]?.[style]) {
      const loaded = this.stagedStyleArt[groupName]?.[style]?.[variant];
      return loaded ? loaded.tpl : emptyTemplate();
    }
    const saved = this.savedStyleArt[groupName]?.[style]?.[variant];
    if (this.savedStyleArt[groupName]?.[style]) return saved ? saved.tpl : emptyTemplate();
    const stagedImport = this.imported[groupName]?.[variant];
    if (stagedImport) return stagedImport.tpl;
    return group.template(variant, style);
  }

  /** Mapping table for a surface: the ink role plus the canonical token roles. */
  envFor(groupName: string, surface: Surface): Record<string, string> {
    const env: Record<string, string> = {
      ...TOKEN_ROLES,
      COLOR_FOREGROUND: this.surfaceContract(surface).role,
    };
    // Group-level pins would land here (merge order defaults -> group ->
    // variant, exactly like the corpus); the canonical art carries none.
    return env;
  }

  /** Full mapping table: surface ink -> variant params -> variant pins. */
  envFull(groupName: string, variant: string, surface: Surface): Record<string, string> {
    const env = this.envFor(groupName, surface);
    const group = this.groups[groupName];
    if (!group) return env;
    const params = group.params[variant] ?? {};
    for (const [token, value] of Object.entries(params)) env[token] = String(value);
    const pins = this.stagedTokens[groupName]?.[variant] ?? this.savedTokens[groupName]?.[variant];
    if (pins) {
      for (const [token, value] of Object.entries(pins)) {
        if (value === undefined || value === null || value === "") continue;
        if (tokenFamily(token) === "color") {
          if (this.palette[value] !== undefined) env[token] = value;
        } else {
          env[token] = String(value);
        }
      }
    }
    return env;
  }

  /**
   * The ONE render: canvas, tiles and import preview all call this, so the
   * bytes are the renderer's bytes (preview mode, never raises).
   */
  render(groupName: string, variant: string, surface: Surface, styleOverride?: string): string {
    const template = this.artFor(groupName, variant, surface, styleOverride);
    return substitute(template, this.envFull(groupName, variant, surface), this.palette, "preview");
  }

  /** The slot's canvas bytes: the live state's variant at the slot's surface. */
  slotBytes(slotId: string): string {
    const slot = this.slot(slotId);
    if (!slot) return "";
    const variant = this.variantFor(slot.group, slot.stateKey);
    if (variant === undefined) return "";
    return this.render(slot.group, variant, slot.surface);
  }

  slotAt(slotId: string): { slot: Slot; variant: string } | null {
    const slot = this.slot(slotId);
    if (!slot) return null;
    const variant = this.variantFor(slot.group, slot.stateKey);
    return variant === undefined ? null : { slot, variant };
  }

  // -- popover -------------------------------------------------------------

  open(slotId: string, mode: PopoverMode = "tiles"): PopoverModel {
    if (this.slot(slotId)) this.activeSlotId = slotId;
    this.mode = mode;
    return this.popover();
  }

  close(): void {
    this.mode = "tiles";
    this.importTarget = null;
    this.tokenTarget = null;
  }

  activeSlot(): string {
    return this.activeSlotId;
  }

  popoverMode(): PopoverMode {
    return this.mode;
  }

  setMode(mode: PopoverMode): PopoverModel {
    this.mode = mode;
    return this.popover();
  }

  popover(): PopoverModel {
    const slot = this.slot(this.activeSlotId) ?? this.slots[0];
    const group = this.groups[slot.group];
    const surface = slot.surface;
    const contract = this.surfaceContract(surface);
    const ink: InkLine = {
      surface,
      band: contract.band,
      ink: this.inkFor(surface),
      role: contract.role,
      sentence: contract.sentence,
    };
    const model: PopoverModel = {
      mode: this.mode,
      width: CHROME.popoverWidth,
      slotId: slot.id,
      title: group ? `${slot.group} - ${slot.where}` : slot.group,
      where: slot.where,
      stateKey: slot.stateKey,
      surface,
      ink,
    };
    if (!group) return model;
    model.styleAxis = group.surfaceStyle
      ? {
          items: [],
          surfaceNote:
            "This group draws different art per surface: " +
            Object.entries(group.surfaceStyle)
              .map(([name, style]) => `${name} - ${style}`)
              .join(" / ") +
            ". Both are kept; the surface picks.",
          note: STYLE_NOTE,
          canAddStyle: false,
        }
      : {
          items: this.stylesOf(slot.group).map((style) => ({
            style,
            selected:
              style ===
              (group.surfaceStyle ? group.surfaceStyle[surface] : this.styleOf(slot.group)),
            staged: Boolean(this.stagedStyles[slot.group]?.[style]),
          })),
          note: STYLE_NOTE,
          canAddStyle: true,
        };

    if (this.mode === "tiles") {
      const activeStyle = group.surfaceStyle
        ? group.surfaceStyle[surface] ?? group.styles[0]
        : this.styleOf(slot.group);
      const liveVariant = this.variantFor(slot.group, slot.stateKey);
      const names = [...this.variantsOf(slot.group), ...Object.keys(this.imported[slot.group] ?? {})];
      model.tiles = names.map((variant) => ({
        variant,
        art: this.render(slot.group, variant, surface, activeStyle),
        ringed: variant === liveVariant,
        staged: Boolean(this.imported[slot.group]?.[variant] ?? this.stagedTokens[slot.group]?.[variant]),
        inert: true,
        tokens: tokenList(this.artFor(slot.group, variant, surface, activeStyle)),
        inspect: {
          template: `icons/templates/${slot.group}/${variant}.svg`,
          artifact: `${slot.group}-${variant}@${surface}.svg`,
          inkRole: contract.role,
          ink: this.inkFor(surface),
        },
      }));
      model.addTile = { label: "import SVG" };
      model.stateMap = Object.keys(group.states).map((stateKey) => ({
        stateKey,
        variant: group.states[stateKey],
      }));
      model.note = POPOVER_NOTE;
    } else if (this.mode === "import0") {
      model.importStep = {
        searchLabel: "Search the corpus first (duplicates are stopped at the door)",
        placeholder: "try: mail, thunder, power, signal...",
        hint: `type to search ${CORPUS_INDEX.length} groups`,
        results: [],
        dropCurrentLabel: `Drop art into ${slot.group}`,
        newGroupLabel: "Create a new category",
        note: "Reuse means binding in code - one iconByStateKey line - no new art, no new group.",
      };
    } else if (this.mode === "drop") {
      const target = this.importTarget ?? { group: slot.group, surface };
      model.drop = {
        target: target.style ? `${target.group}/${target.style}` : target.group,
        load: Boolean(target.style),
        hint:
          "tokens are proposed automatically: COLOR_* roles for ink, " +
          "OPACITY_* numerics for level-dimming ladders (how volume works today)",
      };
    } else if (this.mode === "name") {
      model.nameStep = {
        echo: this.proposal.echo,
        fields: this.proposalFields(),
        ladderNote: this.proposal.ladder
          ? `Ladder detected: ${this.proposal.ladder.count} geometry-identical files become ONE ` +
            "template + OPACITY_* params - the volume idiom: same strips always, the state dims them."
          : undefined,
        nameLabel: "Variant name",
        note: "Canceled = nothing staged. Nothing ever writes outside save.",
      };
    } else if (this.mode === "newgroup") {
      model.newGroup = {
        nameLabel: "Name",
        surfaceLabel: "Surface this category lives on",
        surfaceOptions: ["wallpaper", "dark-glass"],
        servesLabel: "Serves (the surface dial - bar AND panel from one row)",
        servesOptions: ["wallpaper", "dark-glass", "solid"],
        note:
          "A new group = one staged manifest row. Import art into it next; " +
          "consumer binding stays code (one line per consumer).",
      };
    } else if (this.mode === "newstyle") {
      model.newStyle = {
        nameLabel: "Style name",
        note:
          "A style is a named set of art: create it, then load one SVG per state. " +
          "No knobs - the tool files your art, it never draws for you.",
      };
    } else if (this.mode === "tokens") {
      const target = this.tokenTarget ?? {
        group: slot.group,
        variant: this.variantFor(slot.group, slot.stateKey) ?? "",
        surface,
        style: group.surfaceStyle ? group.surfaceStyle[surface] : this.styleOf(slot.group),
      };
      model.tokens = {
        group: target.group,
        variant: target.variant,
        style: target.style,
        fields: this.tokenFields(target.group, target.variant, target.surface, target.style),
        preview: this.render(target.group, target.variant, target.surface, target.style),
        note: TOKEN_NOTE,
      };
    }
    return model;
  }

  private proposalFields(): TokenField[] {
    return tokenListFromRecord(this.proposal.tokens).map((token) =>
      tokenFamily(token) === "opacity"
        ? { token, family: "opacity", value: this.proposal.tokens[token] }
        : {
            token,
            family: "color",
            value: this.proposal.tokens[token],
            options: IMPORT_TOKEN_TARGETS,
          },
    );
  }

  private fieldFor(token: string, pinned: string, fallback: string): TokenField {
    if (tokenFamily(token) === "opacity") {
      return { token, family: "opacity", value: pinned !== "" ? pinned : fallback };
    }
    return {
      token,
      family: "color",
      value: pinned,
      options: PIN_ROLES,
    };
  }

  tokenFields(groupName: string, variant: string, surface: Surface, style?: string): TokenField[] {
    const template = this.artFor(groupName, variant, surface, style);
    const pins = this.stagedTokens[groupName]?.[variant] ?? this.savedTokens[groupName]?.[variant] ?? {};
    const params = this.groups[groupName]?.params[variant] ?? {};
    return tokenList(template).map((token) => {
      const pinned = pins[token] ?? "";
      if (tokenFamily(token) === "opacity") {
        return this.fieldFor(token, pinned, params[token] ?? "0.5");
      }
      return this.fieldFor(token, pinned, "");
    });
  }

  /** Live preview for the token editor: field values applied without staging. */
  previewTokens(
    groupName: string,
    variant: string,
    surface: Surface,
    styles: string | undefined,
    values: Record<string, string>,
  ): string {
    const template = this.artFor(groupName, variant, surface, styles);
    const env = this.envFull(groupName, variant, surface);
    for (const [token, raw] of Object.entries(values)) {
      const value = String(raw ?? "").trim();
      if (value === "") continue;
      if (tokenFamily(token) === "opacity") {
        const number = Number(value);
        if (Number.isFinite(number) && number >= 0 && number <= 1) {
          env[token] = String(Math.round(number * 100) / 100);
        }
      } else if (this.palette[value] !== undefined) {
        env[token] = value;
      }
    }
    return substitute(template, env, this.palette, "preview");
  }

  openTokens(variant: string): PopoverModel {
    const slot = this.slot(this.activeSlotId) ?? this.slots[0];
    const group = this.groups[slot.group];
    const style = group?.surfaceStyle
      ? group.surfaceStyle[slot.surface] ?? group.styles[0]
      : this.styleOf(slot.group);
    this.tokenTarget = { group: slot.group, variant, surface: slot.surface, style };
    this.mode = "tokens";
    return this.popover();
  }

  // -- staging (the only mutation) -----------------------------------------

  ops(): StagedOp[] {
    return this.stagedOps.map((op) => ({ ...op }));
  }

  stagedCount(): number {
    return this.stagedOps.length;
  }

  footer(): FooterModel {
    const count = this.stagedOps.length;
    return {
      staged: count,
      text: count > 0 ? `${count} staged - review, then save` : "nothing staged - click any icon on the bar or panel",
      saveEnabled: count > 0 && !this.busy,
      discardEnabled: count > 0 && !this.busy,
      zoom: this.zoom,
      zoomModes: ZOOM_MODES,
    };
  }

  drawer(): DrawerModel {
    const lines = ["# icons.yaml - your checkout, written on save"];
    for (const op of this.stagedOps) lines.push(op.yaml);
    return {
      sentences: this.ops(),
      yaml: lines.join("\n"),
      promotionNote: PROMOTION_NOTE,
    };
  }

  private pushOp(op: StagedOp): void {
    this.stagedOps = this.stagedOps.filter(
      (existing) =>
        !(
          existing.kind === op.kind &&
          existing.group === op.group &&
          existing.variant === op.variant &&
          existing.style === op.style
        ),
    );
    this.stagedOps.push(op);
  }

  /** Stage a style switch: the whole state map redraws. */
  applyStyle(groupName: string, style: string): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    if (!this.stylesOf(groupName).includes(style)) return false;
    this.stagedStyle[groupName] = style;
    this.pushOp({
      kind: "style",
      group: groupName,
      style,
      sentence: `${groupName} - style ${style} redraws every state`,
      yaml: `${groupName}:\n  style: ${style}   # the whole state map redraws`,
    });
    return true;
  }

  /** Guarded delete: art mapped by a state is fixed resolution data. */
  deleteVariant(groupName: string, variant: string): { ok: boolean; reason?: string } {
    const group = this.groups[groupName];
    if (!group) return { ok: false, reason: "unknown group" };
    const mapped = Object.keys(group.states).filter((key) => group.states[key] === variant);
    if (mapped.length > 0) {
      return {
        ok: false,
        reason: `cannot delete - ${variant} is the art for state ${mapped.join(", ")} - the state map is fixed`,
      };
    }
    this.pushOp({
      kind: "delete",
      group: groupName,
      variant,
      sentence: `${groupName} - variant ${variant} removed`,
      yaml: `${groupName}:\n  variants:   # - ${variant}`,
    });
    return { ok: true };
  }

  /**
   * Tiles inspect, never assign: tapping a variant tile stages nothing and
   * leaves the fixed state->variant map untouched (owner decree).
   */
  tapTile(_variant: string): { staged: false } {
    return { staged: false };
  }

  /** Stage a per-variant placeholder pin set ("" clears a pin). */
  stageTokens(groupName: string, variant: string, pins: Record<string, string>): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    this.stagedTokens[groupName] ??= {};
    const kept: Record<string, string> = {};
    for (const [token, value] of Object.entries(pins)) {
      if (value !== undefined && value !== "") kept[token] = String(value);
    }
    this.stagedTokens[groupName][variant] = kept;
    const active = Object.entries(kept);
    const colors = active.filter(([token]) => tokenFamily(token) === "color");
    const opacities = active.filter(([token]) => tokenFamily(token) === "opacity");
    const row =
      `- { name: ${variant}` +
      (colors.length ? `, color_mappings: { ${colors.map(([t, v]) => `${t}: ${v}`).join(", ")} }` : "") +
      (opacities.length ? `, params: { ${opacities.map(([t, v]) => `${t}: ${v}`).join(", ")} }` : "") +
      " }";
    this.pushOp({
      kind: "tokens",
      group: groupName,
      variant,
      sentence: `${groupName} - ${variant} placeholders ${
        active.length ? `pinned: ${active.map(([t, v]) => `${t} -> ${v}`).join(", ")}` : "cleared (back to computed)"
      }`,
      yaml: `${groupName}:\n  variants:\n    ${row}`,
    });
    this.mode = "tiles";
    return true;
  }

  /** Create a style (name only), then load one SVG per state. */
  createStyle(groupName: string, name: string): boolean {
    const group = this.groups[groupName];
    const trimmed = String(name ?? "").trim();
    if (!group || group.surfaceStyle || trimmed === "") return false;
    if (this.stylesOf(groupName).includes(trimmed)) return false;
    this.stagedStyles[groupName] ??= {};
    this.stagedStyles[groupName][trimmed] = true;
    this.pushOp({
      kind: "newStyle",
      group: groupName,
      style: trimmed,
      sentence: `${groupName} - new style ${trimmed} (a named set of art - load one SVG per state)`,
      yaml: `${groupName}:\n  styles: [${this.stylesOf(groupName).join(", ")}]`,
    });
    return true;
  }

  /** Load one SVG per state into a style (staged). */
  loadStyleArt(
    groupName: string,
    style: string,
    variant: string,
    rawSvg: string,
    env?: Record<string, string>,
    _surface?: Surface,
  ): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    const staged = this.stagedStyles[groupName]?.[style];
    const saved = this.savedStyleArt[groupName]?.[style];
    if (!staged && !saved) return false;
    const template = env?.COLOR_FOREGROUND === "COLOR_FOREGROUND" ? tokenizeForeground(rawSvg) : rawSvg;
    this.stagedStyleArt[groupName] ??= {};
    this.stagedStyleArt[groupName][style] ??= {};
    this.stagedStyleArt[groupName][style][variant] = { tpl: template, env: { ...(env ?? {}) } };
    this.pushOp({
      kind: "styleArt",
      group: groupName,
      style,
      variant,
      sentence: `${groupName} - loaded ${variant} art into style ${style}`,
      yaml:
        `${groupName}:\n  styles: [${this.stylesOf(groupName).join(", ")}]\n` +
        `  variants:\n    - { name: ${variant}, style: ${style}, template: ${groupName}/${style}/${variant}.svg }`,
    });
    return true;
  }

  /** Import a parsed variant into the current group (staged only). */
  importVariant(
    groupName: string,
    name: string,
    rawSvg: string,
    env?: Record<string, string>,
    _surface?: Surface,
  ): boolean {
    const group = this.groups[groupName];
    if (!group || !name) return false;
    const template = env?.COLOR_FOREGROUND === "COLOR_FOREGROUND" ? tokenizeForeground(rawSvg) : rawSvg;
    this.imported[groupName] ??= {};
    this.imported[groupName][name] = { tpl: template, env: { ...(env ?? {}) } };
    const opacities = Object.keys(env ?? {}).filter((token) => tokenFamily(token) === "opacity");
    const params = opacities.length
      ? `\n    params: { ${opacities.map((token) => `${token}: ${env?.[token]}`).join(", ")} }`
      : "";
    const newGroup = this.newGroups[groupName];
    this.pushOp({
      kind: "import",
      group: groupName,
      variant: name,
      sentence: `imported ${name} into ${newGroup ? `new category ${groupName}` : groupName}`,
      yaml:
        (newGroup
          ? `${groupName}:\n  surface: ${newGroup.surface}\n  serves: [${newGroup.serves.join(", ")}]\n`
          : "") +
        `${groupName}:\n  variants:\n    - { name: ${name}, template: ${groupName}/${name}.svg }${params}`,
    });
    this.mode = "tiles";
    return true;
  }

  /** Create a category row: name + surface + serves. */
  createGroup(name: string, surface: Surface, serves: ReadonlyArray<Surface>): boolean {
    const trimmed = String(name ?? "").trim();
    if (trimmed === "" || this.groups[trimmed]) return false;
    const resolved = serves.length > 0 ? [...serves] : [surface];
    this.newGroups[trimmed] = { surface, serves: resolved };
    this.groups[trimmed] = {
      group: trimmed,
      surface,
      serves: resolved,
      styles: ["default"],
      styleArt: { default: { sw: 2, cap: "round" } },
      states: {},
      params: {},
      template: () => `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"></svg>`,
      shell: true,
    };
    this.pushOp({
      kind: "newGroup",
      group: trimmed,
      sentence: `new category ${trimmed} (lives on ${surface}, serves ${resolved.join(" + ")})`,
      yaml: `${trimmed}:\n  surface: ${surface}\n  serves: [${resolved.join(", ")}]\n  variants: []`,
    });
    return true;
  }

  // -- import flow ---------------------------------------------------------

  beginDrop(): PopoverModel {
    const slot = this.slot(this.activeSlotId) ?? this.slots[0];
    this.importTarget = { group: slot.group, surface: slot.surface };
    this.proposal = EMPTY_PROPOSAL;
    this.mode = "drop";
    return this.popover();
  }

  beginStyleDrop(groupName: string, surface: Surface, style: string): PopoverModel {
    this.importTarget = { group: groupName, surface, style };
    this.proposal = EMPTY_PROPOSAL;
    this.mode = "drop";
    return this.popover();
  }

  beginNewGroup(): PopoverModel {
    this.mode = "newgroup";
    return this.popover();
  }

  beginNewStyle(): PopoverModel {
    this.mode = "newstyle";
    return this.popover();
  }

  beginImportSearch(): PopoverModel {
    this.mode = "import0";
    return this.popover();
  }

  searchCorpus(query: string): ReuseHit[] {
    const needle = query.trim().toLowerCase();
    if (needle === "") return [];
    return CORPUS_INDEX.filter(
      (entry) =>
        entry.group.toLowerCase().includes(needle) || entry.description.toLowerCase().includes(needle),
    ).map((entry) => ({ group: entry.group, description: entry.description }));
  }

  /** Parse dropped/pasted sources; on success the model moves to the name step. */
  propose(sources: ReadonlyArray<string>): ArtProposal {
    this.proposal = analyzeFiles(sources);
    if (this.proposal.files.length > 0) this.mode = "name";
    return this.proposal;
  }

  proposalState(): ArtProposal {
    return this.proposal;
  }

  importTargetState(): { group: string; surface: Surface; style?: string } | null {
    return this.importTarget ? { ...this.importTarget } : null;
  }

  /** Stage the parsed proposal under a name (variant or style art). */
  stageProposal(name: string, values: Record<string, string>): boolean {
    const target = this.importTarget;
    const file = this.proposal.files[0];
    if (!target || !file) return false;
    const variant = String(name ?? "").trim() || "new-variant";
    const env: Record<string, string> = {};
    for (const [token, raw] of Object.entries(values)) {
      const value = String(raw ?? "").trim();
      if (tokenFamily(token) === "opacity") {
        const number = Number(value);
        env[token] =
          Number.isFinite(number) && number >= 0 && number <= 1
            ? String(Math.round(number * 100) / 100)
            : "0.5";
      } else {
        env[token] = value;
      }
    }
    this.proposal = EMPTY_PROPOSAL;
    this.mode = "tiles";
    if (target.style) {
      return this.loadStyleArt(target.group, target.style, variant, file.svg, env, target.surface);
    }
    return this.importVariant(target.group, variant, file.svg, env, target.surface);
  }

  // -- discard / save ------------------------------------------------------

  discard(): void {
    this.stagedOps = [];
    this.imported = {};
    this.newGroups = {};
    this.stagedStyles = {};
    this.stagedStyleArt = {};
    this.stagedTokens = {};
    this.stagedStyle = {};
    this.proposal = EMPTY_PROPOSAL;
    this.importTarget = null;
    this.tokenTarget = null;
    this.mode = "tiles";
    // A staged category is a model row; drop it on discard.
    for (const [name, group] of Object.entries(this.groups)) {
      if (group.shell) delete this.groups[name];
    }
  }

  isBusy(): boolean {
    return this.busy;
  }

  lastPipeline(): string[] {
    return [...this.pipeline];
  }

  /**
   * Save: write the authoring checkout (staged rows only), fire the existing
   * `icme.saved` signal, let the runtime regenerate, then refresh. Staging is
   * cleared only after the write succeeds.
   */
  async save(writer?: SaveWriter): Promise<SaveResult> {
    const plan: SavePlan = { ops: this.ops(), writes: this.writeInstructions() };
    this.pipeline = [];
    this.busy = true;
    this.onBusy?.(true);
    try {
      this.pipeline.push("writing");
      await writer?.apply(plan);
      this.pipeline.push("saved");
      this.pipeline.push("regenerating");
      this.pipeline.push("refreshed");
      this.commit();
      return { ok: true, pipeline: this.lastPipeline() };
    } catch (error) {
      return { ok: false, pipeline: this.lastPipeline(), error: String(error) };
    } finally {
      this.busy = false;
      this.onBusy?.(false);
    }
  }

  private writeInstructions(): WriteInstruction[] {
    const writes: WriteInstruction[] = [];
    for (const [groupName, variants] of Object.entries(this.stagedTokens)) {
      for (const [variant, pins] of Object.entries(variants)) {
        for (const [token, value] of Object.entries(pins)) {
          if (value !== "") writes.push({ kind: "pin", group: groupName, variant, token, value });
        }
      }
    }
    for (const [groupName, styles] of Object.entries(this.stagedStyleArt)) {
      for (const [style, art] of Object.entries(styles)) {
        for (const [variant, loaded] of Object.entries(art)) {
          writes.push({ kind: "template", group: groupName, variant, style, svg: loaded.tpl });
        }
      }
    }
    for (const [groupName, variants] of Object.entries(this.imported)) {
      for (const [variant, art] of Object.entries(variants)) {
        writes.push({ kind: "template", group: groupName, variant, svg: art.tpl });
        writes.push({
          kind: "register",
          group: groupName,
          variant,
          templateRel: `${groupName}/${variant}.svg`,
          outputRel: `${groupName}-${variant}.svg`,
        });
      }
    }
    for (const op of this.stagedOps) {
      if (
        op.kind === "style" ||
        op.kind === "newGroup" ||
        op.kind === "newStyle" ||
        op.kind === "delete" ||
        op.kind === "styleArt"
      ) {
        writes.push({ kind: "row", group: op.group, yaml: op.yaml });
      }
    }
    return writes;
  }

  /** Promote staged rows to the model's saved state (post-write). */
  private commit(): void {
    for (const [groupName, style] of Object.entries(this.stagedStyle)) {
      this.savedStyle[groupName] = style;
    }
    for (const [groupName, styles] of Object.entries(this.stagedStyles)) {
      for (const style of Object.keys(styles)) {
        if (!this.groups[groupName].styles.includes(style)) this.groups[groupName].styles.push(style);
      }
    }
    for (const [groupName, styles] of Object.entries(this.stagedStyleArt)) {
      this.savedStyleArt[groupName] ??= {};
      for (const [style, art] of Object.entries(styles)) {
        this.savedStyleArt[groupName][style] ??= {};
        for (const [variant, loaded] of Object.entries(art)) {
          this.savedStyleArt[groupName][style][variant] = loaded;
        }
      }
    }
    for (const [groupName, variants] of Object.entries(this.imported)) {
      const group = this.groups[groupName];
      group.states ??= {};
      for (const variant of Object.keys(variants)) {
        group.states[`imported-${variant}`] = variant;
      }
    }
    for (const [groupName, variants] of Object.entries(this.stagedTokens)) {
      this.savedTokens[groupName] ??= {};
      for (const [variant, pins] of Object.entries(variants)) {
        this.savedTokens[groupName][variant] = { ...pins };
      }
    }
    for (const [name, shell] of Object.entries(this.newGroups)) {
      const group = this.groups[name];
      if (group) group.shell = false;
      void shell;
    }
    this.newGroups = {};
    this.stagedOps = [];
    this.imported = {};
    this.stagedStyles = {};
    this.stagedStyleArt = {};
    this.stagedTokens = {};
    this.stagedStyle = {};
    this.proposal = EMPTY_PROPOSAL;
    this.importTarget = null;
    this.tokenTarget = null;
    this.mode = "tiles";
  }

  private zoom: ZoomMode = "fit";

  setZoom(mode: ZoomMode): void {
    this.zoom = mode;
  }

  zoomMode(): ZoomMode {
    return this.zoom;
  }
}

function tokenListFromRecord(record: Record<string, string>): string[] {
  return Object.keys(record);
}

/** True when a rendered icon still holds a substitution marker. */
export function isResolved(bytes: string): boolean {
  return !hasUnresolvedToken(bytes) && bytes.includes("<svg");
}

export type { GroupDef, Palette, PaletteRole };
