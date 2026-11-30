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
//
// REQ-011: the groups, styles, state tables and art are the authoring
// checkout's real corpus (`corpus.ts`), not a mockup subset. Save routes every
// row through the pinned itr manifest verbs (D5: Python owns YAML).

import { substitute, tokenFamily } from "../substitute.ts";
import { extractShapes, withPaintPlaceholder } from "../svg.ts";
import {
  FALLBACK_PALETTE,
  PIN_ROLES,
  SURFACES,
  TOKEN_ROLES,
  emptyTemplate,
  type Palette,
  type PaletteRole,
  type SurfaceContract,
} from "./art.ts";
import {
  EMPTY_CORPUS,
  IMPLICIT_STYLE,
  artFromShow,
  buildCorpus,
  declaresStyles,
  rowForState,
  styleForSurface,
  stylesOf,
  variantsOf,
  type Corpus,
  type GroupDef,
} from "./corpus.ts";
import { analyzeFiles, EMPTY_PROPOSAL, type ArtProposal } from "./import.ts";
import {
  CHROME,
  ZOOM_MODES,
  deriveSlots,
  type CallSite,
  type Slot,
  type Surface,
  type ZoomMode,
} from "./layout.ts";
import { hasUnresolvedToken, tokenizeForeground } from "./serialize.ts";

export type OpKind =
  | "import"
  | "newGroup"
  | "newStyle"
  | "styleArt"
  | "tokens"
  | "placeholder"
  | "style"
  | "surfaceStyle"
  | "surfaceStyleUnset"
  | "delete";

export interface StagedOp {
  kind: OpKind;
  group: string;
  variant?: string;
  style?: string;
  /** The surface a `surfaceStyle` / `surfaceStyleUnset` op targets. */
  surface?: Surface;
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
 * One typed write the executor performs, in this order (groups -> styles ->
 * surface styles -> template files -> variant rows -> pins -> deletes), so no
 * intermediate state is an invalid manifest: a bare category is the documented
 * step between `add-group` and its first `add-variant`, and a surface style is
 * selected only after `add-style` declared it.
 */
export type WriteInstruction =
  | { kind: "group"; group: string; surface: Surface; serves: Surface[] }
  | { kind: "style"; group: string; style: string }
  | { kind: "surfaceStyle"; group: string; surface: Surface; style: string }
  | { kind: "surfaceStyleUnset"; group: string; surface: Surface }
  | { kind: "template"; group: string; templateRel: string; svg: string }
  | {
      kind: "variant";
      group: string;
      variant: string;
      state: string;
      style?: string;
      templateRel: string;
      outputRel: string;
      mappings: Record<string, string>;
    }
  | { kind: "pin"; group: string; variant: string; token: string; value: string }
  | {
      kind: "placeholder";
      group: string;
      variant: string;
      templateRel: string;
      shapeIds: number[];
      token: string;
    }
  | { kind: "delete"; group: string; variant: string };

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

/** One shape the placeholder-add action may tokenize (1-based id). */
export interface PlaceholderTarget {
  id: number;
  tag: string;
  paintAttr: "fill" | "stroke";
  /** Current paint value ("{{NAME}}" or a literal); useful for the label. */
  value: string;
  placeholder: string | null;
}

export interface AddPlaceholderArgs {
  group: string;
  variant: string;
  /** null = the whole art (every shape); otherwise one shape id. */
  shapeId: number | null;
  token: string;
  /** Optional palette role to pin the new token to (`primary`, `error`, …). */
  role?: string;
}

export interface AddPlaceholderResult {
  ok: boolean;
  /** Present when the token was inserted: the shapes it touched. */
  shapeIds?: number[];
  reason?: string;
  /** True when the refusal is an itr-verb gap (not this repo's bug). */
  blocked?: boolean;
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

/** Only values the manifest accepts: real roles / hex literals, numeric params. */
export function rowMappings(env: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [token, raw] of Object.entries(env)) {
    const value = String(raw ?? "").trim();
    if (value === "") continue;
    if (tokenFamily(token) === "opacity") {
      const number = Number(value);
      if (Number.isFinite(number) && number >= 0 && number <= 1) out[token] = String(number);
      continue;
    }
    if (/^#[0-9a-fA-F]{6}$/.test(value) || /^[a-z][a-z0-9_]*$/.test(value)) out[token] = value;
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
  note: string;
  canAddStyle: boolean;
  /** The fallback style (`styles[0]`), what `--unset` resolves to. */
  defaultStyle: string;
  /** True when this surface has a selection (persisted or staged) to clear. */
  canUseDefault: boolean;
}

export interface TileInspection {
  template: string;
  artifact: string;
  inkRole: string;
  ink: string;
}

export interface VariantTile {
  variant: string;
  /** The fixed state this tile draws (the grid is filtered by style). */
  state: string;
  /** Save-truth bytes for this variant at the slot's surface/style. */
  art: string;
  /** The slot's live state resolves to this variant. */
  ringed: boolean;
  staged: boolean;
  /** True when the corpus has a row for this tile (not a hollow style state). */
  hasRow: boolean;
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
  /** Loud when the call site's surface is not one the group declares. */
  surfaceNote?: string;
  tiles?: VariantTile[];
  addTile?: { label: string };
  stateMap?: StateMapRow[];
  note?: string;
  /** True when the corpus has no group for this slot (never silent). */
  missing?: boolean;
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
    /** The "add a placeholder to this art" action in the same editor. */
    add: {
      label: string;
      targets: PlaceholderTarget[];
      tokenHint: string;
      note: string;
      /** Non-empty when OPACITY_* insertion is blocked by the itr verb set. */
      opacityBlocked: string;
    };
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
  /** The authoring checkout's corpus (`buildCorpus`); absent = nothing resolves. */
  corpus?: Corpus;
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
  "A style switch picks what THIS surface renders (surface_styles) - state and style are two axes. " +
  "Any declared style is legal on any served surface; save writes the row, use default removes it.";
const TOKEN_NOTE =
  "A pin maps a placeholder to a palette role (the corpus color_mappings). " +
  "Leave it empty and the computed surface ink wins. OPACITY_* take numbers 0..1.";
const ADD_PLACEHOLDER_NOTE =
  "Add inserts the token into the shape's paint attribute (or every shape), " +
  "then pins it to a role. Save rewrites the template first, then the mapping.";
/**
 * itr v0.5.0 `template set-placeholder` rewrites one shape's fill/stroke paint
 * attribute. It has no verb for `fill-opacity` / `stroke-opacity`, so an
 * OPACITY_* token cannot be inserted from this repo: report it, do not guess.
 */
const OPACITY_BLOCKED =
  "blocked: itr template set-placeholder only rewrites a shape's fill/stroke " +
  "paint attribute; it has no verb for fill-opacity/stroke-opacity. An " +
  "OPACITY_* token must be added in the art by the itr/dotfiles-assets repos.";
const STYLE_NAME = /^[a-z][a-z0-9-]*$/;
const GROUP_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

export class Workbench {
  palette: Palette;
  layout: ReadonlyArray<CallSite>;
  readonly slots: readonly Slot[];
  /** The loaded corpus, keyed by group name (staged categories included). */
  groups: Corpus;

  private imported: ImportStore = {};
  private newGroups: Record<string, { surface: Surface; serves: Surface[] }> = {};
  private stagedStyles: Record<string, Record<string, true>> = {};
  private stagedStyleArt: StyleArtStore = {};
  private savedStyleArt: StyleArtStore = {};
  private stagedTokens: PinStore = {};
  private savedTokens: PinStore = {};
  /** Pending `surface_styles[surface]` selections; null = `--unset`. */
  private stagedSurfaceStyles: Record<string, Record<string, string | null>> = {};
  /** Pending token insertions into an existing template (template -> pin). */
  private stagedPlaceholders: Record<
    string,
    Record<string, { token: string; shapeIds: number[]; templateRel: string; tpl: string }>
  > = {};
  private stagedOps: StagedOp[] = [];
  /** The connectivity panel starts CLOSED; the bar icon opens it. */
  private panelOpen = false;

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
    // The bar's emitted descriptor is the one call-site list (REQ-014); the
    // engine never invents a demo layout. No descriptor means no slots.
    this.layout = options.layout ?? [];
    this.slots = deriveSlots(this.layout);
    this.groups = options.corpus ?? {};
    this.onBusy = options.onBusy;
  }

  // -- corpus --------------------------------------------------------------

  /**
   * Swap the loaded corpus after a reload (load / post-save refresh).
   * Staging is owned by the save path, not by a reload: callers only reload
   * when nothing is staged (a fresh target or right after a successful save).
   */
  setCorpus(corpus: Corpus): void {
    const shells: Corpus = {};
    for (const [name, group] of Object.entries(this.groups)) {
      if (group.shell && corpus[name] === undefined) shells[name] = group;
    }
    this.groups = { ...corpus, ...shells };
  }

  /** True when the corpus has no such group (call sites stay loud). */
  missing(groupName: string): boolean {
    return this.groups[groupName] === undefined;
  }

  // -- canvas chrome -------------------------------------------------------

  /** The connectivity panel is closed until the opener bar icon is clicked. */
  panelVisible(): boolean {
    return this.panelOpen;
  }

  /** Open/close the panel; returns the new visibility (idempotent set). */
  setPanelOpen(open: boolean): boolean {
    this.panelOpen = Boolean(open);
    return this.panelOpen;
  }

  /** The bar icon's action: show when closed, hide when already open. */
  togglePanel(): boolean {
    this.panelOpen = !this.panelOpen;
    return this.panelOpen;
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
    return [...stylesOf(group), ...Object.keys(this.stagedStyles[groupName] ?? {})];
  }

  /**
   * The style a surface renders: a staged `surface_styles` pick wins, else the
   * corpus's persisted map, else the group's first declared style. Without a
   * surface, the axis default (`styles[0]`) is the answer.
   */
  styleOf(groupName: string, surface?: Surface): string {
    const group = this.groups[groupName];
    if (!group) return IMPLICIT_STYLE;
    if (surface === undefined) return stylesOf(group)[0];
    const staged = this.stagedSurfaceStyles[groupName];
    if (staged !== undefined && Object.prototype.hasOwnProperty.call(staged, surface)) {
      return staged[surface] ?? stylesOf(group)[0];
    }
    return styleForSurface(group, surface);
  }

  /** True when this surface carries a selection that `--unset` can remove. */
  private hasSurfaceStyle(groupName: string, surface: Surface): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    const staged = this.stagedSurfaceStyles[groupName];
    if (staged?.[surface] === null) return false;
    if (group.surfaceStyles[surface] !== undefined) return true;
    return staged?.[surface] !== undefined;
  }

  /** Fixed resolution data: the state key's row under the selected style. */
  variantFor(groupName: string, stateKey: string, surface?: Surface): string | undefined {
    const group = this.groups[groupName];
    if (!group) return undefined;
    return rowForState(group, stateKey, this.styleOf(groupName, surface));
  }

  variantsOf(groupName: string): string[] {
    const group = this.groups[groupName];
    if (!group) return [];
    return [...variantsOf(group), ...Object.keys(this.imported[groupName] ?? {})];
  }

  /** The state a row draws (reverse of the fixed table; the row's own key). */
  stateOf(groupName: string, variant: string): string {
    const group = this.groups[groupName];
    if (!group) return variant;
    for (const [state, name] of Object.entries(group.states)) {
      if (name === variant) return state;
    }
    return group.variants[variant]?.state ?? variant;
  }

  /** Resolve the art source for one row at a surface (and optional style). */
  artFor(groupName: string, variant: string, surface: Surface, styleOverride?: string): string {
    return this.templateForState(groupName, this.stateOf(groupName, variant), variant, surface, styleOverride);
  }

  /**
   * Resolve the art source for one STATE at a surface/style. The grid is
   * filtered by style, so a state whose selected style has no corpus row is
   * named `${state}-${style}` and draws the honest placeholder (or the art
   * loaded into the staged style) instead of leaking another style's row.
   */
  private templateForState(
    groupName: string,
    state: string,
    variant: string,
    surface: Surface,
    styleOverride?: string,
  ): string {
    const group = this.groups[groupName];
    if (!group) return emptyTemplate();
    const style = styleOverride ?? this.styleOf(groupName, surface);
    if (this.stagedStyles[groupName]?.[style] && !group.styles.includes(style)) {
      // A style created here: only the states whose art was loaded draw; the
      // rest are the honest dashed placeholder.
      return this.stagedStyleArt[groupName]?.[style]?.[state]?.tpl ?? emptyTemplate();
    }
    const staged = this.stagedStyleArt[groupName]?.[style]?.[state];
    if (staged) return staged.tpl;
    const saved = this.savedStyleArt[groupName]?.[style]?.[state];
    if (saved) return saved.tpl;
    const stagedPlaceholder = this.stagedPlaceholders[groupName]?.[variant];
    if (stagedPlaceholder) return stagedPlaceholder.tpl;
    const stagedImport = this.imported[groupName]?.[variant];
    if (stagedImport) return stagedImport.tpl;
    return group.variants[variant]?.svg ?? emptyTemplate();
  }

  /**
   * Mapping table for a surface: the surface's ink plus the group's own pins.
   *
   * A group-level `COLOR_FOREGROUND` equal to that group's default-surface ink
   * is surface-derived data, not a tint: the call site's surface wins, so one
   * row serves the bar and the panel (schema surface-ink rule).
   */
  envFor(groupName: string, surface: Surface): Record<string, string> {
    const env: Record<string, string> = {
      ...TOKEN_ROLES,
      COLOR_FOREGROUND: this.surfaceContract(surface).role,
    };
    const group = this.groups[groupName];
    if (!group) return env;
    const defaultInk = this.surfaceContract(group.surface).role;
    for (const [token, value] of Object.entries(group.groupPins)) {
      if (token === "COLOR_FOREGROUND" && value === defaultInk) continue;
      env[token] = value;
    }
    return env;
  }

  /** Full mapping table: surface ink -> group pins -> row params/pins -> staging. */
  envFull(groupName: string, variant: string, surface: Surface): Record<string, string> {
    const env = this.envFor(groupName, surface);
    const group = this.groups[groupName];
    const row = group?.variants[variant];
    if (row) {
      for (const [token, value] of Object.entries(row.params)) env[token] = String(value);
      for (const [token, value] of Object.entries(row.pins)) env[token] = String(value);
    }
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

  /** The one render for a fixed state at an explicit style (the grid's tiles). */
  renderState(
    groupName: string,
    state: string,
    variant: string,
    surface: Surface,
    styleOverride?: string,
  ): string {
    const template = this.templateForState(groupName, state, variant, surface, styleOverride);
    return substitute(template, this.envFull(groupName, variant, surface), this.palette, "preview");
  }

  /** The fixed state vocabulary in table order (row states when no table). */
  stateKeys(groupName: string): string[] {
    const group = this.groups[groupName];
    if (!group) return [];
    const keys = Object.keys(group.states);
    if (keys.length > 0) return keys;
    return [...new Set(Object.values(group.variants).map((row) => row.state))];
  }

  /**
   * The variant grid's entries: one tile per state of the SELECTED style.
   * A declared style with a hole offers no tile for that state (it is not a
   * variant of the style); a staged style offers its state rows even before
   * their art is loaded, so the placeholder is visible. Imported rows are
   * style-less and stay inspectable in every grid.
   */
  tilesForStyle(groupName: string, style: string): Array<{ state: string; variant: string; hasRow: boolean }> {
    const group = this.groups[groupName];
    if (!group) return [];
    const stagedStyle = Boolean(this.stagedStyles[groupName]?.[style]);
    const entries: Array<{ state: string; variant: string; hasRow: boolean }> = [];
    const seen = new Set<string>();
    for (const state of this.stateKeys(groupName)) {
      const cell = group.cells[state]?.[style];
      if (cell !== undefined) {
        entries.push({ state, variant: cell, hasRow: true });
        seen.add(cell);
        continue;
      }
      if (!stagedStyle) continue;
      entries.push({ state, variant: `${state}-${style}`, hasRow: false });
    }
    for (const variant of Object.keys(this.imported[groupName] ?? {})) {
      if (seen.has(variant)) continue;
      entries.push({ state: this.stateOf(groupName, variant), variant, hasRow: true });
    }
    return entries;
  }

  /** The slot's canvas bytes: the live state's row at the slot's surface. */
  slotBytes(slotId: string): string {
    const slot = this.slot(slotId);
    if (!slot) return "";
    const variant = this.variantFor(slot.group, slot.stateKey, slot.surface);
    if (variant === undefined) return "";
    return this.render(slot.group, variant, slot.surface);
  }

  slotAt(slotId: string): { slot: Slot; variant: string } | null {
    const slot = this.slot(slotId);
    if (!slot) return null;
    const variant = this.variantFor(slot.group, slot.stateKey, slot.surface);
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
      title: group ? `${slot.group} - ${slot.where}` : `${slot.group} - not in the corpus`,
      where: slot.where,
      stateKey: slot.stateKey,
      surface,
      ink,
    };
    if (!group) {
      // Never silent: a call site whose group is not in the loaded corpus says
      // so instead of rendering an empty picker.
      model.missing = true;
      model.note =
        `the corpus has no group "${slot.group}" - this ${slot.where} resolves nothing. ` +
        "Reload the authoring checkout or fix the call site.";
      model.tiles = [];
      return model;
    }
    if (!group.serves.includes(surface)) {
      model.surfaceNote =
        `${slot.group} declares ${group.serves.join(" / ")} ink; this ${slot.where} asks for ` +
        `${surface} - the corpus has no row served on it.`;
    }
    const slotStyle = this.styleOf(slot.group, surface);
    model.styleAxis = {
      items: this.stylesOf(slot.group).map((style) => ({
        style,
        selected: style === slotStyle,
        staged: Boolean(this.stagedStyles[slot.group]?.[style]),
      })),
      note: STYLE_NOTE,
      canAddStyle: true,
      defaultStyle: stylesOf(group)[0],
      canUseDefault: this.willDeclareStyles(slot.group).length > 0 && this.hasSurfaceStyle(slot.group, surface),
    };

    if (this.mode === "tiles") {
      const style = slotStyle;
      const activeStyle = this.stagedStyles[slot.group]?.[style] ? style : undefined;
      const liveVariant = this.variantFor(slot.group, slot.stateKey, surface);
      // The grid is the SELECTED style's state rows, never every style's rows:
      // the style axis selects the set (BUG-003).
      model.tiles = this.tilesForStyle(slot.group, style).map(({ state, variant, hasRow }) => {
        const row = hasRow ? group.variants[variant] : undefined;
        const template = this.templateForState(slot.group, state, variant, surface, activeStyle);
        const art = this.renderState(slot.group, state, variant, surface, activeStyle);
        return {
          variant,
          state,
          art,
          ringed: variant === liveVariant,
          staged: Boolean(
            this.imported[slot.group]?.[variant] ??
              this.stagedTokens[slot.group]?.[variant] ??
              this.stagedStyleArt[slot.group]?.[style]?.[state],
          ),
          hasRow: row !== undefined,
          inert: true,
          tokens: tokenList(template),
          inspect: {
            template: row
              ? `icons/templates/${row.template}`
              : `icons/templates/${slot.group}/${style}/${state}.svg`,
            artifact: row ? row.output : `${slot.group}-${style}-${state}.svg`,
            inkRole: contract.role,
            ink: this.inkFor(surface),
          },
        };
      });
      model.addTile = { label: "import SVG" };
      const stateEntries = Object.entries(group.states);
      model.stateMap = (
        stateEntries.length > 0
          ? stateEntries
          : Object.values(group.variants).map((row) => [row.state, row.name] as [string, string])
      ).map(([stateKey, variant]) => ({ stateKey, variant }));
      model.note = POPOVER_NOTE;
    } else if (this.mode === "import0") {
      model.importStep = {
        searchLabel: "Search the corpus first (duplicates are stopped at the door)",
        placeholder: "try: mail, thunder, power, signal...",
        hint: `type to search ${Object.keys(this.groups).length} groups`,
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
        variant: this.variantFor(slot.group, slot.stateKey, surface) ?? "",
        surface,
        style: slotStyle,
      };
      model.tokens = {
        group: target.group,
        variant: target.variant,
        style: target.style,
        fields: this.tokenFields(target.group, target.variant, target.surface, target.style),
        preview: this.render(target.group, target.variant, target.surface),
        note: TOKEN_NOTE,
        add: {
          label: "Add a placeholder to this art",
          targets: this.placeholderTargets(target.group, target.variant),
          tokenHint: "COLOR_HIGHLIGHT",
          note: ADD_PLACEHOLDER_NOTE,
          opacityBlocked: OPACITY_BLOCKED,
        },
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
    const options = [...PIN_ROLES];
    if (pinned !== "" && !options.includes(pinned)) options.push(pinned);
    return { token, family: "color", value: pinned, options };
  }

  tokenFields(groupName: string, variant: string, surface: Surface, style?: string): TokenField[] {
    const template = this.artFor(groupName, variant, surface, style);
    const pins = this.stagedTokens[groupName]?.[variant] ?? this.savedTokens[groupName]?.[variant] ?? {};
    const row = this.groups[groupName]?.variants[variant];
    const groupPins = this.groups[groupName]?.groupPins ?? {};
    return tokenList(template).map((token) => {
      const pinned = pins[token] ?? "";
      if (tokenFamily(token) === "opacity") {
        return this.fieldFor(token, pinned, row?.params[token] ?? groupPins[token] ?? "1");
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
    this.tokenTarget = {
      group: slot.group,
      variant,
      surface: slot.surface,
      style: this.styleOf(slot.group, slot.surface),
    };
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
    const isSurfaceStyle = op.kind === "surfaceStyle" || op.kind === "surfaceStyleUnset";
    this.stagedOps = this.stagedOps.filter((existing) => {
      // A surface has at most one pending selection: picking again (or `use
      // default`) replaces the earlier op rather than stacking set + unset.
      if (isSurfaceStyle) {
        const existingSurfaceStyle =
          existing.kind === "surfaceStyle" || existing.kind === "surfaceStyleUnset";
        if (existingSurfaceStyle && existing.group === op.group && existing.surface === op.surface) {
          return false;
        }
      }
      return !(
        existing.kind === op.kind &&
        existing.group === op.group &&
        existing.variant === op.variant &&
        existing.style === op.style &&
        existing.surface === op.surface
      );
    });
    this.stagedOps.push(op);
  }

  /**
   * Stage a surface's style selection as `surface_styles[surface] = style`
   * (itr v0.5.0 `manifest set-surface-style`). The slot's surface decides;
   * `surface` omitted means the group's default surface. Selecting the style
   * the surface already resolves is a no-op - there is no row to write. A style
   * created in this session is selectable too: the plan writes `add-style`
   * before this instruction, so create + pick + save is valid.
   */
  applyStyle(groupName: string, style: string, surface?: Surface): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    const target = surface ?? group.surface;
    if (!this.stylesOf(groupName).includes(style)) return false;
    if (!group.serves.includes(target)) return false;
    if (this.styleOf(groupName, target) === style) return true;
    this.stagedSurfaceStyles[groupName] ??= {};
    this.stagedSurfaceStyles[groupName][target] = style;
    const notes = this.stagedStyles[groupName]?.[style] ? " (declared by this save)" : "";
    this.pushOp({
      kind: "surfaceStyle",
      group: groupName,
      surface: target,
      style,
      sentence: `${groupName} - ${target} renders style ${style}${notes}`,
      yaml:
        `${groupName}:\n  surface_styles:\n    ${target}: ${style}` +
        `   # itr manifest set-surface-style --surface ${target} --style ${style}`,
    });
    return true;
  }

  /**
   * Return a surface to the group's default (`styles[0]`): stage
   * `manifest set-surface-style --unset`, which removes the entry. An absent
   * entry is the server default, so no style name is written.
   */
  useDefaultStyle(groupName: string, surface?: Surface): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    const target = surface ?? group.surface;
    if (!group.serves.includes(target)) return false;
    if (this.willDeclareStyles(groupName).length === 0) return false;
    if (!this.hasSurfaceStyle(groupName, target)) return false;
    this.stagedSurfaceStyles[groupName] ??= {};
    this.stagedSurfaceStyles[groupName][target] = null;
    const fallback = stylesOf(group)[0];
    this.pushOp({
      kind: "surfaceStyleUnset",
      group: groupName,
      surface: target,
      sentence: `${groupName} - ${target} back to the default style (${fallback})`,
      yaml:
        `${groupName}:\n  surface_styles:\n    # ${target}: removed - falls back to styles[0] = ${fallback}` +
        `   # itr manifest set-surface-style --surface ${target} --unset`,
    });
    return true;
  }

  /** Guarded delete: art mapped by a state is fixed resolution data. */
  deleteVariant(groupName: string, variant: string): { ok: boolean; reason?: string } {
    const group = this.groups[groupName];
    if (!group) return { ok: false, reason: "unknown group" };
    if (group.variants[variant] === undefined && this.imported[groupName]?.[variant] === undefined) {
      return { ok: false, reason: `cannot delete - ${groupName} has no variant ${variant}` };
    }
    const mapped = Object.entries(group.states)
      .filter(([, name]) => name === variant)
      .map(([key]) => key);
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
      yaml: `${groupName}:\n  # itr manifest delete-variant --group ${groupName} --variant ${variant}`,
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
    this.pushTokensOp(groupName, variant);
    this.mode = "tiles";
    return true;
  }

  // -- add a placeholder to existing art -----------------------------------

  /** The shapes an "add placeholder" action can target in this row's art. */
  placeholderTargets(groupName: string, variant: string): PlaceholderTarget[] {
    const row = this.groups[groupName]?.variants[variant];
    if (!row) return [];
    return extractShapes(row.svg).map((shape) => ({
      id: shape.id,
      tag: shape.tag,
      paintAttr: shape.paintAttr,
      value: shape.placeholder !== null ? `{{${shape.placeholder}}}` : (shape.literal ?? ""),
      placeholder: shape.placeholder,
    }));
  }

  /**
   * Insert a token into an existing template row and pin it to a role.
   *
   * D5: the template file is the art, so the save plan carries a
   * `template set-placeholder` step per chosen shape BEFORE the mapping pin.
   * The in-memory bytes are updated now so the tile/token preview is save truth.
   *
   * `shapeId === null` means the whole art: every shape that paints something
   * (a shape whose fill and stroke are both `none` is skipped). OPACITY_* is a
   * blocking itr-verb gap, not a silent no-op.
   */
  addPlaceholder(args: AddPlaceholderArgs): AddPlaceholderResult {
    const group = this.groups[args.group];
    const row = group?.variants[args.variant];
    if (!group || !row) {
      return { ok: false, reason: `unknown row ${args.group}/${args.variant}` };
    }
    const token = String(args.token ?? "").trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]*$/.test(token) || !/^(COLOR|OPACITY)_/.test(token)) {
      return { ok: false, reason: "token must be COLOR_* or OPACITY_* (A-Z, 0-9, _)" };
    }
    if (token.startsWith("OPACITY_")) {
      return { ok: false, blocked: true, reason: OPACITY_BLOCKED };
    }
    const role = String(args.role ?? "").trim();
    if (role !== "" && !/^[a-z][a-z0-9_]*$/.test(role)) {
      return { ok: false, reason: `'${role}' is not a palette role name` };
    }
    const shapes = extractShapes(row.svg);
    const chosen =
      args.shapeId === null
        ? shapes.filter((shape) => shape.literal !== "none" || shape.placeholder !== null)
        : shapes.filter((shape) => shape.id === args.shapeId);
    if (chosen.length === 0) {
      return { ok: false, reason: "no shape to insert the token into" };
    }
    let tpl = row.svg;
    const shapeIds: number[] = [];
    for (const shape of chosen) {
      const next = withPaintPlaceholder(tpl, shape.id, token);
      if (next === null) continue;
      tpl = next;
      shapeIds.push(shape.id);
    }
    if (shapeIds.length === 0) {
      return { ok: false, reason: "the chosen shape has no paint attribute" };
    }
    this.stagedPlaceholders[args.group] ??= {};
    this.stagedPlaceholders[args.group][args.variant] = {
      token,
      shapeIds,
      templateRel: row.template,
      tpl,
    };
    this.pushOp({
      kind: "placeholder",
      group: args.group,
      variant: args.variant,
      sentence:
        `${args.group} - inserted {{${token}}} at ` +
        `${shapeIds.length === 1 ? `shape ${shapeIds[0]}` : `${shapeIds.length} shapes`}`,
      yaml:
        `# ${row.template}\n` +
        shapeIds
          .map(
            (id) =>
              `# itr template set-placeholder ${row.template} --shape ${id} --name ${token}`,
          )
          .join("\n"),
    });
    if (role !== "") {
      this.stagedTokens[args.group] ??= {};
      this.stagedTokens[args.group][args.variant] ??= {};
      this.stagedTokens[args.group][args.variant][token] = role;
      this.pushTokensOp(args.group, args.variant);
    }
    return { ok: true, shapeIds };
  }

  /** Stage the current per-variant pin map as one drawer row (no mode change). */
  private pushTokensOp(groupName: string, variant: string): void {
    const active = Object.entries(this.stagedTokens[groupName]?.[variant] ?? {});
    const row =
      `- { name: ${variant}` +
      (active.length
        ? `, color_mappings: { ${active.map(([t, v]) => `${t}: ${v}`).join(", ")} }`
        : "") +
      " }";
    this.pushOp({
      kind: "tokens",
      group: groupName,
      variant,
      sentence: `${groupName} - ${variant} placeholders ${
        active.length ? `pinned: ${active.map(([t, v]) => `${t} -> ${v}`).join(", ")}` : "cleared (back to computed)"
      }`,
      yaml: `${groupName}:\n  variants:\n    ${row}   # itr mapping set --variant`,
    });
  }

  /** Create a style (name only), then load one SVG per state. */
  createStyle(groupName: string, name: string): boolean {
    const group = this.groups[groupName];
    const trimmed = String(name ?? "").trim();
    if (!group || trimmed === "") return false;
    if (!STYLE_NAME.test(trimmed)) return false;
    if (this.stylesOf(groupName).includes(trimmed)) return false;
    this.stagedStyles[groupName] ??= {};
    this.stagedStyles[groupName][trimmed] = true;
    this.pushOp({
      kind: "newStyle",
      group: groupName,
      style: trimmed,
      sentence: `${groupName} - new style ${trimmed} (a named set of art - load one SVG per state)`,
      yaml: `${groupName}:\n  styles: [${[...new Set(this.stylesOf(groupName))].join(", ")}]`,
    });
    return true;
  }

  /** Load one SVG per state into a style (staged row, written on save). */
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
    const declared = group.styles.includes(style) || group.shell === true;
    if (!staged && !declared) return false;
    const template = env?.COLOR_FOREGROUND === "COLOR_FOREGROUND" ? tokenizeForeground(rawSvg) : rawSvg;
    const state = this.stateOf(groupName, variant);
    this.stagedStyleArt[groupName] ??= {};
    this.stagedStyleArt[groupName][style] ??= {};
    this.stagedStyleArt[groupName][style][state] = { tpl: template, env: { ...(env ?? {}) } };
    const opaque = declaresStyles(group) || staged;
    const rowName = opaque ? `${state}-${style}` : state;
    this.pushOp({
      kind: "styleArt",
      group: groupName,
      style,
      variant: rowName,
      sentence: `${groupName} - loaded ${state} art into style ${style}`,
      yaml:
        `${groupName}:\n` +
        (opaque ? `  styles: [${[...new Set(this.stylesOf(groupName))].join(", ")}]\n` : "") +
        `  variants:\n    - { name: ${rowName}, state: ${state}` +
        (opaque ? `, style: ${style}` : "") +
        `, template: ${groupName}/${style}/${state}.svg, output: ${groupName}-${style}-${state}.svg }`,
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
    const params = rowMappings(env ?? {});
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
        `${groupName}:\n  variants:\n    - { name: ${name}, state: ${name}, template: ${groupName}/${name}.svg,` +
        ` output: ${groupName}-${name}.svg${
          Object.keys(params).length ? `, color_mappings: { ${Object.entries(params)
            .map(([token, value]) => `${token}: ${value}`)
            .join(", ")} }` : ""
        } }`,
    });
    this.mode = "tiles";
    return true;
  }

  /** Create a category row: name + surface + serves. */
  createGroup(name: string, surface: Surface, serves: ReadonlyArray<Surface>): boolean {
    const trimmed = String(name ?? "").trim();
    if (trimmed === "" || !GROUP_NAME.test(trimmed)) return false;
    if (this.groups[trimmed]) return false;
    const resolved = serves.length > 0 ? [...serves] : [surface];
    this.newGroups[trimmed] = { surface, serves: resolved };
    this.groups[trimmed] = {
      group: trimmed,
      surface,
      serves: resolved,
      styles: [],
      surfaceStyles: {},
      states: {},
      cells: {},
      variants: {},
      groupPins: {},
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

  /** Reuse-before-introduce search over the loaded corpus. */
  searchCorpus(query: string): ReuseHit[] {
    const needle = query.trim().toLowerCase();
    if (needle === "") return [];
    return Object.values(this.groups)
      .filter((group) => group.group.toLowerCase().includes(needle))
      .map((group) => ({ group: group.group, description: this.describe(group) }));
  }

  private describe(group: GroupDef): string {
    const rows = Object.keys(group.variants).length;
    const states = Object.keys(group.states).length;
    const styles = group.styles.length > 0 ? `${group.styles.length} styles` : "one style";
    return states > 0 ? `${rows} variants / ${states} states / ${styles}` : `${rows} variants / ${styles}`;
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
    this.stagedSurfaceStyles = {};
    this.stagedPlaceholders = {};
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

  /**
   * Where a (state, style) art load lands: the existing row when the cell is
   * already drawn (template rewrite only), else a new `<state>-<style>` row.
   */
  private styleArtTarget(
    groupName: string,
    style: string,
    state: string,
  ): { rowName: string; style?: string; templateRel: string; outputRel: string; existing: boolean } {
    const group = this.groups[groupName];
    const declared = this.willDeclareStyles(groupName);
    const existingName = group ? (group.cells[state]?.[style] ?? group.cells[state]?.[stylesOf(group)[0]]) : undefined;
    const existing = group?.variants[`${state}-${style}`] ?? (existingName ? group?.variants[existingName] : undefined);
    if (existing && existing.style === style) {
      return {
        rowName: existing.name,
        style: existing.style,
        templateRel: existing.template,
        outputRel: existing.output,
        existing: true,
      };
    }
    const rowName = declared.length > 0 ? `${state}-${style}` : state;
    return {
      rowName,
      style: declared.length > 0 ? style : undefined,
      templateRel: `${groupName}/${style}/${state}.svg`,
      outputRel: `${groupName}-${style}-${state}.svg`,
      existing: false,
    };
  }

  /** The styles a group will declare once this save lands. */
  private willDeclareStyles(groupName: string): string[] {
    const group = this.groups[groupName];
    if (!group) return [];
    return [...new Set([...group.styles, ...Object.keys(this.stagedStyles[groupName] ?? {})])];
  }

  /**
   * The typed write plan, in an order that is valid at every step:
   * category rows, style axes, template files, variant rows, pins, deletes.
   */
  writeInstructions(): WriteInstruction[] {
    const writes: WriteInstruction[] = [];

    for (const [group, spec] of Object.entries(this.newGroups)) {
      writes.push({ kind: "group", group, surface: spec.surface, serves: [...spec.serves] });
    }

    for (const [group, styles] of Object.entries(this.stagedStyles)) {
      for (const style of Object.keys(styles)) writes.push({ kind: "style", group, style });
    }

    // `surface_styles` needs the style declared first, so it follows the style
    // axis and precedes every template/variant row.
    for (const [group, surfaces] of Object.entries(this.stagedSurfaceStyles)) {
      for (const [surface, style] of Object.entries(surfaces)) {
        const resolved = surface as Surface;
        if (style === null) writes.push({ kind: "surfaceStyleUnset", group, surface: resolved });
        else writes.push({ kind: "surfaceStyle", group, surface: resolved, style });
      }
    }

    for (const [groupName, styles] of Object.entries(this.stagedStyleArt)) {
      for (const [style, art] of Object.entries(styles)) {
        for (const [state, loaded] of Object.entries(art)) {
          const target = this.styleArtTarget(groupName, style, state);
          writes.push({ kind: "template", group: groupName, templateRel: target.templateRel, svg: loaded.tpl });
          // Re-loading art into an existing row rewrites that row's template
          // only; a new (state, style) cell needs the add-variant row.
          if (target.existing) continue;
          writes.push({
            kind: "variant",
            group: groupName,
            variant: target.rowName,
            state,
            style: target.style,
            templateRel: target.templateRel,
            outputRel: target.outputRel,
            mappings: rowMappings(loaded.env),
          });
        }
      }
    }

    for (const [groupName, variants] of Object.entries(this.imported)) {
      const declared = this.willDeclareStyles(groupName);
      const style = declared.length > 0 ? this.styleOf(groupName) : undefined;
      for (const [variant, art] of Object.entries(variants)) {
        const templateRel = `${groupName}/${variant}.svg`;
        writes.push({ kind: "template", group: groupName, templateRel, svg: art.tpl });
        writes.push({
          kind: "variant",
          group: groupName,
          variant,
          state: variant,
          style,
          templateRel,
          outputRel: `${groupName}-${variant}.svg`,
          mappings: rowMappings(art.env),
        });
      }
    }

    for (const [groupName, variants] of Object.entries(this.stagedPlaceholders)) {
      for (const [variant, spec] of Object.entries(variants)) {
        writes.push({
          kind: "placeholder",
          group: groupName,
          variant,
          templateRel: spec.templateRel,
          shapeIds: [...spec.shapeIds],
          token: spec.token,
        });
      }
    }

    for (const [groupName, variants] of Object.entries(this.stagedTokens)) {
      for (const [variant, pins] of Object.entries(variants)) {
        for (const [token, value] of Object.entries(pins)) {
          if (value !== "") writes.push({ kind: "pin", group: groupName, variant, token, value });
        }
      }
    }

    for (const op of this.stagedOps) {
      if (op.kind === "delete" && op.variant !== undefined) {
        writes.push({ kind: "delete", group: op.group, variant: op.variant });
      }
    }
    return writes;
  }

  /** Promote staged rows to the model's saved state (post-write). */
  private commit(): void {
    for (const [groupName, styles] of Object.entries(this.stagedStyles)) {
      const group = this.groups[groupName];
      if (!group) continue;
      for (const style of Object.keys(styles)) {
        if (!group.styles.includes(style)) group.styles.push(style);
      }
    }
    for (const [groupName, surfaces] of Object.entries(this.stagedSurfaceStyles)) {
      const group = this.groups[groupName];
      if (!group) continue;
      for (const [surface, style] of Object.entries(surfaces)) {
        if (style === null) delete group.surfaceStyles[surface];
        else group.surfaceStyles[surface] = style;
      }
    }
    for (const [groupName, styles] of Object.entries(this.stagedStyleArt)) {
      this.savedStyleArt[groupName] ??= {};
      const group = this.groups[groupName];
      for (const [style, art] of Object.entries(styles)) {
        this.savedStyleArt[groupName][style] ??= {};
        for (const [state, loaded] of Object.entries(art)) {
          this.savedStyleArt[groupName][style][state] = loaded;
          if (!group) continue;
          const target = this.styleArtTarget(groupName, style, state);
          if (target.existing) {
            const row = group.variants[target.rowName];
            if (row) row.svg = loaded.tpl;
            group.cells[state] ??= {};
            group.cells[state][style] = target.rowName;
            continue;
          }
          group.variants[target.rowName] = {
            name: target.rowName,
            state,
            style,
            template: target.templateRel,
            output: target.outputRel,
            svg: loaded.tpl,
            pins: {},
            params: {},
          };
          group.cells[state] ??= {};
          group.cells[state][style] = target.rowName;
        }
      }
    }
    for (const [groupName, variants] of Object.entries(this.imported)) {
      const group = this.groups[groupName];
      if (!group) continue;
      const style = group.styles.length > 0 ? this.styleOf(groupName) : IMPLICIT_STYLE;
      for (const [variant, art] of Object.entries(variants)) {
        group.variants[variant] = {
          name: variant,
          state: variant,
          style,
          template: `${groupName}/${variant}.svg`,
          output: `${groupName}-${variant}.svg`,
          svg: art.tpl,
          pins: {},
          params: {},
        };
        group.cells[variant] ??= {};
        group.cells[variant][style] = variant;
        group.states[variant] = variant;
      }
    }
    for (const [groupName, variants] of Object.entries(this.stagedPlaceholders)) {
      const group = this.groups[groupName];
      if (!group) continue;
      for (const [variant, spec] of Object.entries(variants)) {
        const row = group.variants[variant];
        if (!row) continue;
        row.svg = spec.tpl;
      }
    }
    for (const [groupName, variants] of Object.entries(this.stagedTokens)) {
      this.savedTokens[groupName] ??= {};
      for (const [variant, pins] of Object.entries(variants)) {
        this.savedTokens[groupName][variant] = { ...pins };
      }
    }
    for (const op of this.stagedOps) {
      if (op.kind !== "delete" || op.variant === undefined) continue;
      const group = this.groups[op.group];
      if (!group) continue;
      delete group.variants[op.variant];
      for (const [state, cell] of Object.entries(group.cells)) {
        for (const [style, name] of Object.entries(cell)) {
          if (name === op.variant) delete cell[style];
        }
        if (Object.keys(cell).length === 0) delete group.cells[state];
      }
      delete group.states[op.variant];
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
    this.stagedSurfaceStyles = {};
    this.stagedPlaceholders = {};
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

export { EMPTY_CORPUS, artFromShow, buildCorpus };
export type { Corpus, GroupDef } from "./corpus.ts";
export type { Palette, PaletteRole };
