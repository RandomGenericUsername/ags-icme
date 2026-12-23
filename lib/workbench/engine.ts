// The workbench engine: slot truth, the selected-icon manager, import, staging and the
// save pipeline. Pure and framework-free so plain node runs it; the GTK view
// (`ui/workbench/`) only renders the models this file returns and calls these
// methods for user actions.
//
// Invariants (REQ-149 design §4-§5, inventory/import/staging specs):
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
import {
  extractShapes,
  isWellFormedSvg,
  OPACITY_ATTRS,
  withOpacityPlaceholder,
  withPaintPlaceholder,
  type OpacityAttr,
} from "../svg.ts";
import {
  FALLBACK_PALETTE,
  SURFACES,
  TOKEN_ROLES,
  emptyTemplate,
  tokenRoleOptions,
  type Palette,
  type PaletteRole,
  type SurfaceContract,
  type TokenRoleOption,
} from "./art.ts";
import {
  EMPTY_CORPUS,
  IMPLICIT_STYLE,
  artFromShow,
  buildCorpus,
  declaresStyles,
  rowForState,
  categoryForSurface,
  styleForCategory,
  styleForSurface,
  stylesOf,
  variantsOf,
  type Corpus,
  type GroupDef,
} from "./corpus.ts";
import { analyzeFiles, EMPTY_PROPOSAL, type ArtProposal } from "./import.ts";
import {
  SAVE_PROMOTION_NOTE,
  STYLE_RULE_NO_FALLBACK,
  reviewChangesLabel,
  surfaceStyleActionLabel,
} from "./copy.ts";
import {
  CHROME,
  deriveSlots,
  type CallSite,
  type Slot,
  type Surface,
} from "./layout.ts";
import { hasUnresolvedToken, tokenizeForeground } from "./serialize.ts";
import {
  changedSince,
  isContained,
  isSafeTemplateRel,
  isValidName,
  NAME_RE,
  OUTPUT_RE,
  resolveTemplateTarget,
  snapshotMtimes,
  type MtimeSnapshot,
  type TemplateOwner,
} from "./save-plan.ts";

export type OpKind =
  | "import"
  | "newGroup"
  | "newStyle"
  | "styleArt"
  | "tokens"
  | "groupPin"
  | "stylePin"
  | "pinUnset"
  | "groupPinUnset"
  | "stylePinUnset"
  | "placeholder"
  | "style"
  | "surfaceStyle"
  | "surfaceStyleUnset"
  | "defaultStyle"
  | "categoryStyle"
  | "categoryStyleUnset"
  | "substitution"
  | "substitutionUnset"
  | "delete";

/**
 * How far one placeholder edit reaches (REQ-026, REQ-029). `style` is a real
 * persisted `style_mappings[<style>]` layer (not a bulk of variant pins).
 */
export type PinScope = "drawing" | "style" | "group";

/** One token edit from the placeholder editor: the value and its chosen scope. */
export interface TokenEdit {
  value: string;
  scope: PinScope;
}

export interface StagedOp {
  kind: OpKind;
  group: string;
  variant?: string;
  style?: string;
  /** The surface a `surfaceStyle` / `surfaceStyleUnset` op targets. */
  surface?: Surface;
  /** The consumer category a `categoryStyle*` op targets (schema_major 3). */
  category?: "bar" | "panel";
  /** The `<state>/<style>` cell a `substitution*` op targets. */
  cell?: string;
  /** The substitution target (a declared style that draws the state). */
  target?: string;
  /** The token a `tokens` / `groupPin` op writes. */
  token?: string;
  /** The value a `groupPin` op writes (the variant map is in `yaml`). */
  value?: string;
  /** One human sentence for the drawer. */
  sentence: string;
  /** The exact `icons.yaml` rows this op writes, as plain YAML text. */
  yaml: string;
}

export interface ImportedArt {
  tpl: string;
  env: Record<string, string>;
}

/** One staged placeholder rewrite (shape ids in a row's template). */
export interface StagedPlaceholder {
  token: string;
  shapeIds: number[];
  templateRel: string;
  tpl: string;
  attr?: OpacityAttr;
  /** Undo record id when a style-apply normalization authored this rewrite. */
  undoId?: string;
  /** The drawer op describing this rewrite (restored when an undo removes a later spec). */
  op?: StagedOp;
}

/** Prior staged pin state for one placeholder token (BUG-011 style undo). */
interface StyleApplyTokenStaging {
  variantSets: Record<string, string>;
  variantUnsets: Record<string, true>;
  groupSet?: string;
  groupUnset: boolean;
  styleSets: Record<string, string>;
  styleUnsets: Record<string, true>;
  pinScope?: PinScope;
}

/** A variant pin a style apply deleted, with the staging it replaced. */
interface StyleApplyRemovedPin {
  variant: string;
  token: string;
  stagedSet?: string;
  stagedUnset: boolean;
}

/** One affected row's prior per-shape attribute state (evidence + audit). */
interface StyleApplyUndoRow {
  variant: string;
  templateRel: string;
  shapes: Array<{ shapeId: number; attr: string; priorRaw: string | null }>;
}

/** The targeted inverse of one style-scope apply, keyed group|style|token. */
interface StyleApplyUndo {
  id: string;
  group: string;
  style: string;
  token: string;
  /** Effective style pin value before the first apply (null = no rule). */
  stylePinBefore: string | null;
  tokenStaging: StyleApplyTokenStaging;
  removedPins: StyleApplyRemovedPin[];
  rows: Record<string, StyleApplyUndoRow>;
}

/** Result of removing one style rule (BUG-011). */
export interface StylePinRemoveResult {
  ok: boolean;
  reason?: string;
  /** True when an in-session style-apply undo record restored prior colors. */
  restored?: boolean;
}

/**
 * A snapshot of the staging a single immediate apply can touch (REQ-031).
 * Revert restores this verbatim so the write plan equals the pre-apply plan
 * with no orphan pins, template rewrites or staged ops.
 */
export interface WorkbenchStagingSnapshot {
  stagedOps: StagedOp[];
  stagedTokens: PinStore;
  stagedGroupTokens: Record<string, Record<string, string>>;
  stagedStyleTokens: Record<string, Record<string, Record<string, string>>>;
  stagedTokenUnsets: Record<string, Record<string, Record<string, true>>>;
  stagedGroupTokenUnsets: Record<string, Record<string, true>>;
  stagedStyleTokenUnsets: Record<string, Record<string, Record<string, true>>>;
  stagedPinScopes: Record<string, Record<string, PinScope>>;
  stagedPlaceholders: Record<string, Record<string, StagedPlaceholder[]>>;
}

function cloneStaging<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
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
  | { kind: "defaultStyle"; group: string; style: string }
  | { kind: "categoryStyle"; group: string; category: "bar" | "panel"; style: string }
  | { kind: "categoryStyleUnset"; group: string; category: "bar" | "panel" }
  | { kind: "substitution"; group: string; cell: string; target: string }
  | { kind: "substitutionUnset"; group: string; cell: string }
  | {
      kind: "template";
      group: string;
      /** The row that owns this write (for the shared-template guard). */
      variant?: string;
      templateRel: string;
      svg: string;
    }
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
  | { kind: "groupPin"; group: string; token: string; value: string }
  /** Persist one `style_mappings[style][token]` rule (itr v0.7.5 `--style`). */
  | { kind: "stylePin"; group: string; style: string; token: string; value: string }
  /** Remove a variant override; the style/group pin (or computed ink) wins again. */
  | { kind: "pinUnset"; group: string; variant: string; token: string }
  /** Remove the group `color_mappings` entry (every style and state). */
  | { kind: "groupPinUnset"; group: string; token: string }
  /** Remove one `style_mappings[style][token]` rule (falls back down the chain). */
  | { kind: "stylePinUnset"; group: string; style: string; token: string }
  | {
      kind: "placeholder";
      group: string;
      variant: string;
      templateRel: string;
      shapeIds: number[];
      token: string;
      /** The opacity attribute (itr v0.6.0); omitted for a COLOR_* paint. */
      attr?: OpacityAttr;
    }
  | { kind: "delete"; group: string; variant: string };

export interface SavePlan {
  ops: StagedOp[];
  writes: WriteInstruction[];
}

/** One completed write step, named for the partial-failure report. */
export interface SaveStep {
  index: number;
  kind: WriteInstruction["kind"];
  label: string;
}

/** What the GJS executor reports back (mirroring is best-effort). */
export interface SaveReport {
  /** Non-fatal problems (a best-effort mirror that did not land). */
  warnings?: string[];
}

/** The write seam: GJS implementation in `save-gio.ts`; tests inject a fake. */
export interface SaveWriter {
  /**
   * Apply the plan in order. `onStep` fires after each successfully applied
   * write, so the engine can report exactly what landed on a later refusal.
   */
  apply(plan: SavePlan, onStep?: (step: SaveStep) => void): Promise<SaveReport | void>;
}

export interface SaveResult {
  ok: boolean;
  /** writing -> saved -> regenerating -> refreshed */
  pipeline: string[];
  error?: string;
  /** Write steps that completed before a refusal (safe-retry bookkeeping). */
  applied?: string[];
  /** Non-fatal notices (spine warning, mirror failure). */
  warnings?: string[];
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
  /** Optional palette role to pin the new COLOR_* token to. */
  role?: string;
  /** The opacity attribute for an OPACITY_* token (default `fill-opacity`). */
  attr?: OpacityAttr;
  /** The numeric OPACITY_* value to pin (default `1`). */
  value?: string;
  /** False = insert/replace the template token without touching its pin. */
  pin?: boolean;
  /** `style` normalizes every drawing in the style and writes one style rule. */
  scope?: "drawing" | "style";
  /** The style for a style-scope edit (default: the target row's style). */
  style?: string;
}

export interface AddPlaceholderResult {
  ok: boolean;
  /** Present when the token was inserted: the shapes it touched. */
  shapeIds?: number[];
  /** Style scope: how many drawings were rewritten and how many SVG writes. */
  drawings?: number;
  svgWrites?: number;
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

export const PROMOTION_NOTE = SAVE_PROMOTION_NOTE;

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
// Manager models (the selected icon pane)
// ---------------------------------------------------------------------------

export type ManagerMode = "tiles" | "import0" | "drop" | "name" | "newgroup" | "newstyle" | "tokens";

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

/** The group inspector's "use this style on this surface" action (REQ-023). */
export interface SurfaceStyleAction {
  group: string;
  surface: Surface;
  style: string;
  /** The style this surface draws now (staged choices included). */
  current: string;
  /** The group's fallback style (`styles[0]`). */
  defaultStyle: string;
  /** False when the surface already draws the selected style. */
  available: boolean;
  /** True when a pending surface_styles row selects this style here. */
  staged: boolean;
  /** The plain action label, for example "Use badge on wallpaper". */
  label: string;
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
  /** COLOR_* role choices derived from the skin palette; absent for OPACITY_*. */
  roleOptions?: readonly TokenRoleOption[];
  /** Import-only token targets (a token name, not a palette role). */
  options?: readonly string[];
  /** Where the effective value comes from (the inspector's origin column). */
  origin?:
    | "group default"
    | "style pin"
    | "variant pin"
    | "group pin (staged)"
    | "style pin (staged)"
    | "staged"
    | "computed";
  /** The last chosen scope for this token (unsaved scope selection is UI state). */
  scope?: PinScope;
  /** COLOR_FOREGROUND/COLOR_JOIN are surface-owned: no pin control. */
  surfaceOwned?: boolean;
}

export interface ReuseHit {
  group: string;
  description: string;
}

export interface ManagerModel {
  mode: ManagerMode;
  width: number;
  slotId: string;
  /** The library drawing this manager edits, when opened from the library. */
  library?: { group: string; state: string; style: string; surface: Surface };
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
      /** The OPACITY_* names the form offers (itr v0.6.0 can author them). */
      opacityTokens: readonly string[];
      /** The attributes an OPACITY_* token can be written to. */
      opacityAttrs: readonly OpacityAttr[];
      /** The numeric OPACITY_* value filled in by default. */
      opacityDefault: string;
    };
  };
}

export interface FooterModel {
  staged: number;
  text: string;
  saveEnabled: boolean;
  discardEnabled: boolean;
  /** True while ops are pending: the Save button carries a visible emphasis. */
  saveStaged: boolean;
  /** The review-changes label, with the pending count when there is one. */
  reviewLabel: string;
}

export interface DrawerModel {
  sentences: StagedOp[];
  yaml: string;
  promotionNote: string;
}

export interface WorkbenchOptions {
  palette?: Palette;
  /** Declared corpus roles (`vocabulary.json` `roles`); marks non-skin roles. */
  roleVocabulary?: readonly string[];
  layout?: ReadonlyArray<CallSite>;
  /** The authoring checkout's corpus (`buildCorpus`); absent = nothing resolves. */
  corpus?: Corpus;
  /** Notified around a save so the appearance refresh can defer. */
  onBusy?: (busy: boolean) => void;
  /** mtime reader (GJS supplies `mtimeOf`); absent disables the save guard. */
  mtimeOf?: (path: string) => number | null;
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
const MANAGER_NOTE =
  "A state means what it says - the map is fixed, not a design choice. " +
  "Change how the family draws via the style axis, or bring new art through import.";
const STYLE_NOTE =
  "A style switch picks what THIS surface renders (surface_styles) - state and style are two axes. " +
  "Any declared style is legal on any served surface; save writes the row, use default removes it.";
const TOKEN_NOTE =
  "A pin maps a placeholder to a palette role (the corpus color_mappings). " +
  "Leave it empty and the computed surface ink wins. OPACITY_* take numbers 0..1.";
export const ADD_PLACEHOLDER_NOTE =
  "Add inserts a COLOR_* token into the shape's paint attribute, or an " +
  "OPACITY_* token into the chosen opacity attribute (fill-opacity, " +
  "stroke-opacity or opacity). A color token is pinned to a role; an opacity " +
  "token takes a number from 0 to 1. Save rewrites the template first, then " +
  "the mapping.";
export const OPACITY_TOKENS: readonly string[] = [
  "OPACITY_DIM",
  "OPACITY_SOFT",
  "OPACITY_STRONG",
  "OPACITY_FULL",
];
/** Surface-owned automatic-ink tokens; never mapped to a palette role. */
export const SURFACE_INK_TOKENS: readonly string[] = ["COLOR_FOREGROUND", "COLOR_JOIN"];

export interface ColorTokenMapping {
  token: string;
  value: string;
}

export interface ColorTokenChoice {
  token: string;
  /** True only for a newly generated token whose role pin must be written. */
  pin: boolean;
}

export interface ColorTokenResolverInput {
  /** Palette role, or "" for the automatic surface ink. */
  role: string;
  /** Tokens present in this drawing (with their effective pinned values). */
  fields: ReadonlyArray<Pick<TokenField, "token" | "family" | "value">>;
  /** Existing group/variant color mappings (including staged ones). */
  mappings?: ReadonlyArray<ColorTokenMapping>;
  /** Surface-owned tokens that are never role-mapped (defaults to the ink tokens). */
  reserved?: readonly string[];
}

/**
 * Pick the internal token a color choice writes into a shape, without ever
 * remapping an existing token:
 *   1. reuse a non-reserved token already in this drawing mapped to the role;
 *   2. reuse a non-reserved token already mapped to the role in the corpus/staging;
 *   3. otherwise generate a fresh `COLOR_<ROLE>` (with a numeric suffix on collision)
 *      whose role pin is written once.
 * "" is the automatic surface ink: the reserved `COLOR_FOREGROUND` template
 * token with no mapping write.
 */
export function colorTokenForRole(input: ColorTokenResolverInput): ColorTokenChoice {
  const reserved = input.reserved ?? SURFACE_INK_TOKENS;
  const role = String(input.role ?? "").trim();
  if (role === "") return { token: "COLOR_FOREGROUND", pin: false };
  const existingField = input.fields.find(
    (field) =>
      field.family === "color" &&
      field.token !== "" &&
      !reserved.includes(field.token) &&
      field.value === role,
  );
  if (existingField !== undefined) return { token: existingField.token, pin: false };
  const existingMapping = (input.mappings ?? []).find(
    (mapping) =>
      mapping.token.startsWith("COLOR_") &&
      !reserved.includes(mapping.token) &&
      mapping.value === role,
  );
  if (existingMapping !== undefined) return { token: existingMapping.token, pin: false };
  const used = new Set<string>(reserved);
  for (const field of input.fields) used.add(field.token);
  for (const mapping of input.mappings ?? []) used.add(mapping.token);
  const rolePart =
    role
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "") || "ROLE";
  const base = `COLOR_${rolePart}`;
  let token = base;
  let suffix = 2;
  while (used.has(token)) {
    token = `${base}_${suffix}`;
    suffix += 1;
  }
  return { token, pin: true };
}

export interface OpacityTokenInput {
  attr: string;
  /** The targeted shape id, or null for the whole drawing. */
  shapeId: number | null;
  /** Template/mapping token names already in use (collision guard). */
  used?: Iterable<string>;
}

/** Generate a unique hidden `OPACITY_<ATTR>_<SHAPEID|ALL>` token name. */
export function opacityTokenForAttr(input: OpacityTokenInput): string {
  const attrPart =
    String(input.attr ?? "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "ATTR";
  const suffix = input.shapeId === null ? "ALL" : String(input.shapeId);
  const base = `OPACITY_${attrPart}_${suffix}`;
  const used = new Set<string>(input.used ?? []);
  let token = base;
  let suffixNumber = 2;
  while (used.has(token)) {
    token = `${base}_${suffixNumber}`;
    suffixNumber += 1;
  }
  return token;
}
function elementAttrValue(element: string, name: string): string | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(element);
  return match ? (match[1] ?? match[2] ?? null) : null;
}

function placeholderInValue(raw: string | null): string | null {
  if (raw === null) return null;
  const match = /\{\{(\w+)\}\}/.exec(raw);
  return match ? match[1] : null;
}

function geometrySignature(element: string): string {
  return element
    .replace(/\s+(?:fill|stroke|fill-opacity|stroke-opacity|opacity)\s*=\s*(?:"[^"]*"|'[^']*')/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function sameMappingValue(token: string, left: string, right: string): boolean {
  if (tokenFamily(token) === "opacity") {
    const a = Number(left);
    const b = Number(right);
    return Number.isFinite(a) && Number.isFinite(b) && a === b;
  }
  return String(left) === String(right);
}

function generateColorToken(role: string, used: Set<string>): string {
  const rolePart =
    role
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "") || "ROLE";
  const base = `COLOR_${rolePart}`;
  let token = base;
  let suffix = 2;
  while (used.has(token)) {
    token = `${base}_${suffix}`;
    suffix += 1;
  }
  return token;
}

const STYLE_NAME = NAME_RE;
const GROUP_NAME = NAME_RE;

export class Workbench {
  palette: Palette;
  /** Declared corpus roles; a role here but not in the palette stays visible. */
  roleVocabulary: readonly string[] = [];
  layout: ReadonlyArray<CallSite>;
  slots: readonly Slot[];
  /** The loaded corpus, keyed by group name (staged categories included). */
  groups: Corpus;

  private imported: ImportStore = {};
  private newGroups: Record<string, { surface: Surface; serves: Surface[] }> = {};
  private stagedStyles: Record<string, Record<string, true>> = {};
  private stagedStyleArt: StyleArtStore = {};
  private savedStyleArt: StyleArtStore = {};
  private stagedTokens: PinStore = {};
  private savedTokens: PinStore = {};
  /** Pending group-scope `color_mappings` (no `--variant`, REQ-026). */
  private stagedGroupTokens: Record<string, Record<string, string>> = {};
  /** Pending style-scope `style_mappings[style][token]` (REQ-029). */
  private stagedStyleTokens: Record<string, Record<string, Record<string, string>>> = {};
  /**
   * Pending variant-scope removals (`itr mapping unset --variant`, BUG-007).
   * A token is present only when the CORPUS has a pin to remove; a pin that
   * exists only in staging is cancelled instead (no write).
   */
  private stagedTokenUnsets: Record<string, Record<string, Record<string, true>>> = {};
  /** Pending group-scope removals (`itr mapping unset --icon`, BUG-007). */
  private stagedGroupTokenUnsets: Record<string, Record<string, true>> = {};
  /** Pending style-scope removals (`itr mapping unset --style`, REQ-029). */
  private stagedStyleTokenUnsets: Record<string, Record<string, Record<string, true>>> = {};
  /** The last scope chosen for a token (drives the reloaded selector). */
  private stagedPinScopes: Record<string, Record<string, PinScope>> = {};
  /** Pending `surface_styles[surface]` selections; null = `--unset`. */
  private stagedSurfaceStyles: Record<string, Record<string, string | null>> = {};
  private stagedDefaultStyles: Record<string, string> = {};
  private stagedCategoryStyles: Record<string, Record<string, string | null>> = {};
  private stagedSubstitutions: Record<string, Record<string, string | null>> = {};
  /** Pending token insertions into an existing template (template -> pin). */
  private stagedPlaceholders: Record<string, Record<string, StagedPlaceholder[]>> = {};
  private stagedOps: StagedOp[] = [];
  /** In-session style-apply undo records keyed group|style|token (BUG-011). */
  private styleApplyUndos: Record<string, StyleApplyUndo> = {};
  private styleApplyUndoSeq = 0;
  /** Final paths chosen by the last write plan (copy-on-write aware). */
  private plannedStyleTargets: Record<
    string,
    { rowName: string; style?: string; templateRel: string; outputRel: string; existing: boolean }
  > = {};
  private plannedImportTargets: Record<string, { templateRel: string; outputRel: string }> = {};
  /** Blocked copy-on-write decisions the last plan found (preflight input). */
  private preflightNotes: string[] = [];
  private activeSlotId: string = DEFAULT_SLOT;
  private librarySlot: Slot | null = null;
  private drawing: { group: string; state: string; style: string; surface: Surface } | null = null;
  private mode: ManagerMode = "tiles";
  private importTarget: { group: string; surface: Surface; style?: string } | null = null;
  private proposal: ArtProposal = EMPTY_PROPOSAL;
  private tokenTarget: { group: string; variant: string; surface: Surface; style: string } | null = null;
  private pipeline: string[] = [];
  private busy = false;
  private readonly onBusy?: (busy: boolean) => void;
  private readonly mtimeOf?: (path: string) => number | null;
  /** mtimes captured when the corpus was loaded; null until then. */
  private snapshot: MtimeSnapshot | null = null;

  constructor(options: WorkbenchOptions = {}) {
    this.palette = options.palette ?? { ...FALLBACK_PALETTE };
    this.roleVocabulary = [...(options.roleVocabulary ?? [])];
    // The bar's emitted descriptor is the one call-site list (REQ-014); the
    // engine never invents a demo layout. No descriptor means no slots.
    this.layout = options.layout ?? [];
    this.slots = deriveSlots(this.layout);
    this.groups = options.corpus ?? {};
    this.onBusy = options.onBusy;
    this.mtimeOf = options.mtimeOf;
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

  /**
   * Swap the descriptor-derived layout after a `bar-layout.json` change. The
   * inventory tree is rebuilt by the caller; slot ids stay the address.
   */
  setLayout(layout: ReadonlyArray<CallSite>): void {
    this.layout = layout;
    this.slots = deriveSlots(layout);
  }

  /**
   * Capture the save guard's baseline. Called after the corpus (and therefore
   * the template list) is loaded, so a later save can refuse when icons.yaml
   * or any template changed on disk.
   */
  captureSnapshot(iconsYaml: string, templateRoot: string): void {
    if (this.mtimeOf === undefined) return;
    this.snapshot = snapshotMtimes(iconsYaml, templateRoot, this.templateRels(), this.mtimeOf);
  }

  /** Every template path the loaded corpus references, deduplicated. */
  templateRels(): string[] {
    const rels = new Set<string>();
    for (const group of Object.values(this.groups)) {
      for (const row of Object.values(group.variants)) {
        if (row.template !== "") rels.add(row.template);
      }
    }
    return [...rels];
  }

  /** The paths that changed since the snapshot (empty when unchanged). */
  changedOnDisk(): string[] {
    if (this.snapshot === null || this.mtimeOf === undefined) return [];
    return changedSince(this.snapshot, this.mtimeOf);
  }

  /** True when the corpus has no such group (call sites stay loud). */
  missing(groupName: string): boolean {
    return this.groups[groupName] === undefined;
  }

  // -- palette -------------------------------------------------------------

  setPalette(palette: Palette): void {
    this.palette = { ...palette };
  }

  /** Replace the declared corpus role vocabulary (a reload of vocabulary.json). */
  setRoleVocabulary(roles: readonly string[]): void {
    this.roleVocabulary = [...new Set(roles)];
  }

  /** The pin dropdown: skin roles plus any declared/current role the skin lacks. */
  roleOptions(currentPin = ""): TokenRoleOption[] {
    return tokenRoleOptions(this.palette, currentPin, this.roleVocabulary);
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
    const slot = this.slots.find((entry) => entry.id === slotId);
    if (slot !== undefined) return slot;
    return this.librarySlot?.id === slotId ? this.librarySlot : undefined;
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
    // Staged where-it-draws choices must be visible immediately: category
    // override first (staged wins), then the legacy per-surface map, then the
    // icon's default drawing.
    const category = categoryForSurface(surface);
    const stagedCategory = this.stagedCategoryStyles[groupName];
    const categoryStyle =
      stagedCategory !== undefined && Object.prototype.hasOwnProperty.call(stagedCategory, category)
        ? stagedCategory[category]
        : group.categoryStyles[category];
    if (categoryStyle !== undefined && categoryStyle !== null) return categoryStyle;
    const staged = this.stagedSurfaceStyles[groupName];
    if (staged !== undefined && Object.prototype.hasOwnProperty.call(staged, surface)) {
      return staged[surface] ?? this.defaultStyleOf(groupName);
    }
    if (group.surfaceStyles[surface] !== undefined) return group.surfaceStyles[surface];
    return this.defaultStyleOf(groupName);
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
    if (this.drawing !== null && this.drawing.group === groupName && this.drawing.state === stateKey) {
      return rowForState(group, stateKey, this.drawing.style);
    }
    return rowForState(group, stateKey, this.styleOf(groupName, surface));
  }

  /** The drawing the library opened (null when the pane follows a call site). */
  drawingTarget(): { group: string; state: string; style: string; surface: Surface } | null {
    return this.drawing === null ? null : { ...this.drawing };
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
    const stagedPlaceholders = this.stagedPlaceholders[groupName]?.[variant];
    if (stagedPlaceholders !== undefined && stagedPlaceholders.length > 0) {
      return stagedPlaceholders[stagedPlaceholders.length - 1].tpl;
    }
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
  /** The computed layer: surface ink + the canonical placeholder fallbacks. */
  private baseEnv(surface: Surface): Record<string, string> {
    return {
      ...TOKEN_ROLES,
      COLOR_FOREGROUND: this.surfaceContract(surface).role,
    };
  }

  /**
   * Mapping table for a surface: surface ink + group pins, optionally with a
   * style layer (`style_mappings[style]`, REQ-029). Staged pins/unsets at each
   * layer participate in precedence order.
   */
  envFor(groupName: string, surface: Surface, style?: string): Record<string, string> {
    const base = this.baseEnv(surface);
    const env: Record<string, string> = { ...base };
    const group = this.groups[groupName];
    if (!group) return env;
    const defaultInk = this.surfaceContract(group.surface).role;
    for (const [token, value] of Object.entries(group.groupPins)) {
      if (token === "COLOR_FOREGROUND" && value === defaultInk) continue;
      env[token] = value;
    }
    // A staged whole-group pin is save truth for every variant it reaches
    // (style/variant-level params/pins still win, exactly as they do on disk).
    for (const [token, value] of Object.entries(this.stagedGroupTokens[groupName] ?? {})) {
      if (value !== "") env[token] = String(value);
    }
    // A staged whole-group unset removes the group pin and reveals the
    // computed fallback (never deletes the base surface ink).
    for (const token of Object.keys(this.stagedGroupTokenUnsets[groupName] ?? {})) {
      if (Object.prototype.hasOwnProperty.call(base, token)) env[token] = base[token];
      else delete env[token];
    }
    if (style === undefined) return env;
    const groupEnv = { ...env };
    for (const [token, value] of Object.entries(group.styleMappings?.[style] ?? {})) {
      if (String(value) !== "") env[token] = String(value);
    }
    for (const [token, value] of Object.entries(this.stagedStyleTokens[groupName]?.[style] ?? {})) {
      if (value !== "") env[token] = String(value);
    }
    for (const token of Object.keys(this.stagedStyleTokenUnsets[groupName]?.[style] ?? {})) {
      if (Object.prototype.hasOwnProperty.call(groupEnv, token)) env[token] = groupEnv[token];
      else delete env[token];
    }
    return env;
  }

  /** Full mapping table: surface ink -> group -> style -> row -> staging. */
  envFull(groupName: string, variant: string, surface: Surface): Record<string, string> {
    const group = this.groups[groupName];
    const row = group?.variants[variant];
    const style = row?.style ?? IMPLICIT_STYLE;
    const styleEnv = this.envFor(groupName, surface, style);
    const env: Record<string, string> = { ...styleEnv };
    if (row) {
      for (const [token, value] of Object.entries(row.params)) env[token] = String(value);
      for (const [token, value] of Object.entries(row.pins)) env[token] = String(value);
    }
    // Saved and staged variant pins stack (a staged edit does not hide an
    // earlier save before the corpus is reloaded).
    const pins = {
      ...(this.savedTokens[groupName]?.[variant] ?? {}),
      ...(this.stagedTokens[groupName]?.[variant] ?? {}),
    };
    for (const [token, value] of Object.entries(pins)) {
      if (value === undefined || value === null || value === "") continue;
      if (tokenFamily(token) === "color") {
        if (this.palette[value] !== undefined) env[token] = value;
      } else {
        env[token] = String(value);
      }
    }
    // A staged variant unset reveals the style layer (or the group pin / ink).
    for (const token of Object.keys(this.stagedTokenUnsets[groupName]?.[variant] ?? {})) {
      if (Object.prototype.hasOwnProperty.call(styleEnv, token)) env[token] = styleEnv[token];
      else delete env[token];
    }
    return env;
  }

  /**
   * The ONE render: inventory rows, tiles and import preview all call this, so the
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
    const stagedImports = Object.keys(this.imported[groupName] ?? {});
    return [
      ...new Set([
        ...Object.values(group.variants).map((row) => row.state),
        ...stagedImports.map((variant) => this.stateOf(groupName, variant)),
      ]),
    ];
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
      if (this.stagedStyleArt[groupName]?.[style]?.[state] !== undefined) {
        const variant = `${state}-${style}`;
        entries.push({ state, variant, hasRow: true });
        seen.add(variant);
        continue;
      }
      entries.push({ state, variant: `${state}-${style}`, hasRow: false });
    }
    for (const variant of Object.keys(this.imported[groupName] ?? {})) {
      if (seen.has(variant)) continue;
      const state = this.stateOf(groupName, variant);
      if (entries.some((entry) => entry.state === state)) continue;
      entries.push({ state, variant, hasRow: true });
    }
    return entries;
  }

  /** The slot's preview bytes: the live state's row at the slot's surface. */
  slotBytes(slotId: string): string {
    const slot = this.slot(slotId);
    if (!slot) return "";
    if (this.librarySlot?.id === slotId && this.drawing !== null) {
      const group = this.groups[this.drawing.group];
      if (group === undefined) return "";
      const variant = rowForState(group, this.drawing.state, this.drawing.style);
      if (variant === undefined) return "";
      return this.renderState(this.drawing.group, this.drawing.state, variant, this.drawing.surface, this.drawing.style);
    }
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

  // -- manager --------------------------------------------------------------

  open(slotId: string, mode: ManagerMode = "tiles"): ManagerModel {
    if (this.slot(slotId)) {
      this.activeSlotId = slotId;
      if (this.librarySlot?.id !== slotId) {
        this.drawing = null;
        this.librarySlot = null;
      }
    }
    this.mode = mode;
    return this.manager();
  }

  /**
   * Open one library drawing. The manager is group/state/style-scoped, not a
   * call site: the pseudo-slot keeps the existing preview/token machinery and
   * is never saved to a manifest.
   */
  openDrawing(
    group: string,
    state: string,
    style: string,
    surface: Surface,
    mode: ManagerMode = "tokens",
  ): ManagerModel {
    const token = `library:${group}:${state}:${style}:${surface}`;
    this.librarySlot = { id: token, group, surface, stateKey: state, where: "panel row", size: CHROME.panelIcon };
    this.activeSlotId = token;
    this.drawing = { group, state, style, surface };
    this.tokenTarget = null;
    this.mode = mode;
    return this.manager();
  }

  close(): void {
    this.mode = "tiles";
    this.importTarget = null;
    this.tokenTarget = null;
    this.drawing = null;
  }

  activeSlot(): string {
    return this.activeSlotId;
  }

  managerMode(): ManagerMode {
    return this.mode;
  }

  setMode(mode: ManagerMode): ManagerModel {
    this.mode = mode;
    return this.manager();
  }

  manager(): ManagerModel {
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
    const library = this.drawing !== null ? { ...this.drawing } : undefined;
    const model: ManagerModel = {
      mode: this.mode,
      width: CHROME.managerWidth,
      slotId: slot.id,
      ...(library === undefined ? {} : { library }),
      title: group
        ? library === undefined
          ? `${slot.group} - ${slot.where}`
          : `${library.group} - ${library.state}`
        : `${slot.group} - not in the corpus`,
      where: library === undefined ? slot.where : `style ${library.style} - surface ${library.surface}`,
      stateKey: library?.state ?? slot.stateKey,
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
    const slotStyle = library?.style ?? this.styleOf(slot.group, surface);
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
      const liveVariant =
        library === undefined
          ? this.variantFor(slot.group, slot.stateKey, surface)
          : rowForState(group, library.state, library.style);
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
              this.stagedStyleArt[slot.group]?.[style]?.[state] ??
              this.stagedStyleTokens[slot.group]?.[style] ??
              this.stagedStyleTokenUnsets[slot.group]?.[style],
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
      model.note = MANAGER_NOTE;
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
        variant:
          library === undefined
            ? this.variantFor(slot.group, slot.stateKey, surface) ?? ""
            : rowForState(group, library.state, library.style) ?? "",
        surface,
        style: library?.style ?? slotStyle,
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
          opacityTokens: OPACITY_TOKENS,
          opacityAttrs: OPACITY_ATTRS,
          opacityDefault: "0.5",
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
    // The foreground/join role is surface-owned (doc 118 §3): the row's ink is
    // baked per surface and the UI must not offer a role pin for it.
    if (token === "COLOR_FOREGROUND" || token === "COLOR_JOIN") {
      return { token, family: "color", value: "", surfaceOwned: true };
    }
    // The skin palette is the role source (not a curated subset); the field's
    // own pin is always present even when the skin does not resolve it.
    return { token, family: "color", value: pinned, roleOptions: this.roleOptions(pinned) };
  }

  /** The effective variant pin: a staged set, a just-saved set, or the row. */
  private variantPinState(
    groupName: string,
    variant: string,
    token: string,
  ): { value: string; origin: "staged" | "variant" } | null {
    const staged = this.stagedTokens[groupName]?.[variant]?.[token];
    if (staged !== undefined && String(staged) !== "") {
      return { value: String(staged), origin: "staged" };
    }
    // A staged variant unset removes the saved/row pin from the effective view.
    if (this.stagedTokenUnsets[groupName]?.[variant]?.[token] === true) return null;
    const saved = this.savedTokens[groupName]?.[variant]?.[token];
    if (saved !== undefined && String(saved) !== "") {
      return { value: String(saved), origin: "variant" };
    }
    const row = this.groups[groupName]?.variants[variant];
    const rowPin = row?.pins[token] ?? row?.params[token];
    if (rowPin !== undefined && String(rowPin) !== "") {
      return { value: String(rowPin), origin: "variant" };
    }
    return null;
  }

  /** The effective style-scope pin (staged set/unset or the corpus map). */
  private stylePinState(
    groupName: string,
    style: string,
    token: string,
  ): { value: string; origin: "staged" | "style" } | null {
    const staged = this.stagedStyleTokens[groupName]?.[style]?.[token];
    if (staged !== undefined && String(staged) !== "") {
      return { value: String(staged), origin: "staged" };
    }
    if (this.stagedStyleTokenUnsets[groupName]?.[style]?.[token] === true) return null;
    const stylePin = this.groups[groupName]?.styleMappings?.[style]?.[token];
    if (stylePin !== undefined && String(stylePin) !== "") {
      return { value: String(stylePin), origin: "style" };
    }
    return null;
  }

  /** The effective group-scope pin (staged set or the corpus map). */
  private groupPinState(
    groupName: string,
    token: string,
  ): { value: string; origin: "staged" | "group" } | null {
    const staged = this.stagedGroupTokens[groupName]?.[token];
    if (staged !== undefined && String(staged) !== "") {
      return { value: String(staged), origin: "staged" };
    }
    if (this.stagedGroupTokenUnsets[groupName]?.[token] === true) return null;
    const groupPin = this.groups[groupName]?.groupPins[token];
    if (groupPin !== undefined && String(groupPin) !== "") {
      return { value: String(groupPin), origin: "group" };
    }
    return null;
  }

  /** True when the corpus (or a save already committed this session) pins it. */
  private hasVariantPinOnDisk(groupName: string, variant: string, token: string): boolean {
    const saved = this.savedTokens[groupName]?.[variant]?.[token];
    if (saved !== undefined && String(saved) !== "") return true;
    const row = this.groups[groupName]?.variants[variant];
    const rowPin = row?.pins[token] ?? row?.params[token];
    return rowPin !== undefined && String(rowPin) !== "";
  }

  /** True when the corpus group `color_mappings` carries the token. */
  private hasGroupPinOnDisk(groupName: string, token: string): boolean {
    const groupPin = this.groups[groupName]?.groupPins[token];
    return groupPin !== undefined && String(groupPin) !== "";
  }

  tokenFields(groupName: string, variant: string, surface: Surface, style?: string): TokenField[] {
    const template = this.artFor(groupName, variant, surface, style);
    const row = this.groups[groupName]?.variants[variant];
    const rowStyle = row?.style ?? style ?? IMPLICIT_STYLE;
    return tokenList(template).map((token) => {
      const variantPin = this.variantPinState(groupName, variant, token);
      const stylePin = this.stylePinState(groupName, rowStyle, token);
      const groupPin = this.groupPinState(groupName, token);
      const pinned = variantPin?.value ?? stylePin?.value ?? groupPin?.value ?? "";
      const fallback = stylePin?.value ?? groupPin?.value ?? "1";
      const base =
        tokenFamily(token) === "opacity"
          ? this.fieldFor(token, pinned, fallback)
          : this.fieldFor(token, pinned, "");
      if (base.surfaceOwned === true) return base;
      const origin: TokenField["origin"] =
        variantPin?.origin === "staged"
          ? "staged"
          : stylePin?.origin === "staged"
            ? "style pin (staged)"
            : groupPin?.origin === "staged"
              ? "group pin (staged)"
              : variantPin !== null
                ? "variant pin"
                : stylePin !== null
                  ? "style pin"
                  : groupPin !== null
                    ? "group default"
                    : "computed";
      // Scope follows the layer that supplies this row's effective pin (or the
      // staged unset that reveals a lower layer); layers coexist now.
      const stagedVariant =
        this.stagedTokens[groupName]?.[variant]?.[token] !== undefined ||
        this.stagedTokenUnsets[groupName]?.[variant]?.[token] === true;
      const stagedStyle =
        this.stagedStyleTokens[groupName]?.[rowStyle]?.[token] !== undefined ||
        this.stagedStyleTokenUnsets[groupName]?.[rowStyle]?.[token] === true;
      const stagedGroup =
        this.stagedGroupTokens[groupName]?.[token] !== undefined ||
        this.stagedGroupTokenUnsets[groupName]?.[token] === true;
      const scope = stagedVariant
        ? "drawing"
        : variantPin !== null
          ? "drawing"
          : stagedStyle
            ? "style"
            : stylePin !== null
              ? "style"
              : stagedGroup
                ? "group"
                : groupPin !== null
                  ? "group"
                  : undefined;
      return { ...base, origin, ...(scope === undefined ? {} : { scope }) };
    });
  }

  /**
   * Every effective color mapping (group pins, variant pins/params and staged
   * pins, with unsets applied) for token-reuse lookups. Order is precedence
   * order; later entries overwrite earlier ones.
   */
  colorMappings(groupName: string, variant: string): ColorTokenMapping[] {
    const group = this.groups[groupName];
    const row = group?.variants[variant];
    if (!group || !row) return [];
    const groupMap = new Map<string, string>();
    for (const [token, value] of Object.entries(group.groupPins)) {
      if (String(value) !== "") groupMap.set(token, String(value));
    }
    for (const [token, value] of Object.entries(this.stagedGroupTokens[groupName] ?? {})) {
      if (String(value) !== "") groupMap.set(token, String(value));
    }
    for (const token of Object.keys(this.stagedGroupTokenUnsets[groupName] ?? {})) {
      groupMap.delete(token);
    }
    const style = row.style ?? IMPLICIT_STYLE;
    const styleMap = new Map<string, string>();
    for (const [token, value] of Object.entries(group.styleMappings?.[style] ?? {})) {
      if (String(value) !== "") styleMap.set(token, String(value));
    }
    for (const [token, value] of Object.entries(this.stagedStyleTokens[groupName]?.[style] ?? {})) {
      if (String(value) !== "") styleMap.set(token, String(value));
    }
    for (const token of Object.keys(this.stagedStyleTokenUnsets[groupName]?.[style] ?? {})) {
      styleMap.delete(token);
    }
    const inherited = new Map(groupMap);
    for (const [token, value] of styleMap) inherited.set(token, value);
    const merged = new Map(inherited);
    for (const [token, value] of Object.entries(row.params)) {
      if (String(value) !== "") merged.set(token, String(value));
    }
    for (const [token, value] of Object.entries(row.pins)) {
      if (String(value) !== "") merged.set(token, String(value));
    }
    for (const [token, value] of Object.entries(this.savedTokens[groupName]?.[variant] ?? {})) {
      if (String(value) !== "") merged.set(token, String(value));
    }
    for (const [token, value] of Object.entries(this.stagedTokens[groupName]?.[variant] ?? {})) {
      if (String(value) !== "") merged.set(token, String(value));
    }
    for (const token of Object.keys(this.stagedTokenUnsets[groupName]?.[variant] ?? {})) {
      const inheritedValue = inherited.get(token);
      if (inheritedValue !== undefined) merged.set(token, inheritedValue);
      else merged.delete(token);
    }
    return [...merged.entries()].map(([token, value]) => ({ token, value }));
  }

  // -- style-level color layer (REQ-029) -----------------------------------

  /** True when the style is declared (corpus or staged) and style scope is legal. */
  styleScopeAvailable(groupName: string, style: string): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    if (group.styles.includes(style)) return true;
    return this.stagedStyles[groupName]?.[style] === true;
  }

  /** How many drawings a style owns (the style-scope preview count). */
  styleDrawingCount(groupName: string, style: string): number {
    return this.rowsInStyle(groupName, style).length;
  }

  /** Effective persisted/staged style pins for one style (unsets applied). */
  private stylePinsFor(groupName: string, style: string): Map<string, string> {
    const pins = new Map<string, string>();
    const group = this.groups[groupName];
    for (const [token, value] of Object.entries(group?.styleMappings?.[style] ?? {})) {
      if (String(value) !== "") pins.set(token, String(value));
    }
    for (const [token, value] of Object.entries(this.stagedStyleTokens[groupName]?.[style] ?? {})) {
      if (String(value) !== "") pins.set(token, String(value));
    }
    for (const token of Object.keys(this.stagedStyleTokenUnsets[groupName]?.[style] ?? {})) {
      pins.delete(token);
    }
    return pins;
  }

  /** The style-defined rules as the UI's human-summary list (no token UI). */
  styleMappingsOf(
    groupName: string,
    style: string,
  ): Array<{ token: string; value: string; family: "color" | "opacity" }> {
    return [...this.stylePinsFor(groupName, style).entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([token, value]) => ({
        token,
        value,
        family: tokenFamily(token) === "opacity" ? "opacity" : "color",
      }));
  }

  private rowsInStyle(groupName: string, style: string): Array<GroupDef["variants"][string]> {
    const group = this.groups[groupName];
    if (!group) return [];
    return Object.values(group.variants).filter(
      (row) => (row.style ?? IMPLICIT_STYLE) === style,
    );
  }

  private rowTemplateFor(groupName: string, variant: string, style: string): string {
    const group = this.groups[groupName];
    const row = group?.variants[variant];
    if (!group || !row) return "";
    return this.templateForState(groupName, row.state, variant, group.surface, style);
  }

  private styleUsedTokens(groupName: string, style: string): Set<string> {
    const used = new Set<string>(SURFACE_INK_TOKENS);
    const group = this.groups[groupName];
    if (!group) return used;
    for (const row of this.rowsInStyle(groupName, style)) {
      for (const token of tokenList(this.rowTemplateFor(groupName, row.name, style))) used.add(token);
      for (const mapping of this.colorMappings(groupName, row.name)) used.add(mapping.token);
    }
    for (const token of Object.keys(group.groupPins)) used.add(token);
    for (const token of Object.keys(group.styleMappings?.[style] ?? {})) used.add(token);
    for (const token of Object.keys(this.stagedGroupTokens[groupName] ?? {})) used.add(token);
    for (const token of Object.keys(this.stagedStyleTokens[groupName]?.[style] ?? {})) used.add(token);
    return used;
  }

  /** The value a token inherits below the style layer (group pin, else default). */
  private inheritedTokenValue(groupName: string, token: string, surface: Surface): string | undefined {
    const groupPin = this.groupPinState(groupName, token);
    if (groupPin !== null) return groupPin.value;
    const base = this.baseEnv(surface);
    return Object.prototype.hasOwnProperty.call(base, token) ? base[token] : undefined;
  }

  /**
   * What a style-pin write should do for `value`: drop it when it repeats the
   * inherited group/default value (no dead pin), otherwise set it unless the
   * corpus already carries the same value.
   */
  private stylePinAction(
    groupName: string,
    style: string,
    token: string,
    value: string,
    surface: Surface,
  ): "set" | "unset" | "none" {
    if (value === "") return "none";
    if (tokenFamily(token) === "color" && SURFACE_INK_TOKENS.includes(token)) return "none";
    const corpusPin = this.groups[groupName]?.styleMappings?.[style]?.[token];
    const inherited = this.inheritedTokenValue(groupName, token, surface);
    if (inherited !== undefined && sameMappingValue(token, value, inherited)) {
      return corpusPin !== undefined && String(corpusPin) !== "" ? "unset" : "none";
    }
    if (corpusPin !== undefined && sameMappingValue(token, String(corpusPin), value)) return "none";
    return "set";
  }

  private stylePinNeedsWrite(
    groupName: string,
    style: string,
    token: string,
    value: string,
    surface: Surface,
  ): boolean {
    return this.stylePinAction(groupName, style, token, value, surface) !== "none";
  }

  private effectiveRowValue(groupName: string, variant: string, token: string): string | undefined {
    const surface = this.groups[groupName]?.surface ?? "wallpaper";
    const env = this.envFull(groupName, variant, surface);
    return Object.prototype.hasOwnProperty.call(env, token) ? env[token] : undefined;
  }

  private colorTokenCompatible(
    groupName: string,
    variant: string,
    style: string,
    token: string,
    role: string,
  ): boolean {
    if (token === "" || tokenFamily(token) !== "color" || SURFACE_INK_TOKENS.includes(token)) {
      return false;
    }
    if (this.stylePinState(groupName, style, token) !== null) return true;
    const effective = this.effectiveRowValue(groupName, variant, token);
    if (effective === undefined || effective === "") return true;
    return effective === role;
  }

  private opacityTokenCompatible(
    _groupName: string,
    _variant: string,
    _style: string,
    token: string,
    _value: string,
  ): boolean {
    // An existing opacity placeholder is a permanent label too; a style pin
    // overrides the group default while variant pins stay per-state exceptions.
    return token !== "" && tokenFamily(token) === "opacity";
  }

  private correspondingShape(
    shapes: ReadonlyArray<ReturnType<typeof extractShapes>[number]>,
    target: ReturnType<typeof extractShapes>[number],
  ): ReturnType<typeof extractShapes>[number] | null {
    const signature = geometrySignature(target.element);
    const exactSameId = shapes.find(
      (shape) =>
        shape.id === target.id &&
        shape.tag === target.tag &&
        geometrySignature(shape.element) === signature,
    );
    if (exactSameId !== undefined) return exactSameId;
    const matches = shapes.filter(
      (shape) => shape.tag === target.tag && geometrySignature(shape.element) === signature,
    );
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      return matches.find((shape) => shape.id === target.id) ?? matches[0];
    }
    return shapes.find((shape) => shape.id === target.id && shape.tag === target.tag) ?? null;
  }

  private colorPlaceholder(shape: ReturnType<typeof extractShapes>[number]): string | null {
    const token = shape.placeholder;
    if (token === null || tokenFamily(token) !== "color" || SURFACE_INK_TOKENS.includes(token)) {
      return null;
    }
    return token;
  }

  private styleColorTokenChoice(
    groupName: string,
    variant: string,
    surface: Surface,
    style: string,
    role: string,
    shapeId: number | null,
  ): ColorTokenChoice {
    const trimmed = String(role ?? "").trim();
    if (trimmed === "") return { token: "COLOR_FOREGROUND", pin: false };
    const template = this.rowTemplateFor(groupName, variant, style);
    const shapes = extractShapes(template);
    const painted = shapes.filter((shape) => shape.literal !== "none" || shape.placeholder !== null);
    const targets =
      shapeId === null ? painted : shapes.filter((shape) => shape.id === shapeId);
    const target = targets[0];
    if (target !== undefined) {
      const candidate = this.colorPlaceholder(target);
      if (
        candidate !== null &&
        this.colorTokenCompatible(groupName, variant, style, candidate, trimmed)
      ) {
        return {
          token: candidate,
          pin: this.stylePinNeedsWrite(groupName, style, candidate, trimmed, surface),
        };
      }
    }
    // Canonical token across the style: prefer the token the corresponding
    // shape uses in other style drawings (mapped to this role first), then an
    // existing style pin for the role, a group pin matching the role and
    // template usage, else a deterministic hidden COLOR_<ROLE>.
    if (target !== undefined) {
      const pickCorresponding = (exactOnly: boolean): string | null => {
        const counts = new Map<string, number>();
        for (const row of this.rowsInStyle(groupName, style)) {
          if (row.name === variant) continue;
          const shapesHere = extractShapes(this.rowTemplateFor(groupName, row.name, style));
          const corresponding = this.correspondingShape(shapesHere, target);
          if (corresponding === null) continue;
          const token = this.colorPlaceholder(corresponding);
          if (token === null) continue;
          if (!this.colorTokenCompatible(groupName, row.name, style, token, trimmed)) continue;
          const effective = this.effectiveRowValue(groupName, row.name, token);
          if (exactOnly && effective !== trimmed) continue;
          counts.set(token, (counts.get(token) ?? 0) + 1);
        }
        let best: string | null = null;
        let bestCount = 0;
        for (const [token, count] of counts) {
          if (count > bestCount) {
            best = token;
            bestCount = count;
          }
        }
        return best;
      };
      const shared = pickCorresponding(true) ?? pickCorresponding(false);
      if (shared !== null) {
        return {
          token: shared,
          pin: this.stylePinNeedsWrite(groupName, style, shared, trimmed, surface),
        };
      }
    }
    const stylePins = this.stylePinsFor(groupName, style);
    for (const token of [...stylePins.keys()].sort()) {
      if (stylePins.get(token) !== trimmed) continue;
      if (tokenFamily(token) !== "color" || SURFACE_INK_TOKENS.includes(token)) continue;
      return {
        token,
        pin: this.stylePinNeedsWrite(groupName, style, token, trimmed, surface),
      };
    }
    const groupPins = new Map<string, string>();
    for (const [token, value] of Object.entries(this.groups[groupName]?.groupPins ?? {})) {
      if (String(value) !== "") groupPins.set(token, String(value));
    }
    for (const [token, value] of Object.entries(this.stagedGroupTokens[groupName] ?? {})) {
      if (String(value) !== "") groupPins.set(token, String(value));
    }
    for (const token of Object.keys(this.stagedGroupTokenUnsets[groupName] ?? {})) {
      groupPins.delete(token);
    }
    const drawingTokens = new Set(tokenList(template));
    const styleTokens = this.styleUsedTokens(groupName, style);
    const groupMatches = [...groupPins.entries()]
      .filter(
        ([token, value]) =>
          value === trimmed &&
          tokenFamily(token) === "color" &&
          !SURFACE_INK_TOKENS.includes(token) &&
          (drawingTokens.has(token) || styleTokens.has(token)),
      )
      .sort(([left], [right]) => left.localeCompare(right));
    if (groupMatches.length > 0) {
      const token = groupMatches[0][0];
      return {
        token,
        pin: this.stylePinNeedsWrite(groupName, style, token, trimmed, surface),
      };
    }
    const used = this.styleUsedTokens(groupName, style);
    for (const field of this.tokenFields(groupName, variant, surface, style)) used.add(field.token);
    for (const mapping of this.colorMappings(groupName, variant)) used.add(mapping.token);
    const token = generateColorToken(trimmed, used);
    return {
      token,
      pin: this.stylePinNeedsWrite(groupName, style, token, trimmed, surface),
    };
  }

  private styleOpacityTokenChoice(
    groupName: string,
    variant: string,
    surface: Surface,
    style: string,
    shapeId: number | null,
    attr: string,
    value: string,
  ): ColorTokenChoice {
    const template = this.rowTemplateFor(groupName, variant, style);
    const shapes = extractShapes(template);
    const painted = shapes.filter((shape) => shape.literal !== "none" || shape.placeholder !== null);
    const targets =
      shapeId === null ? painted : shapes.filter((shape) => shape.id === shapeId);
    const target = targets[0];
    const tokenOn = (shape: ReturnType<typeof extractShapes>[number]): string | null => {
      const raw = elementAttrValue(shape.element, attr);
      const token = placeholderInValue(raw);
      return token !== null && tokenFamily(token) === "opacity" ? token : null;
    };
    if (target !== undefined) {
      const candidate = tokenOn(target);
      if (
        candidate !== null &&
        this.opacityTokenCompatible(groupName, variant, style, candidate, value)
      ) {
        return {
          token: candidate,
          pin: this.stylePinNeedsWrite(groupName, style, candidate, value, surface),
        };
      }
    }
    if (target !== undefined) {
      const pickCorresponding = (exactOnly: boolean): string | null => {
        const counts = new Map<string, number>();
        for (const row of this.rowsInStyle(groupName, style)) {
          if (row.name === variant) continue;
          const shapesHere = extractShapes(this.rowTemplateFor(groupName, row.name, style));
          const corresponding = this.correspondingShape(shapesHere, target);
          if (corresponding === null) continue;
          const token = tokenOn(corresponding);
          if (token === null) continue;
          if (!this.opacityTokenCompatible(groupName, row.name, style, token, value)) continue;
          const effective = this.effectiveRowValue(groupName, row.name, token);
          if (exactOnly && (effective === undefined || !sameMappingValue(token, effective, value))) {
            continue;
          }
          counts.set(token, (counts.get(token) ?? 0) + 1);
        }
        let best: string | null = null;
        let bestCount = 0;
        for (const [token, count] of counts) {
          if (count > bestCount) {
            best = token;
            bestCount = count;
          }
        }
        return best;
      };
      const shared = pickCorresponding(true) ?? pickCorresponding(false);
      if (shared !== null) {
        return {
          token: shared,
          pin: this.stylePinNeedsWrite(groupName, style, shared, value, surface),
        };
      }
    }
    const stylePins = this.stylePinsFor(groupName, style);
    for (const token of [...stylePins.keys()].sort()) {
      if (tokenFamily(token) !== "opacity") continue;
      if (!sameMappingValue(token, stylePins.get(token) ?? "", value)) continue;
      return {
        token,
        pin: this.stylePinNeedsWrite(groupName, style, token, value, surface),
      };
    }
    const groupPins = new Map<string, string>();
    for (const [token, raw] of Object.entries(this.groups[groupName]?.groupPins ?? {})) {
      if (String(raw) !== "") groupPins.set(token, String(raw));
    }
    for (const [token, raw] of Object.entries(this.stagedGroupTokens[groupName] ?? {})) {
      if (String(raw) !== "") groupPins.set(token, String(raw));
    }
    for (const token of Object.keys(this.stagedGroupTokenUnsets[groupName] ?? {})) {
      groupPins.delete(token);
    }
    const drawingTokens = new Set(tokenList(template));
    const styleTokens = this.styleUsedTokens(groupName, style);
    const groupMatches = [...groupPins.entries()]
      .filter(
        ([token, raw]) =>
          tokenFamily(token) === "opacity" &&
          sameMappingValue(token, raw, value) &&
          (drawingTokens.has(token) || styleTokens.has(token)),
      )
      .sort(([left], [right]) => left.localeCompare(right));
    if (groupMatches.length > 0) {
      const token = groupMatches[0][0];
      return {
        token,
        pin: this.stylePinNeedsWrite(groupName, style, token, value, surface),
      };
    }
    const used = this.styleUsedTokens(groupName, style);
    for (const field of this.tokenFields(groupName, variant, surface, style)) used.add(field.token);
    for (const mapping of this.colorMappings(groupName, variant)) used.add(mapping.token);
    const token = opacityTokenForAttr({ attr, shapeId, used });
    return {
      token,
      pin: this.stylePinNeedsWrite(groupName, style, token, value, surface),
    };
  }

  /**
   * Resolve the internal token for a color choice. Drawing scope keeps the
   * original resolver (now style-layer aware); style scope canonicalizes the
   * part's token across the style per REQ-029 §7.
   */
  colorTokenChoice(
    groupName: string,
    variant: string,
    surface: Surface,
    style: string | undefined,
    role: string,
    options: { scope?: PinScope; shapeId?: number | null } = {},
  ): ColorTokenChoice {
    if (options.scope === "style") {
      const rowStyle =
        style ?? this.groups[groupName]?.variants[variant]?.style ?? IMPLICIT_STYLE;
      return this.styleColorTokenChoice(
        groupName,
        variant,
        surface,
        rowStyle,
        role,
        options.shapeId ?? null,
      );
    }
    return colorTokenForRole({
      role,
      fields: this.tokenFields(groupName, variant, surface, style),
      mappings: this.colorMappings(groupName, variant),
    });
  }

  /** Resolve the opacity token for a shape (drawing or style scope). */
  opacityTokenChoice(
    groupName: string,
    variant: string,
    surface: Surface,
    style: string | undefined,
    shapeId: number | null,
    attr: string,
    value: string,
    options: { scope?: PinScope } = {},
  ): ColorTokenChoice {
    const rowStyle = style ?? this.groups[groupName]?.variants[variant]?.style ?? IMPLICIT_STYLE;
    if (options.scope === "style") {
      return this.styleOpacityTokenChoice(
        groupName,
        variant,
        surface,
        rowStyle,
        shapeId,
        attr,
        value,
      );
    }
    const template = this.artFor(groupName, variant, surface, rowStyle);
    const shapes = extractShapes(template);
    const targets =
      shapeId === null
        ? shapes.filter((shape) => shape.literal !== "none" || shape.placeholder !== null)
        : shapes.filter((shape) => shape.id === shapeId);
    const tokens = targets.map((shape) => placeholderInValue(elementAttrValue(shape.element, attr)));
    const shared =
      tokens.length > 0 && tokens[0] !== null && tokens.every((token) => token === tokens[0])
        ? tokens[0]
        : null;
    if (shared !== null && tokenFamily(shared) === "opacity") return { token: shared, pin: false };
    const used = this.styleUsedTokens(groupName, rowStyle);
    for (const field of this.tokenFields(groupName, variant, surface, rowStyle)) used.add(field.token);
    for (const mapping of this.colorMappings(groupName, variant)) used.add(mapping.token);
    const token = opacityTokenForAttr({ attr, shapeId, used });
    return { token, pin: true };
  }

  /** Current staged variant pins/unsets for one token (all rows). */
  private captureVariantTokenStaging(
    groupName: string,
    token: string,
  ): { sets: Record<string, string>; unsets: Record<string, true> } {
    const sets: Record<string, string> = {};
    for (const [variant, pins] of Object.entries(this.stagedTokens[groupName] ?? {})) {
      if (pins[token] !== undefined && pins[token] !== "") sets[variant] = pins[token];
    }
    const unsets: Record<string, true> = {};
    for (const [variant, tokens] of Object.entries(this.stagedTokenUnsets[groupName] ?? {})) {
      if (tokens[token] === true) unsets[variant] = true;
    }
    return { sets, unsets };
  }

  /** Re-apply a captured variant staging snapshot on top of restored state. */
  private reapplyVariantTokenStaging(
    groupName: string,
    token: string,
    staging: { sets: Record<string, string>; unsets: Record<string, true> },
  ): void {
    for (const [variant, value] of Object.entries(staging.sets)) {
      this.stagedTokens[groupName] ??= {};
      this.stagedTokens[groupName][variant] ??= {};
      this.stagedTokens[groupName][variant][token] = value;
      if (this.stagedTokenUnsets[groupName]?.[variant] !== undefined) {
        delete this.stagedTokenUnsets[groupName][variant][token];
        if (Object.keys(this.stagedTokenUnsets[groupName][variant]).length === 0) {
          delete this.stagedTokenUnsets[groupName][variant];
        }
        if (Object.keys(this.stagedTokenUnsets[groupName]).length === 0) {
          delete this.stagedTokenUnsets[groupName];
        }
      }
    }
    for (const variant of Object.keys(staging.unsets)) {
      if (this.stagedTokens[groupName]?.[variant] !== undefined) {
        delete this.stagedTokens[groupName][variant][token];
        if (Object.keys(this.stagedTokens[groupName][variant]).length === 0) {
          delete this.stagedTokens[groupName][variant];
        }
        if (Object.keys(this.stagedTokens[groupName]).length === 0) {
          delete this.stagedTokens[groupName];
        }
      }
      this.stageTokenUnset(groupName, variant, token);
    }
    if (Object.keys(staging.sets).length > 0 || Object.keys(staging.unsets).length > 0) {
      this.stagedPinScopes[groupName] ??= {};
      this.stagedPinScopes[groupName][token] = "drawing";
    }
    this.cleanupEmptyPinMaps(groupName);
  }

  /** Prior staged pin state for one token across every scope/style (BUG-011). */
  private captureStyleTokenStaging(groupName: string, token: string): StyleApplyTokenStaging {
    const variantSets: Record<string, string> = {};
    for (const [variant, pins] of Object.entries(this.stagedTokens[groupName] ?? {})) {
      if (pins[token] !== undefined && pins[token] !== "") variantSets[variant] = pins[token];
    }
    const variantUnsets: Record<string, true> = {};
    for (const [variant, tokens] of Object.entries(this.stagedTokenUnsets[groupName] ?? {})) {
      if (tokens[token] === true) variantUnsets[variant] = true;
    }
    const styleSets: Record<string, string> = {};
    for (const [style, pins] of Object.entries(this.stagedStyleTokens[groupName] ?? {})) {
      if (pins[token] !== undefined && pins[token] !== "") styleSets[style] = pins[token];
    }
    const styleUnsets: Record<string, true> = {};
    for (const [style, tokens] of Object.entries(this.stagedStyleTokenUnsets[groupName] ?? {})) {
      if (tokens[token] === true) styleUnsets[style] = true;
    }
    const groupSet = this.stagedGroupTokens[groupName]?.[token];
    const groupUnset = this.stagedGroupTokenUnsets[groupName]?.[token] === true;
    const pinScope = this.stagedPinScopes[groupName]?.[token];
    return {
      variantSets,
      variantUnsets,
      ...(groupSet !== undefined && groupSet !== "" ? { groupSet } : {}),
      groupUnset,
      styleSets,
      styleUnsets,
      ...(pinScope === undefined ? {} : { pinScope }),
    };
  }

  /** Replace the current staging for `token` with the captured prior state. */
  private restoreStyleTokenStaging(
    groupName: string,
    token: string,
    staging: StyleApplyTokenStaging,
  ): void {
    this.clearStagedPin(groupName, token);
    for (const [variant, value] of Object.entries(staging.variantSets)) {
      this.stagedTokens[groupName] ??= {};
      this.stagedTokens[groupName][variant] ??= {};
      this.stagedTokens[groupName][variant][token] = value;
    }
    for (const variant of Object.keys(staging.variantUnsets)) {
      this.stageTokenUnset(groupName, variant, token);
    }
    if (staging.groupSet !== undefined) {
      this.stagedGroupTokens[groupName] ??= {};
      this.stagedGroupTokens[groupName][token] = staging.groupSet;
    }
    if (staging.groupUnset) this.stageGroupTokenUnset(groupName, token);
    for (const [style, value] of Object.entries(staging.styleSets)) {
      this.stagedStyleTokens[groupName] ??= {};
      this.stagedStyleTokens[groupName][style] ??= {};
      this.stagedStyleTokens[groupName][style][token] = value;
    }
    for (const style of Object.keys(staging.styleUnsets)) {
      this.stageStyleTokenUnset(groupName, style, token);
    }
    if (staging.pinScope !== undefined) {
      this.stagedPinScopes[groupName] ??= {};
      this.stagedPinScopes[groupName][token] = staging.pinScope;
    }
    this.cleanupEmptyPinMaps(groupName);
  }

  private cleanupEmptyPinMaps(groupName: string): void {
    const sets = this.stagedTokens[groupName];
    if (sets !== undefined) {
      for (const [variant, pins] of Object.entries(sets)) {
        if (Object.keys(pins).length === 0) delete sets[variant];
      }
      if (Object.keys(sets).length === 0) delete this.stagedTokens[groupName];
    }
    const unsets = this.stagedTokenUnsets[groupName];
    if (unsets !== undefined) {
      for (const [variant, tokens] of Object.entries(unsets)) {
        if (Object.keys(tokens).length === 0) delete unsets[variant];
      }
      if (Object.keys(unsets).length === 0) delete this.stagedTokenUnsets[groupName];
    }
    if (this.stagedGroupTokens[groupName] !== undefined) {
      if (Object.keys(this.stagedGroupTokens[groupName]).length === 0) {
        delete this.stagedGroupTokens[groupName];
      }
    }
    if (this.stagedGroupTokenUnsets[groupName] !== undefined) {
      if (Object.keys(this.stagedGroupTokenUnsets[groupName]).length === 0) {
        delete this.stagedGroupTokenUnsets[groupName];
      }
    }
    const styleSets = this.stagedStyleTokens[groupName];
    if (styleSets !== undefined) {
      for (const [style, pins] of Object.entries(styleSets)) {
        if (Object.keys(pins).length === 0) delete styleSets[style];
      }
      if (Object.keys(styleSets).length === 0) delete this.stagedStyleTokens[groupName];
    }
    const styleUnsets = this.stagedStyleTokenUnsets[groupName];
    if (styleUnsets !== undefined) {
      for (const [style, tokens] of Object.entries(styleUnsets)) {
        if (Object.keys(tokens).length === 0) delete styleUnsets[style];
      }
      if (Object.keys(styleUnsets).length === 0) delete this.stagedStyleTokenUnsets[groupName];
    }
    const scopes = this.stagedPinScopes[groupName];
    if (scopes !== undefined && Object.keys(scopes).length === 0) {
      delete this.stagedPinScopes[groupName];
    }
  }

  private styleApplyFingerprint(groupName: string, token: string): string {
    return JSON.stringify({
      token: this.captureStyleTokenStaging(groupName, token),
      placeholders: this.stagedPlaceholders[groupName] ?? {},
      tokens: this.stagedTokens[groupName] ?? {},
      unsets: this.stagedTokenUnsets[groupName] ?? {},
      scopes: this.stagedPinScopes[groupName] ?? {},
    });
  }

  /** Row art before any staged placeholder rewrites (replay baseline). */
  private baseTemplateForRow(groupName: string, variant: string, style: string): string {
    const group = this.groups[groupName];
    if (!group) return emptyTemplate();
    const state = this.stateOf(groupName, variant);
    if (this.stagedStyles[groupName]?.[style] && !group.styles.includes(style)) {
      return this.stagedStyleArt[groupName]?.[style]?.[state]?.tpl ?? emptyTemplate();
    }
    const staged = this.stagedStyleArt[groupName]?.[style]?.[state];
    if (staged !== undefined) return staged.tpl;
    const saved = this.savedStyleArt[groupName]?.[style]?.[state];
    if (saved !== undefined) return saved.tpl;
    const stagedImport = this.imported[groupName]?.[variant];
    if (stagedImport !== undefined) return stagedImport.tpl;
    return group.variants[variant]?.svg ?? emptyTemplate();
  }

  private placeholderOpForSpec(
    groupName: string,
    variant: string,
    spec: StagedPlaceholder,
  ): StagedOp {
    const shapeText =
      spec.shapeIds.length === 1 ? `shape ${spec.shapeIds[0]}` : `${spec.shapeIds.length} shapes`;
    return {
      kind: "placeholder",
      group: groupName,
      variant,
      sentence: `${groupName} - ${variant} rewrites ${shapeText}`,
      yaml:
        `# ${spec.templateRel}\n` +
        spec.shapeIds
          .map(
            (id) =>
              `# itr template set-placeholder ${spec.templateRel} --shape ${id} --name ${spec.token}` +
              `${spec.attr === undefined ? "" : ` --attr ${spec.attr}`}`,
          )
          .join("\n"),
    };
  }

  /**
   * Remove the placeholder rewrites authored by one style-apply record and
   * re-apply later unrelated rewrites on the restored prior template (BUG-011).
   * Before the removed spec a stored snapshot is kept verbatim; after it the
   * remaining specs replay their shape/token rewrite in order.
   */
  private undoStyleApplyTemplates(groupName: string, record: StyleApplyUndo): void {
    for (const variant of Object.keys(record.rows)) {
      const specs = this.stagedPlaceholders[groupName]?.[variant];
      if (specs === undefined) continue;
      const kept: StagedPlaceholder[] = [];
      let removedSeen = false;
      let tpl: string | null = null;
      for (const spec of specs) {
        if (spec.undoId === record.id) {
          removedSeen = true;
          continue;
        }
        if (!removedSeen) {
          kept.push(spec);
          continue;
        }
        if (tpl === null) {
          const previous = kept[kept.length - 1];
          tpl =
            previous?.tpl ??
            this.baseTemplateForRow(groupName, variant, record.style);
        }
        const base: string =
          tpl ?? this.baseTemplateForRow(groupName, variant, record.style);
        let next: string = base;
        for (const shapeId of spec.shapeIds) {
          const rewritten =
            spec.attr !== undefined
              ? withOpacityPlaceholder(next, shapeId, spec.token, spec.attr)
              : withPaintPlaceholder(next, shapeId, spec.token);
          if (rewritten !== null) next = rewritten;
        }
        tpl = next;
        kept.push({ ...spec, tpl: next });
      }
      if (kept.length === 0) {
        delete this.stagedPlaceholders[groupName][variant];
        if (Object.keys(this.stagedPlaceholders[groupName]).length === 0) {
          delete this.stagedPlaceholders[groupName];
        }
      } else {
        this.stagedPlaceholders[groupName][variant] = kept;
      }
      const last = kept[kept.length - 1];
      const opIndex = this.stagedOps.findIndex(
        (op) =>
          op.kind === "placeholder" && op.group === groupName && op.variant === variant,
      );
      if (last === undefined) {
        if (opIndex >= 0) this.stagedOps.splice(opIndex, 1);
      } else {
        const op = last.op ?? this.placeholderOpForSpec(groupName, variant, last);
        if (opIndex >= 0) this.stagedOps[opIndex] = { ...op };
        else this.stagedOps.push({ ...op });
      }
    }
  }

  private restoreStyleRemovedPins(groupName: string, record: StyleApplyUndo): void {
    for (const pin of record.removedPins) {
      if (this.stagedTokens[groupName]?.[pin.variant] !== undefined) {
        delete this.stagedTokens[groupName][pin.variant][pin.token];
      }
      if (this.stagedTokenUnsets[groupName]?.[pin.variant] !== undefined) {
        delete this.stagedTokenUnsets[groupName][pin.variant][pin.token];
      }
      if (pin.stagedSet !== undefined && pin.stagedSet !== "") {
        this.stagedTokens[groupName] ??= {};
        this.stagedTokens[groupName][pin.variant] ??= {};
        this.stagedTokens[groupName][pin.variant][pin.token] = pin.stagedSet;
      }
      if (pin.stagedUnset) this.stageTokenUnset(groupName, pin.variant, pin.token);
    }
    this.cleanupEmptyPinMaps(groupName);
  }

  /** First style row whose template loses its only mapping when this rule goes. */
  private styleRemoveWouldUnresolve(
    groupName: string,
    style: string,
    token: string,
  ): string | null {
    const surface = this.groups[groupName]?.surface ?? "wallpaper";
    for (const row of this.rowsInStyle(groupName, style)) {
      const template = this.rowTemplateFor(groupName, row.name, style);
      if (!tokenList(template).includes(token)) continue;
      const variantPin = this.variantPinState(groupName, row.name, token);
      if (variantPin !== null && variantPin.value !== "") continue;
      const inherited = this.inheritedTokenValue(groupName, token, surface);
      if (inherited !== undefined && inherited !== "") continue;
      return row.name;
    }
    return null;
  }

  /**
   * Remove one style pin (REQ-029). With an in-session style-apply undo record
   * (BUG-011) this is the inverse of that apply: the normalized shapes return
   * to their prior placeholder/literal paint, deleted variant pins and prior
   * style pin staging are restored, and unrelated later staging survives. With
   * no record (saved/loaded rule) plain unset is allowed only when every drawing
   * using the token has a lower fallback; otherwise it refuses safely.
   */
  removeStylePinResult(
    groupName: string,
    style: string,
    token: string,
  ): StylePinRemoveResult {
    const group = this.groups[groupName];
    if (!group) return { ok: false, reason: `unknown group ${groupName}` };
    if (!this.styleScopeAvailable(groupName, style)) {
      return { ok: false, reason: `the ${style} style is not declared by ${groupName}` };
    }
    if (!/^[A-Z][A-Z0-9_]*$/.test(token)) return { ok: false, reason: "invalid token name" };
    const onDisk = group.styleMappings?.[style]?.[token] !== undefined;
    const staged =
      this.stagedStyleTokens[groupName]?.[style]?.[token] !== undefined ||
      this.stagedStyleTokenUnsets[groupName]?.[style]?.[token] === true;
    if (!onDisk && !staged) return { ok: false, reason: "no style rule to remove" };
    const key = `${groupName}|${style}|${token}`;
    const record = this.styleApplyUndos[key];
    if (record !== undefined) {
      // A later drawing-scope override on this token must survive the style
      // undo (layers coexist: the variant pin is the drawing's exception).
      const laterVariant = this.captureVariantTokenStaging(groupName, token);
      this.undoStyleApplyTemplates(groupName, record);
      this.restoreStyleRemovedPins(groupName, record);
      this.restoreStyleTokenStaging(groupName, token, record.tokenStaging);
      this.reapplyVariantTokenStaging(groupName, token, laterVariant);
      delete this.styleApplyUndos[key];
      this.syncPinOps(groupName);
      return { ok: true, restored: true };
    }
    const unresolvedRow = this.styleRemoveWouldUnresolve(groupName, style, token);
    if (unresolvedRow !== null) {
      return { ok: false, reason: STYLE_RULE_NO_FALLBACK };
    }
    this.clearStyleStagedPin(groupName, style, token);
    if (onDisk) {
      this.stageStyleTokenUnset(groupName, style, token);
      this.stagedPinScopes[groupName] ??= {};
      this.stagedPinScopes[groupName][token] = "style";
    }
    this.cleanupEmptyPinMaps(groupName);
    this.syncPinOps(groupName);
    return { ok: true, restored: false };
  }

  /** Stage removal of one style pin (falls back to group/default). */
  removeStylePin(groupName: string, style: string, token: string): boolean {
    return this.removeStylePinResult(groupName, style, token).ok;
  }

  /** Live preview for the token editor: field values applied without staging. */
  previewTokens(
    groupName: string,
    variant: string,
    surface: Surface,
    styles: string | undefined,
    values: Record<string, string>,
    scopes: Record<string, PinScope> = {},
  ): string {
    const template = this.artFor(groupName, variant, surface, styles);
    const env = this.envFull(groupName, variant, surface);
    const groupEnv = this.envFor(groupName, surface);
    const base = this.baseEnv(surface);
    const row = this.groups[groupName]?.variants[variant];
    const rowStyle = row?.style ?? styles ?? IMPLICIT_STYLE;
    const styleEnv = this.envFor(groupName, surface, rowStyle);
    for (const [token, raw] of Object.entries(values)) {
      const value = String(raw ?? "").trim();
      const scope = scopes[token] ?? "drawing";
      const variantPin = this.variantPinState(groupName, variant, token);
      const stylePin = this.stylePinState(groupName, rowStyle, token);
      if (value === "") {
        // Computed = the chosen scope's unset, previewed before it is staged.
        if (scope === "group") {
          // A style or row pin sits above the group map; removing the group
          // pin leaves the higher pin (or the computed ink) in place.
          const kept = variantPin?.value ?? stylePin?.value;
          if (kept !== undefined) env[token] = String(kept);
          else if (Object.prototype.hasOwnProperty.call(base, token)) env[token] = base[token];
          else delete env[token];
        } else if (scope === "style") {
          // Removing the style pin reveals the group pin (or the ink); a
          // variant pin still wins.
          if (variantPin !== null) env[token] = String(variantPin.value);
          else if (Object.prototype.hasOwnProperty.call(groupEnv, token)) env[token] = groupEnv[token];
          else delete env[token];
        } else {
          // Removing this row's variant pin reveals the style/group pin or ink.
          if (Object.prototype.hasOwnProperty.call(styleEnv, token)) env[token] = styleEnv[token];
          else delete env[token];
        }
        continue;
      }
      // A whole-group pin sits under the row/style pins on disk, so the
      // preview must not override a pin Save would leave in place.
      if (scope === "group" && (variantPin !== null || stylePin !== null)) {
        continue;
      }
      // A style pin sits under the row pin; a variant exception still wins.
      if (scope === "style" && variantPin !== null) {
        continue;
      }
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

  openTokens(variant: string): ManagerModel {
    const slot = this.slot(this.activeSlotId) ?? this.slots[0];
    this.tokenTarget = {
      group: slot.group,
      variant,
      surface: this.drawing?.surface ?? slot.surface,
      style: this.drawing?.style ?? this.styleOf(slot.group, slot.surface),
    };
    this.mode = "tokens";
    return this.manager();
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
      text: count > 0 ? `${count} staged - review, then save` : "nothing staged - click any icon in the inventory",
      saveEnabled: count > 0 && !this.busy,
      discardEnabled: count > 0 && !this.busy,
      saveStaged: count > 0,
      reviewLabel: reviewChangesLabel(count),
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
    const isSubstitution = op.kind === "substitution" || op.kind === "substitutionUnset";
    const isCategoryStyle = op.kind === "categoryStyle" || op.kind === "categoryStyleUnset";
    const isDefaultStyle = op.kind === "defaultStyle";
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
      // Substitutions key on the cell, not variant/style (both are undefined
      // on a substitution op), so one cell's op must never replace another's.
      if (isSubstitution) {
        const existingSub = existing.kind === "substitution" || existing.kind === "substitutionUnset";
        if (existingSub && existing.group === op.group && existing.cell === op.cell) return false;
        return true;
      }
      if (isCategoryStyle) {
        const existingCategory = existing.kind === "categoryStyle" || existing.kind === "categoryStyleUnset";
        if (existingCategory && existing.group === op.group && existing.category === op.category) return false;
        return true;
      }
      if (isDefaultStyle) {
        if (existing.kind === "defaultStyle" && existing.group === op.group) return false;
        return true;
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
   * The group inspector's one plain style action. `available` is false when the
   * surface already draws the selected style; `staged` marks a pending
   * `surface_styles` row so the axis can show it. The action stays visible for
   * a surface the group does not serve, because clicking it is an honest
   * refusal (`applyStyle` returns false) rather than a hidden control.
   */
  surfaceStyleAction(groupName: string, style: string, surface: Surface): SurfaceStyleAction | undefined {
    const group = this.groups[groupName];
    if (!group) return undefined;
    if (!this.stylesOf(groupName).includes(style)) return undefined;
    const current = this.styleOf(groupName, surface);
    return {
      group: groupName,
      surface,
      style,
      current,
      defaultStyle: stylesOf(group)[0],
      available: current !== style,
      staged: this.stagedSurfaceStyles[groupName]?.[surface] === style,
      label: surfaceStyleActionLabel(style, surface),
    };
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

  /**
   * Stage the style a consumer category renders (`category_styles`, schema 3).
   * The category is where the place lives; every consumer of the icon follows.
   */
  /** The icon's default drawing (staged `default_style`, else schema order). */
  defaultStyleOf(groupName: string): string {
    const group = this.groups[groupName];
    if (!group) return IMPLICIT_STYLE;
    const staged = this.stagedDefaultStyles[groupName];
    if (staged !== undefined) return staged;
    return group.defaultStyle ?? stylesOf(group)[0] ?? IMPLICIT_STYLE;
  }

  /** True when the icon's default drawing differs from the schema fallback. */
  defaultStyleOverridden(groupName: string): boolean {
    return this.stagedDefaultStyles[groupName] !== undefined || this.groups[groupName]?.defaultStyle !== undefined;
  }

  /** Select the icon's default drawing (`default_style`, schema_major 3). */
  setDefaultStyle(groupName: string, style: string): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    if (!this.stylesOf(groupName).includes(style)) return false;
    if (this.defaultStyleOf(groupName) === style) return true;
    this.stagedDefaultStyles[groupName] = style;
    this.pushOp({
      kind: "defaultStyle",
      group: groupName,
      style,
      sentence: `${groupName} - default drawing is ${style}`,
      yaml:
        `${groupName}:\n  default_style: ${style}` +
        `   # itr manifest set-default-style --style ${style}`,
    });
    return true;
  }

  setCategoryStyle(groupName: string, category: "bar" | "panel", style: string): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    if (!this.stylesOf(groupName).includes(style)) return false;
    if (this.categoryStyleOf(groupName, category) === style) return true;
    this.stagedCategoryStyles[groupName] ??= {};
    if (style === this.defaultStyleOf(groupName)) {
      // Picking the icon's default drawing clears the override; a category
      // inherits the default instead of writing a redundant row.
      if (group.categoryStyles[category] === undefined && this.stagedCategoryStyles[groupName][category] === undefined) {
        return true;
      }
      this.stagedCategoryStyles[groupName][category] = null;
      this.pushOp({
        kind: "categoryStyleUnset",
        group: groupName,
        category,
        sentence: `${groupName} - ${category === "bar" ? "the bar" : "panels"} back to the default drawing`,
        yaml:
          `${groupName}:\n  category_styles:\n    # ${category}: removed` +
          `   # itr manifest set-category-style --category ${category} --unset`,
      });
      return true;
    }
    this.stagedCategoryStyles[groupName][category] = style;
    this.pushOp({
      kind: "categoryStyle",
      group: groupName,
      category,
      style,
      sentence: `${groupName} - ${category === "bar" ? "the bar" : "panels"} render style ${style}`,
      yaml:
        `${groupName}:\n  category_styles:\n    ${category}: ${style}` +
        `   # itr manifest set-category-style --category ${category} --style ${style}`,
    });
    return true;
  }

  /** The style a category currently renders (staged, then the default). */
  categoryStyleOf(groupName: string, category: "bar" | "panel"): string {
    const group = this.groups[groupName];
    if (!group) return IMPLICIT_STYLE;
    const staged = this.stagedCategoryStyles[groupName];
    if (staged !== undefined && Object.prototype.hasOwnProperty.call(staged, category)) {
      return staged[category] ?? this.defaultStyleOf(groupName);
    }
    return group.categoryStyles[category] ?? this.defaultStyleOf(groupName);
  }

  /** True when the category carries an override, staged or on disk. */
  categoryOverridden(groupName: string, category: "bar" | "panel"): boolean {
    const staged = this.stagedCategoryStyles[groupName];
    if (staged !== undefined && Object.prototype.hasOwnProperty.call(staged, category)) {
      return staged[category] !== null;
    }
    return this.groups[groupName]?.categoryStyles[category] !== undefined;
  }

  /** Clear a category override: it follows `default_style`, else `styles[0]`. */
  unsetCategoryStyle(groupName: string, category: "bar" | "panel"): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    const staged = this.stagedCategoryStyles[groupName]?.[category];
    if (group.categoryStyles[category] === undefined) {
      if (staged === undefined || staged === null) return false;
      delete this.stagedCategoryStyles[groupName]?.[category];
      this.stagedOps = this.stagedOps.filter(
        (existing) =>
          !(
            (existing.kind === "categoryStyle" || existing.kind === "categoryStyleUnset") &&
            existing.group === groupName &&
            existing.category === category
          ),
      );
      return true;
    }
    if (staged === null) return true;
    this.stagedCategoryStyles[groupName] ??= {};
    this.stagedCategoryStyles[groupName][category] = null;
    this.pushOp({
      kind: "categoryStyleUnset",
      group: groupName,
      category,
      sentence: `${groupName} - ${category === "bar" ? "the bar" : "panels"} back to the default drawing`,
      yaml:
        `${groupName}:\n  category_styles:\n    # ${category}: removed` +
        `   # itr manifest set-category-style --category ${category} --unset`,
    });
    return true;
  }

  /** True when `style` actually draws `state` (corpus cell or loaded art). */
  private styleDrawsState(groupName: string, style: string, state: string): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    if (group.cells[state]?.[style] !== undefined) return true;
    if (this.stagedStyleArt[groupName]?.[style]?.[state] !== undefined) return true;
    if (this.savedStyleArt[groupName]?.[style]?.[state] !== undefined) return true;
    return false;
  }

  /**
   * The effective explicit override for a missing cell, or null when the cell
   * follows the automatic default. Legacy persisted `not_drawn` rows are
   * ignored (the owner retired the option), so they fall back to the default.
   */
  substitutionOverride(groupName: string, state: string, style: string): string | null {
    const group = this.groups[groupName];
    if (!group) return null;
    const cell = `${state}/${style}`;
    const stagedMap = this.stagedSubstitutions[groupName];
    const hasStaged = stagedMap !== undefined && Object.prototype.hasOwnProperty.call(stagedMap, cell);
    const raw = hasStaged ? stagedMap[cell] : group.substitutions[cell];
    if (raw === undefined || raw === null || raw === "not_drawn") return null;
    if (raw === style) return null;
    if (!this.stylesOf(groupName).includes(raw)) return null;
    if (!this.styleDrawsState(groupName, raw, state)) return null;
    return raw;
  }

  /** Answer a missing `<state>/<style>` cell explicitly (schema 3). */
  setSubstitution(groupName: string, cell: string, target: string): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    const parts = cell.split("/");
    if (parts.length !== 2) return false;
    const [state, style] = parts;
    if (!state || !style) return false;
    if (!this.stateKeys(groupName).includes(state)) return false;
    if (!this.stylesOf(groupName).includes(style)) return false;
    // Only a missing cell can carry an explicit answer; a drawn cell is fixed.
    if (this.styleDrawsState(groupName, style, state)) return false;
    // The retired "not drawn" choice is not authorable. The target must be a
    // declared style that actually draws this state and differs from the cell.
    if (target === "not_drawn") return false;
    if (!this.stylesOf(groupName).includes(target)) return false;
    if (target === style) return false;
    if (!this.styleDrawsState(groupName, target, state)) return false;
    this.stagedSubstitutions[groupName] ??= {};
    this.stagedSubstitutions[groupName][cell] = target;
    this.pushOp({
      kind: "substitution",
      group: groupName,
      cell,
      target,
      sentence: `${groupName} - ${state} x ${style} shows the ${target} drawing`,
      yaml:
        `${groupName}:\n  substitutions:\n    ${cell}: ${target}` +
        `   # itr manifest substitution-set --cell ${cell} --to ${target}`,
    });
    return true;
  }

  /**
   * What a missing cell currently shows: the effective explicit override, the
   * automatic default drawing, or the internal missing marker (`not_drawn`)
   * when no style draws the state.
   */
  substitutionOf(groupName: string, state: string, style: string): string {
    const group = this.groups[groupName];
    if (!group) return "not_drawn";
    const explicit = this.substitutionOverride(groupName, state, style);
    if (explicit !== null) return explicit;
    const fallback = this.defaultStyleOf(groupName);
    if (fallback !== style && this.styleDrawsState(groupName, fallback, state)) return "default";
    return "not_drawn";
  }

  /** Clear a substitution: the cell prefills the default drawing again. */
  unsetSubstitution(groupName: string, cell: string): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    const staged = this.stagedSubstitutions[groupName]?.[cell];
    if (group.substitutions[cell] === undefined) {
      // Nothing on disk: dropping the staged selection restores the prefilled
      // default without emitting an unset write for a row that does not exist.
      if (staged === undefined) return false;
      delete this.stagedSubstitutions[groupName]?.[cell];
      this.stagedOps = this.stagedOps.filter(
        (existing) =>
          !(
            (existing.kind === "substitution" || existing.kind === "substitutionUnset") &&
            existing.group === groupName &&
            existing.cell === cell
          ),
      );
      return true;
    }
    this.stagedSubstitutions[groupName] ??= {};
    this.stagedSubstitutions[groupName][cell] = null;
    this.pushOp({
      kind: "substitutionUnset",
      group: groupName,
      cell,
      sentence: `${groupName} - ${cell} back to the default drawing`,
      yaml:
        `${groupName}:\n  substitutions:\n    # ${cell}: removed` +
        `   # itr manifest substitution-unset --cell ${cell}`,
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
   * State tiles navigate, never assign: opening another state leaves the fixed
   * state->variant map untouched (owner decree). The GTK tile calls the same
   * `openDrawing(group, state, style, surface)` navigation path.
   */
  tapTile(_variant: string): { staged: false } {
    return { staged: false };
  }

  /** Every real row the selected style draws (the bulk-scope reach). */
  private stateRowsForStyle(groupName: string, style: string): Array<{ state: string; variant: string }> {
    return this.tilesForStyle(groupName, style).filter((tile) => tile.hasRow);
  }

  /** True when any staged set/unset remains for `token` in the named layer. */
  private hasStagedTokenInLayer(groupName: string, token: string, scope: PinScope): boolean {
    if (scope === "drawing") {
      for (const pins of Object.values(this.stagedTokens[groupName] ?? {})) {
        if (pins[token] !== undefined && pins[token] !== "") return true;
      }
      for (const tokens of Object.values(this.stagedTokenUnsets[groupName] ?? {})) {
        if (tokens[token] === true) return true;
      }
      return false;
    }
    if (scope === "style") {
      for (const pins of Object.values(this.stagedStyleTokens[groupName] ?? {})) {
        if (pins[token] !== undefined && pins[token] !== "") return true;
      }
      for (const tokens of Object.values(this.stagedStyleTokenUnsets[groupName] ?? {})) {
        if (tokens[token] === true) return true;
      }
      return false;
    }
    const groupSet = this.stagedGroupTokens[groupName]?.[token];
    return (
      (groupSet !== undefined && groupSet !== "") ||
      this.stagedGroupTokenUnsets[groupName]?.[token] === true
    );
  }

  /** Drop the scope hint once its layer holds no pending value for `token`. */
  private reconcilePinScope(groupName: string, token: string): void {
    const scopes = this.stagedPinScopes[groupName];
    if (scopes === undefined) return;
    const scope = scopes[token];
    if (scope === undefined) return;
    if (this.hasStagedTokenInLayer(groupName, token, scope)) return;
    delete scopes[token];
    if (Object.keys(scopes).length === 0) delete this.stagedPinScopes[groupName];
  }

  /**
   * Clear only one variant row's pending pin for a token (drawing layer).
   * Style and group layers are distinct layers and stay intact.
   */
  private clearVariantStagedPin(groupName: string, variant: string, token: string): void {
    const sets = this.stagedTokens[groupName];
    if (sets?.[variant] !== undefined) {
      delete sets[variant][token];
      if (Object.keys(sets[variant]).length === 0) delete sets[variant];
      if (Object.keys(sets).length === 0) delete this.stagedTokens[groupName];
    }
    const unsets = this.stagedTokenUnsets[groupName];
    if (unsets?.[variant] !== undefined) {
      delete unsets[variant][token];
      if (Object.keys(unsets[variant]).length === 0) delete unsets[variant];
      if (Object.keys(unsets).length === 0) delete this.stagedTokenUnsets[groupName];
    }
    this.reconcilePinScope(groupName, token);
  }

  /** Clear only one style's pending set/unset for a token (style layer). */
  private clearStyleStagedPin(groupName: string, style: string, token: string): void {
    const sets = this.stagedStyleTokens[groupName];
    if (sets?.[style] !== undefined) {
      delete sets[style][token];
      if (Object.keys(sets[style]).length === 0) delete sets[style];
      if (Object.keys(sets).length === 0) delete this.stagedStyleTokens[groupName];
    }
    const unsets = this.stagedStyleTokenUnsets[groupName];
    if (unsets?.[style] !== undefined) {
      delete unsets[style][token];
      if (Object.keys(unsets[style]).length === 0) delete unsets[style];
      if (Object.keys(unsets).length === 0) delete this.stagedStyleTokenUnsets[groupName];
    }
    this.reconcilePinScope(groupName, token);
  }

  /** Drop every pending set/unset for one token (its scope is single-valued). */
  private clearStagedPin(groupName: string, token: string): void {
    const sets = this.stagedTokens[groupName];
    if (sets !== undefined) {
      for (const pins of Object.values(sets)) delete pins[token];
    }
    delete this.stagedGroupTokens[groupName]?.[token];
    const styleSets = this.stagedStyleTokens[groupName];
    if (styleSets !== undefined) {
      for (const [style, pins] of Object.entries(styleSets)) {
        delete pins[token];
        if (Object.keys(pins).length === 0) delete styleSets[style];
      }
      if (Object.keys(styleSets).length === 0) delete this.stagedStyleTokens[groupName];
    }
    const unsets = this.stagedTokenUnsets[groupName];
    if (unsets !== undefined) {
      for (const [variant, tokens] of Object.entries(unsets)) {
        delete tokens[token];
        if (Object.keys(tokens).length === 0) delete unsets[variant];
      }
    }
    if (this.stagedGroupTokenUnsets[groupName] !== undefined) {
      delete this.stagedGroupTokenUnsets[groupName][token];
      if (Object.keys(this.stagedGroupTokenUnsets[groupName]).length === 0) {
        delete this.stagedGroupTokenUnsets[groupName];
      }
    }
    const styleUnsets = this.stagedStyleTokenUnsets[groupName];
    if (styleUnsets !== undefined) {
      for (const [style, tokens] of Object.entries(styleUnsets)) {
        delete tokens[token];
        if (Object.keys(tokens).length === 0) delete styleUnsets[style];
      }
    }
    delete this.stagedPinScopes[groupName]?.[token];
  }

  private stageTokenUnset(groupName: string, variant: string, token: string): void {
    this.stagedTokenUnsets[groupName] ??= {};
    this.stagedTokenUnsets[groupName][variant] ??= {};
    this.stagedTokenUnsets[groupName][variant][token] = true;
  }

  private stageGroupTokenUnset(groupName: string, token: string): void {
    this.stagedGroupTokenUnsets[groupName] ??= {};
    this.stagedGroupTokenUnsets[groupName][token] = true;
  }

  private stageStyleTokenUnset(groupName: string, style: string, token: string): void {
    this.stagedStyleTokenUnsets[groupName] ??= {};
    this.stagedStyleTokenUnsets[groupName][style] ??= {};
    this.stagedStyleTokenUnsets[groupName][style][token] = true;
  }

  /** True when the corpus (or a save already committed) pins this variant token. */
  private hasStylePinOnDisk(groupName: string, style: string, token: string): boolean {
    const value = this.groups[groupName]?.styleMappings?.[style]?.[token];
    return value !== undefined && String(value) !== "";
  }

  /** Remove a variant pin (staged set -> drop; disk pin -> stage unset). */
  private removeVariantPin(groupName: string, variant: string, token: string): void {
    const staged = this.stagedTokens[groupName]?.[variant];
    if (staged !== undefined) {
      delete staged[token];
      if (Object.keys(staged).length === 0) delete this.stagedTokens[groupName][variant];
    }
    if (this.hasVariantPinOnDisk(groupName, variant, token)) {
      this.stageTokenUnset(groupName, variant, token);
    }
  }

  /**
   * Delete variant pins for `token` on style rows where the pin merely repeats
   * the new style/group value (the dead-pin rule).
   */
  private cleanupRedundantVariantPins(
    groupName: string,
    style: string,
    token: string,
    value: string,
  ): void {
    if (value === "") return;
    for (const row of this.rowsInStyle(groupName, style)) {
      const pin = this.variantPinState(groupName, row.name, token);
      if (pin !== null && sameMappingValue(token, pin.value, value)) {
        this.removeVariantPin(groupName, row.name, token);
      }
    }
  }

  /**
   * Stage one token at its chosen scope. An empty value is the computed unpin:
   * remove a corpus pin at that scope, cancel a staging-only pin, or no-op when
   * no pin exists anywhere (BUG-007). Style scope is a real persisted
   * `style_mappings[style]` layer (REQ-029).
   */
  private stageScopedToken(
    groupName: string,
    variant: string,
    style: string,
    token: string,
    value: string,
    scope: PinScope,
  ): void {
    this.stagedPinScopes[groupName] ??= {};

    if (value !== "") {
      if (scope === "group") {
        // Group scope keeps its REQ-026 replacement behavior.
        this.stagedTokens[groupName] ??= {};
        this.stagedGroupTokens[groupName] ??= {};
        this.clearStagedPin(groupName, token);
        this.stagedPinScopes[groupName] ??= {};
        this.stagedPinScopes[groupName][token] = "group";
        this.stagedGroupTokens[groupName][token] = value;
        return;
      }
      if (scope === "style") {
        // Style layer: replace this style's pending value and drop redundant
        // variant pins; other layers (group, drawing exceptions) stay.
        this.clearStyleStagedPin(groupName, style, token);
        const group = this.groups[groupName];
        const surface = group?.surface ?? "wallpaper";
        const action = this.stylePinAction(groupName, style, token, value, surface);
        if (action === "set") {
          this.stagedStyleTokens[groupName] ??= {};
          this.stagedStyleTokens[groupName][style] ??= {};
          this.stagedStyleTokens[groupName][style][token] = value;
          this.stagedPinScopes[groupName][token] = "style";
        } else if (action === "unset") {
          this.stageStyleTokenUnset(groupName, style, token);
          this.stagedPinScopes[groupName][token] = "style";
        }
        this.cleanupRedundantVariantPins(groupName, style, token, value);
        return;
      }
      // Drawing layer: supersede only this row's pending variant pin.
      this.clearVariantStagedPin(groupName, variant, token);
      this.stagedTokens[groupName] ??= {};
      this.stagedTokens[groupName][variant] ??= {};
      this.stagedTokens[groupName][variant][token] = value;
      this.stagedPinScopes[groupName] ??= {};
      this.stagedPinScopes[groupName][token] = "drawing";
      return;
    }

    // computed - no pin: only a pin that would still be on disk after Save
    // needs a write. A pin staged earlier this session in the same layer was
    // just cleared.
    if (scope === "group") {
      this.stagedTokens[groupName] ??= {};
      this.stagedGroupTokens[groupName] ??= {};
      this.clearStagedPin(groupName, token);
      if (this.hasGroupPinOnDisk(groupName, token)) {
        this.stageGroupTokenUnset(groupName, token);
        this.stagedPinScopes[groupName] ??= {};
        this.stagedPinScopes[groupName][token] = "group";
      }
      return;
    }
    if (scope === "style") {
      this.clearStyleStagedPin(groupName, style, token);
      if (this.hasStylePinOnDisk(groupName, style, token)) {
        this.stageStyleTokenUnset(groupName, style, token);
        this.stagedPinScopes[groupName] ??= {};
        this.stagedPinScopes[groupName][token] = "style";
      }
      return;
    }
    this.clearVariantStagedPin(groupName, variant, token);
    if (this.hasVariantPinOnDisk(groupName, variant, token)) {
      this.stageTokenUnset(groupName, variant, token);
      this.stagedPinScopes[groupName] ??= {};
      this.stagedPinScopes[groupName][token] = "drawing";
    }
  }

  /** Stage a per-variant placeholder pin set ("" is the computed unpin). */
  stageTokens(groupName: string, variant: string, pins: Record<string, string>): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    this.stagedTokens[groupName] ??= {};
    this.stagedGroupTokens[groupName] ??= {};
    this.stagedPinScopes[groupName] ??= {};
    // Editing this drawing replaces its earlier per-token staging; a token left
    // out of `pins` is computed (the same convention as the placeholder form).
    const previous = new Set([
      ...Object.keys(this.stagedTokens[groupName][variant] ?? {}),
      ...Object.keys(this.stagedTokenUnsets[groupName]?.[variant] ?? {}),
      ...Object.keys(pins),
    ]);
    for (const token of previous) {
      const value = pins[token] === undefined ? "" : String(pins[token]).trim();
      this.stageScopedToken(groupName, variant, "", token, value, "drawing");
    }
    this.syncPinOps(groupName);
    this.mode = "tiles";
    return true;
  }

  /**
   * Stage the placeholder editor's token edits at their chosen scope (REQ-026,
   * REQ-029).
   *
   * One token has exactly one pending scope: switching a token from drawing to
   * style/group (or back) replaces its earlier staging instead of stacking two
   * writes. Style scope is a real persisted `style_mappings[style]` pin (one
   * write), not a bulk of variant pins. The empty value is the computed unpin
   * (BUG-007).
   */
  stageScopedTokens(
    groupName: string,
    variant: string,
    style: string,
    edits: Record<string, TokenEdit>,
  ): boolean {
    const group = this.groups[groupName];
    if (!group) return false;
    for (const [token, edit] of Object.entries(edits)) {
      const value = String(edit.value ?? "").trim();
      if (edit.scope !== "style") continue;
      if (!this.styleScopeAvailable(groupName, style)) return false;
      if (SURFACE_INK_TOKENS.includes(token) && value !== "") return false;
      if (value !== "") {
        if (tokenFamily(token) === "opacity") {
          const number = Number(value);
          if (!Number.isFinite(number) || number < 0 || number > 1) return false;
        } else if (!/^[a-z][a-z0-9_]*$/.test(value)) {
          return false;
        }
      }
    }
    for (const [token, edit] of Object.entries(edits)) {
      this.stageScopedToken(
        groupName,
        variant,
        style,
        token,
        String(edit.value ?? "").trim(),
        edit.scope,
      );
    }
    this.syncPinOps(groupName);
    this.mode = "tiles";
    return true;
  }

  // -- add a placeholder to existing art -----------------------------------

  /** The shapes an "add placeholder" action can target in this row's art. */
  placeholderTargets(groupName: string, variant: string): PlaceholderTarget[] {
    const row = this.groups[groupName]?.variants[variant];
    if (!row) return [];
    const staged = this.stagedPlaceholders[groupName]?.[variant] ?? [];
    const svg = staged.length > 0 ? staged[staged.length - 1].tpl : row.svg;
    return extractShapes(svg).map((shape) => ({
      id: shape.id,
      tag: shape.tag,
      paintAttr: shape.paintAttr,
      value: shape.placeholder !== null ? `{{${shape.placeholder}}}` : (shape.literal ?? ""),
      placeholder: shape.placeholder,
    }));
  }

  /**
   * Style-scope placeholder application (REQ-029 §7): normalize the
   * corresponding shape in every drawing of the style through the existing
   * placeholder rewrite path, delete redundant variant pins, and emit one
   * style rule (or drop it when it repeats the inherited value). Fails loudly
   * before staging anything when a drawing cannot be normalized.
   */
  private addPlaceholderAtStyle(
    args: AddPlaceholderArgs,
    ctx: {
      group: GroupDef;
      row: GroupDef["variants"][string];
      token: string;
      opacity: boolean;
      attr?: OpacityAttr;
      role: string;
      opacityValue: string;
    },
  ): AddPlaceholderResult {
    const groupName = args.group;
    const style = args.style ?? ctx.row.style ?? IMPLICIT_STYLE;
    if (!this.styleScopeAvailable(groupName, style)) {
      return { ok: false, reason: `the ${style} style is not declared by ${groupName}` };
    }
    if (!ctx.opacity && SURFACE_INK_TOKENS.includes(ctx.token) && ctx.role !== "") {
      return { ok: false, reason: `${ctx.token} is automatic surface ink and cannot be style-pinned` };
    }
    const rows = this.rowsInStyle(groupName, style);
    if (!rows.some((row) => row.name === args.variant)) {
      return { ok: false, reason: `${args.variant} is not a drawing of the ${style} style` };
    }
    const dTpl = this.rowTemplateFor(groupName, args.variant, style);
    const dShapes = extractShapes(dTpl);
    const chosen =
      args.shapeId === null
        ? dShapes.filter((shape) => shape.literal !== "none" || shape.placeholder !== null)
        : dShapes.filter((shape) => shape.id === args.shapeId);
    if (chosen.length === 0) {
      return { ok: false, reason: "no shape to insert the token into" };
    }
    type RowEdit = {
      row: GroupDef["variants"][string];
      tpl: string;
      shapeIds: number[];
      oldTokens: Set<string>;
      priorShapes: Array<{ shapeId: number; attr: string; priorRaw: string | null }>;
    };
    const rowEdits: RowEdit[] = [];
    const finalTplByRow = new Map<string, string>();
    for (const row of rows) {
      let tpl = this.rowTemplateFor(groupName, row.name, style);
      const rowShapes = extractShapes(tpl);
      const targetIds: number[] = [];
      if (row.name === args.variant) {
        for (const shape of chosen) targetIds.push(shape.id);
      } else {
        for (const baseShape of chosen) {
          const corresponding = this.correspondingShape(rowShapes, baseShape);
          if (corresponding === null) {
            return {
              ok: false,
              reason:
                `cannot normalize ${groupName}/${row.name}: no corresponding shape ` +
                `for shape ${baseShape.id} in the ${style} style`,
            };
          }
          targetIds.push(corresponding.id);
        }
      }
      const uniqueIds = [...new Set(targetIds)];
      const affected: number[] = [];
      const oldTokens = new Set<string>();
      const priorShapes: Array<{ shapeId: number; attr: string; priorRaw: string | null }> = [];
      for (const targetId of uniqueIds) {
        const shape = rowShapes.find((entry) => entry.id === targetId);
        if (shape === undefined) {
          return {
            ok: false,
            reason: `cannot normalize ${groupName}/${row.name}: shape ${targetId} is missing`,
          };
        }
        if (ctx.opacity) {
          const attr = ctx.attr as OpacityAttr;
          const raw = elementAttrValue(shape.element, attr);
          if (raw === `{{${ctx.token}}}`) continue;
          const oldToken = placeholderInValue(raw);
          const next = withOpacityPlaceholder(tpl, targetId, ctx.token, attr);
          if (next === null) {
            return {
              ok: false,
              reason: `cannot normalize ${groupName}/${row.name}: shape ${targetId} has no ${attr} attribute`,
            };
          }
          priorShapes.push({ shapeId: targetId, attr, priorRaw: raw });
          tpl = next;
          affected.push(targetId);
          if (
            oldToken !== null &&
            oldToken !== ctx.token &&
            !SURFACE_INK_TOKENS.includes(oldToken)
          ) {
            oldTokens.add(oldToken);
          }
        } else {
          if (shape.inheritedFromGroup !== undefined) {
            return {
              ok: false,
              reason:
                `cannot normalize ${groupName}/${row.name}: shape ${targetId} inherits ` +
                `${shape.paintAttr} from an ancestor <g>`,
            };
          }
          if (shape.placeholder === ctx.token) continue;
          const oldToken = shape.placeholder;
          const next = withPaintPlaceholder(tpl, targetId, ctx.token);
          if (next === null) {
            return {
              ok: false,
              reason: `cannot normalize ${groupName}/${row.name}: shape ${targetId} has no paint attribute`,
            };
          }
          priorShapes.push({
            shapeId: targetId,
            attr: shape.paintAttr,
            priorRaw: elementAttrValue(shape.element, shape.paintAttr),
          });
          tpl = next;
          affected.push(targetId);
          if (
            oldToken !== null &&
            oldToken !== ctx.token &&
            !SURFACE_INK_TOKENS.includes(oldToken)
          ) {
            oldTokens.add(oldToken);
          }
        }
      }
      if (affected.length > 0 && !isWellFormedSvg(tpl)) {
        return {
          ok: false,
          reason: `cannot normalize ${groupName}/${row.name}: the edited SVG is not well-formed`,
        };
      }
      finalTplByRow.set(row.name, tpl);
      if (affected.length > 0) {
        rowEdits.push({ row, tpl, shapeIds: affected, oldTokens, priorShapes });
      }
    }

    const undoKey = `${groupName}|${style}|${ctx.token}`;
    const existingUndo = this.styleApplyUndos[undoKey];
    const priorFingerprint = this.styleApplyFingerprint(groupName, ctx.token);
    const undoId = existingUndo?.id ?? `style-apply-${++this.styleApplyUndoSeq}`;
    const undoRecord: StyleApplyUndo = existingUndo ?? {
      id: undoId,
      group: groupName,
      style,
      token: ctx.token,
      stylePinBefore: this.stylePinState(groupName, style, ctx.token)?.value ?? null,
      tokenStaging: this.captureStyleTokenStaging(groupName, ctx.token),
      removedPins: [],
      rows: {},
    };
    for (const edit of rowEdits) {
      const rowRecord =
        undoRecord.rows[edit.row.name] ??
        { variant: edit.row.name, templateRel: edit.row.template, shapes: [] };
      for (const prior of edit.priorShapes) {
        if (
          !rowRecord.shapes.some(
            (shape) => shape.shapeId === prior.shapeId && shape.attr === prior.attr,
          )
        ) {
          rowRecord.shapes.push(prior);
        }
      }
      undoRecord.rows[edit.row.name] = rowRecord;
    }
    const recordRemovedPin = (variant: string, token: string): void => {
      if (token !== ctx.token) {
        if (
          !undoRecord.removedPins.some(
            (pin) => pin.variant === variant && pin.token === token,
          )
        ) {
          const stagedSet = this.stagedTokens[groupName]?.[variant]?.[token];
          const stagedUnset =
            this.stagedTokenUnsets[groupName]?.[variant]?.[token] === true;
          undoRecord.removedPins.push({
            variant,
            token,
            ...(stagedSet !== undefined ? { stagedSet } : {}),
            stagedUnset,
          });
        }
      }
      this.removeVariantPin(groupName, variant, token);
    };

    const surface = ctx.group.surface ?? "wallpaper";
    // Style apply replaces this style's pending rule and the staged variant
    // pins inside the style (normalize); group and other styles stay out of
    // this layer's way.
    this.clearStyleStagedPin(groupName, style, ctx.token);
    for (const row of rows) this.clearVariantStagedPin(groupName, row.name, ctx.token);
    let styleValue = ctx.role;
    let pinAction: "set" | "unset" | "none" = "none";
    if (ctx.opacity) {
      const number = Number(ctx.opacityValue);
      styleValue = String(Math.round(number * 100) / 100);
      pinAction = this.stylePinAction(groupName, style, ctx.token, styleValue, surface);
    } else if (ctx.role !== "" && !SURFACE_INK_TOKENS.includes(ctx.token)) {
      pinAction = this.stylePinAction(groupName, style, ctx.token, ctx.role, surface);
    }
    if (pinAction === "set") {
      this.stagedStyleTokens[groupName] ??= {};
      this.stagedStyleTokens[groupName][style] ??= {};
      this.stagedStyleTokens[groupName][style][ctx.token] = styleValue;
      this.stagedPinScopes[groupName] ??= {};
      this.stagedPinScopes[groupName][ctx.token] = "style";
    } else if (pinAction === "unset") {
      this.stageStyleTokenUnset(groupName, style, ctx.token);
      this.stagedPinScopes[groupName] ??= {};
      this.stagedPinScopes[groupName][ctx.token] = "style";
    }

    const lowerValue =
      pinAction === "set"
        ? styleValue
        : this.inheritedTokenValue(groupName, ctx.token, surface);
    for (const row of rows) {
      const finalTpl = finalTplByRow.get(row.name) ?? this.rowTemplateFor(groupName, row.name, style);
      const finalTokens = new Set(tokenList(finalTpl));
      const edit = rowEdits.find((entry) => entry.row.name === row.name);
      if (edit !== undefined) {
        for (const oldToken of edit.oldTokens) {
          if (oldToken === ctx.token) continue;
          if (!finalTokens.has(oldToken)) {
            recordRemovedPin(row.name, oldToken);
          }
        }
      }
      if (lowerValue !== undefined) {
        const variantPin = this.variantPinState(groupName, row.name, ctx.token);
        if (
          variantPin !== null &&
          sameMappingValue(ctx.token, variantPin.value, lowerValue)
        ) {
          recordRemovedPin(row.name, ctx.token);
        }
      }
    }

    for (const edit of rowEdits) {
      this.stagedPlaceholders[groupName] ??= {};
      this.stagedPlaceholders[groupName][edit.row.name] ??= [];
      const op: StagedOp = {
        kind: "placeholder",
        group: groupName,
        variant: edit.row.name,
        sentence:
          `${groupName} - the ${style} style normalizes ` +
          `${edit.shapeIds.length === 1 ? `shape ${edit.shapeIds[0]}` : `${edit.shapeIds.length} shapes`}` +
          ` on ${edit.row.name}`,
        yaml:
          `# ${edit.row.template}\n` +
          edit.shapeIds
            .map(
              (id) =>
                `# itr template set-placeholder ${edit.row.template} --shape ${id} --name ${ctx.token}` +
                `${ctx.opacity ? ` --attr ${ctx.attr}` : ""}`,
            )
            .join("\n"),
      };
      this.stagedPlaceholders[groupName][edit.row.name].push({
        token: ctx.token,
        shapeIds: [...edit.shapeIds],
        templateRel: edit.row.template,
        tpl: edit.tpl,
        ...(ctx.attr === undefined ? {} : { attr: ctx.attr }),
        undoId,
        op,
      });
      this.pushOp(op);
    }
    this.syncPinOps(groupName);
    if (
      existingUndo === undefined &&
      this.styleApplyFingerprint(groupName, ctx.token) !== priorFingerprint
    ) {
      this.styleApplyUndos[undoKey] = undoRecord;
    }
    return {
      ok: true,
      shapeIds: chosen.map((shape) => shape.id),
      drawings: rows.length,
      svgWrites: rowEdits.length,
    };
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
    const opacity = token.startsWith("OPACITY_");
    const attr = opacity ? (args.attr ?? "fill-opacity") : undefined;
    if (opacity && (attr === undefined || !OPACITY_ATTRS.includes(attr))) {
      return { ok: false, reason: "an OPACITY_* token needs fill-opacity, stroke-opacity or opacity" };
    }
    if (!opacity && args.attr !== undefined) {
      return { ok: false, reason: "a COLOR_* token is written to fill/stroke, not an opacity attribute" };
    }
    const role = String(args.role ?? "").trim();
    const styleScope = args.scope === "style";
    if (!opacity && SURFACE_INK_TOKENS.includes(token)) {
      if (role !== "") {
        return {
          ok: false,
          reason: `${token} is automatic surface ink and cannot be mapped to a palette role`,
        };
      }
      if (!styleScope && args.pin !== false) {
        return {
          ok: false,
          reason: `${token} is automatic surface ink; insert it without a role pin`,
        };
      }
    }
    if (!opacity && role !== "" && !/^[a-z][a-z0-9_]*$/.test(role)) {
      return { ok: false, reason: `'${role}' is not a palette role name` };
    }
    const opacityValue = opacity ? String(args.value ?? "1").trim() : "";
    if (opacity) {
      const number = Number(opacityValue);
      if (!Number.isFinite(number) || number < 0 || number > 1) {
        return { ok: false, reason: "an OPACITY_* value must be a number from 0 to 1" };
      }
    }
    if (styleScope) {
      return this.addPlaceholderAtStyle(args, {
        group,
        row,
        token,
        opacity,
        ...(attr === undefined ? {} : { attr }),
        role,
        opacityValue,
      });
    }
    const stagedBefore = this.stagedPlaceholders[args.group]?.[args.variant] ?? [];
    const baseTpl = stagedBefore.length > 0 ? stagedBefore[stagedBefore.length - 1].tpl : row.svg;
    const shapes = extractShapes(baseTpl);
    const chosen =
      args.shapeId === null
        ? shapes.filter((shape) => shape.literal !== "none" || shape.placeholder !== null)
        : shapes.filter((shape) => shape.id === args.shapeId);
    if (chosen.length === 0) {
      return { ok: false, reason: "no shape to insert the token into" };
    }
    let tpl = baseTpl;
    const shapeIds: number[] = [];
    const inherited: string[] = [];
    for (const shape of chosen) {
      // Paint inherited from an ancestor <g> is refused (it would change every
      // sibling); an opacity attribute is shape-local and is always writable.
      if (!opacity && shape.inheritedFromGroup !== undefined) {
        inherited.push(`shape ${shape.id} inherits ${shape.paintAttr} from an ancestor <g>`);
        continue;
      }
      const next = opacity
        ? withOpacityPlaceholder(tpl, shape.id, token, attr as OpacityAttr)
        : withPaintPlaceholder(tpl, shape.id, token);
      if (next === null) continue;
      tpl = next;
      shapeIds.push(shape.id);
    }
    if (shapeIds.length === 0) {
      return {
        ok: false,
        reason:
          inherited.length > 0
            ? `${inherited.join("; ")}; add the paint attribute in the source art first (refusing to override it invisibly)`
            : "the chosen shape has no paint attribute",
      };
    }
    if (!isWellFormedSvg(tpl)) {
      return { ok: false, reason: "the edited SVG is no longer well-formed; nothing staged" };
    }
    this.stagedPlaceholders[args.group] ??= {};
    this.stagedPlaceholders[args.group][args.variant] ??= [];
    const op: StagedOp = {
      kind: "placeholder",
      group: args.group,
      variant: args.variant,
      sentence:
        `${args.group} - inserted {{${token}}} at ` +
        `${shapeIds.length === 1 ? `shape ${shapeIds[0]}` : `${shapeIds.length} shapes`}` +
        `${opacity ? ` (${attr})` : ""}`,
      yaml:
        `# ${row.template}\n` +
        shapeIds
          .map(
            (id) =>
              `# itr template set-placeholder ${row.template} --shape ${id} --name ${token}` +
              `${opacity ? ` --attr ${attr}` : ""}`,
          )
          .join("\n"),
    };
    this.stagedPlaceholders[args.group][args.variant].push({
      token,
      shapeIds,
      templateRel: row.template,
      tpl,
      ...(attr === undefined ? {} : { attr }),
      op,
    });
    this.pushOp(op);
    if (args.pin !== false && (opacity || role !== "")) {
      // The insert's pin is a fresh drawing-scope edit: it supersedes this
      // row's pending variant set/unset for the token only. Style and group
      // layers for the token are separate layers and stay intact.
      this.clearVariantStagedPin(args.group, args.variant, token);
      this.stagedTokens[args.group] ??= {};
      this.stagedTokens[args.group][args.variant] ??= {};
      this.stagedTokens[args.group][args.variant][token] = opacity ? opacityValue : role;
      this.stagedPinScopes[args.group] ??= {};
      this.stagedPinScopes[args.group][token] = "drawing";
      this.pushTokensOp(args.group, args.variant);
    }
    return { ok: true, shapeIds };
  }

  /** Rebuild one group's pin ops from the staging maps (drawing, style, group). */
  private syncPinOps(groupName: string): void {
    const pinKinds: ReadonlyArray<OpKind> = [
      "tokens",
      "groupPin",
      "stylePin",
      "pinUnset",
      "groupPinUnset",
      "stylePinUnset",
    ];
    this.stagedOps = this.stagedOps.filter(
      (op) => op.group !== groupName || !pinKinds.includes(op.kind),
    );
    for (const [variant, pins] of Object.entries(this.stagedTokens[groupName] ?? {})) {
      const active = Object.entries(pins).filter(([, value]) => value !== "");
      if (active.length === 0) continue;
      const row =
        `- { name: ${variant}` +
        `, color_mappings: { ${active.map(([t, v]) => `${t}: ${v}`).join(", ")} } }`;
      this.stagedOps.push({
        kind: "tokens",
        group: groupName,
        variant,
        sentence: `${groupName} - ${variant} placeholders pinned: ${active
          .map(([t, v]) => `${t} -> ${v}`)
          .join(", ")}`,
        yaml: `${groupName}:\n  variants:\n    ${row}   # itr mapping set --variant`,
      });
    }
    for (const [variant, tokens] of Object.entries(this.stagedTokenUnsets[groupName] ?? {})) {
      for (const token of Object.keys(tokens)) {
        this.stagedOps.push({
          kind: "pinUnset",
          group: groupName,
          variant,
          token,
          sentence: `${groupName} - ${variant} unpins ${token} (computed ink wins)`,
          yaml:
            `${groupName}:\n  variants:\n    - { name: ${variant}, color_mappings: { ${token}: <removed> } }` +
            `   # itr mapping unset --variant ${variant} --placeholder ${token}`,
        });
      }
    }
    for (const [token, value] of Object.entries(this.stagedGroupTokens[groupName] ?? {})) {
      if (value === "") continue;
      this.stagedOps.push({
        kind: "groupPin",
        group: groupName,
        token,
        value,
        sentence: `${groupName} - every style and state pins ${token} -> ${value}`,
        yaml:
          `${groupName}:\n  color_mappings:\n    ${token}: ${value}` +
          `   # itr mapping set --icon ${groupName} --placeholder ${token} --token ${value}`,
      });
    }
    for (const token of Object.keys(this.stagedGroupTokenUnsets[groupName] ?? {})) {
      this.stagedOps.push({
        kind: "groupPinUnset",
        group: groupName,
        token,
        sentence: `${groupName} - every style and state unpins ${token} (computed ink wins)`,
        yaml:
          `${groupName}:\n  color_mappings:\n    # ${token}: removed` +
          `   # itr mapping unset --icon ${groupName} --placeholder ${token}`,
      });
    }
    for (const [style, pins] of Object.entries(this.stagedStyleTokens[groupName] ?? {})) {
      for (const [token, value] of Object.entries(pins)) {
        if (value === "") continue;
        this.stagedOps.push({
          kind: "stylePin",
          group: groupName,
          style,
          token,
          value,
          sentence: `${groupName} - the ${style} style pins ${token} -> ${value}`,
          yaml:
            `${groupName}:\n  style_mappings:\n    ${style}:\n      ${token}: ${value}` +
            `   # itr mapping set --icon ${groupName} --style ${style} --placeholder ${token} --token ${value}`,
        });
      }
    }
    for (const [style, tokens] of Object.entries(this.stagedStyleTokenUnsets[groupName] ?? {})) {
      for (const token of Object.keys(tokens)) {
        this.stagedOps.push({
          kind: "stylePinUnset",
          group: groupName,
          style,
          token,
          sentence: `${groupName} - the ${style} style unpins ${token} (inherits the group/default)`,
          yaml:
            `${groupName}:\n  style_mappings:\n    ${style}:\n      # ${token}: removed` +
            `   # itr mapping unset --icon ${groupName} --style ${style} --placeholder ${token}`,
        });
      }
    }
  }

  /** Kept for the add-placeholder path: refresh this group's pin ops. */
  private pushTokensOp(groupName: string, _variant: string): void {
    this.syncPinOps(groupName);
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
    const staged = this.stagedStyles[groupName]?.[style] === true;
    const declared = group.styles.includes(style);
    if (!staged && !declared) return false;
    if (!isWellFormedSvg(rawSvg)) return false;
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
        `, template: ${groupName}/${state}/${style}/icon.svg, output: ${groupName}-${style}-${state}.svg }`,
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
    if (!isValidName(name)) return false;
    if (!isWellFormedSvg(rawSvg)) return false;
    const template = env?.COLOR_FOREGROUND === "COLOR_FOREGROUND" ? tokenizeForeground(rawSvg) : rawSvg;
    this.imported[groupName] ??= {};
    this.imported[groupName][name] = { tpl: template, env: { ...(env ?? {}) } };
    const params = rowMappings(env ?? {});
    const newGroup = this.newGroups[groupName];
    const styleForPath = this.stylesOf(groupName)[0] ?? IMPLICIT_STYLE;
    this.pushOp({
      kind: "import",
      group: groupName,
      variant: name,
      sentence: `imported ${name} into ${newGroup ? `new category ${groupName}` : groupName}`,
      yaml:
        (newGroup
          ? `${groupName}:\n  surface: ${newGroup.surface}\n  serves: [${newGroup.serves.join(", ")}]\n`
          : "") +
        `${groupName}:\n  variants:\n    - { name: ${name}, state: ${name}, template: ${groupName}/${name}/${styleForPath}/icon.svg,` +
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
      categoryStyles: {},
      substitutions: {},
      states: {},
      cells: {},
      variants: {},
      groupPins: {},
      styleMappings: {},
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

  beginDrop(): ManagerModel {
    const slot = this.slot(this.activeSlotId) ?? this.slots[0];
    this.importTarget = { group: slot.group, surface: slot.surface };
    this.proposal = EMPTY_PROPOSAL;
    this.mode = "drop";
    return this.manager();
  }

  beginStyleDrop(groupName: string, surface: Surface, style: string): ManagerModel {
    this.importTarget = { group: groupName, surface, style };
    this.proposal = EMPTY_PROPOSAL;
    this.mode = "drop";
    return this.manager();
  }

  beginNewGroup(): ManagerModel {
    this.mode = "newgroup";
    return this.manager();
  }

  beginNewStyle(): ManagerModel {
    this.mode = "newstyle";
    return this.manager();
  }

  beginImportSearch(): ManagerModel {
    this.mode = "import0";
    return this.manager();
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

  /**
   * Capture the exact staging state before one immediate apply (REQ-031).
   * The UI keeps this for its inline Revert; restoring it cancels only that
   * apply without touching the corpus, saved baseline or other staging.
   */
  captureStaging(): WorkbenchStagingSnapshot {
    return {
      stagedOps: this.stagedOps.map((op) => ({ ...op })),
      stagedTokens: cloneStaging(this.stagedTokens),
      stagedGroupTokens: cloneStaging(this.stagedGroupTokens),
      stagedStyleTokens: cloneStaging(this.stagedStyleTokens),
      stagedTokenUnsets: cloneStaging(this.stagedTokenUnsets),
      stagedGroupTokenUnsets: cloneStaging(this.stagedGroupTokenUnsets),
      stagedStyleTokenUnsets: cloneStaging(this.stagedStyleTokenUnsets),
      stagedPinScopes: cloneStaging(this.stagedPinScopes),
      stagedPlaceholders: cloneStaging(this.stagedPlaceholders),
    };
  }

  /** Restore a snapshot from `captureStaging()` verbatim (the revert path). */
  restoreStaging(snapshot: WorkbenchStagingSnapshot): void {
    this.stagedOps = snapshot.stagedOps.map((op) => ({ ...op }));
    this.stagedTokens = cloneStaging(snapshot.stagedTokens);
    this.stagedGroupTokens = cloneStaging(snapshot.stagedGroupTokens);
    this.stagedStyleTokens = cloneStaging(snapshot.stagedStyleTokens);
    this.stagedTokenUnsets = cloneStaging(snapshot.stagedTokenUnsets);
    this.stagedGroupTokenUnsets = cloneStaging(snapshot.stagedGroupTokenUnsets);
    this.stagedStyleTokenUnsets = cloneStaging(snapshot.stagedStyleTokenUnsets);
    this.stagedPinScopes = cloneStaging(snapshot.stagedPinScopes);
    this.stagedPlaceholders = cloneStaging(snapshot.stagedPlaceholders);
  }

  discard(): void {
    this.stagedOps = [];
    this.imported = {};
    this.newGroups = {};
    this.stagedStyles = {};
    this.stagedStyleArt = {};
    this.stagedTokens = {};
    this.stagedGroupTokens = {};
    this.stagedStyleTokens = {};
    this.stagedTokenUnsets = {};
    this.stagedGroupTokenUnsets = {};
    this.stagedStyleTokenUnsets = {};
    this.stagedPinScopes = {};
    this.stagedSurfaceStyles = {};
    this.stagedDefaultStyles = {};
    this.stagedCategoryStyles = {};
    this.stagedSubstitutions = {};
    this.stagedPlaceholders = {};
    this.styleApplyUndos = {};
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
   * Save: validate the WHOLE plan first, then write the authoring checkout
   * (staged rows only), fire `icme.saved`, let the runtime regenerate, then
   * refresh. Staging is cleared only after the write succeeds.
   *
   * Refusal semantics: a missing writer, an mtime change, or any preflight
   * issue is a failure that leaves staging intact. A writer refusal reports
   * the steps that already landed so a retry is safe and never silent.
   */
  async save(
    writer?: SaveWriter,
    options: { iconsYaml?: string; templateRoot?: string } = {},
  ): Promise<SaveResult> {
    this.pipeline = [];
    if (writer === undefined) {
      return {
        ok: false,
        pipeline: [],
        error: "save refused: no write executor is attached (nothing was written)",
      };
    }
    const changed = this.changedOnDisk();
    if (changed.length > 0) {
      return {
        ok: false,
        pipeline: [],
        error:
          `save refused: ${changed.join(", ")} changed on disk since load. ` +
          "Reload to continue (staging is intact).",
      };
    }
    const plan: SavePlan = { ops: this.ops(), writes: this.writeInstructions() };
    const issues = this.preflight(plan.writes, options.templateRoot ?? this.snapshot?.templateRoot);
    if (issues.length > 0) {
      return {
        ok: false,
        pipeline: [],
        error: `save refused before writing: ${issues.join("; ")} (staging is intact)`,
      };
    }

    const applied: string[] = [];
    let report: SaveReport | void = undefined;
    this.busy = true;
    this.onBusy?.(true);
    try {
      this.pipeline.push("writing");
      report = await writer.apply(plan, (step) => {
        applied.push(`${step.kind}: ${step.label}`);
      });
      this.pipeline.push("saved");
      this.pipeline.push("regenerating");
      this.pipeline.push("refreshed");
      this.commit();
      return {
        ok: true,
        pipeline: this.lastPipeline(),
        applied,
        warnings: report?.warnings ?? [],
      };
    } catch (error) {
      return {
        ok: false,
        pipeline: this.lastPipeline(),
        applied,
        error: String(error),
      };
    } finally {
      this.busy = false;
      this.onBusy?.(false);
    }
  }

  /**
   * Where a (state, style) art load lands: the existing row when the cell is
   * already drawn (template rewrite only), else a new `<state>-<style>` row.
   *
   * With an owner list, a shared template is copy-on-write: the edited row
   * moves to `<group>/<row>/<style>/icon.svg`. An existing row cannot be
   * repointed by itr v0.5.0 (there is no set-variant-template verb), so that
   * case is refused by `preflight` instead of silently overwriting siblings.
   */
  private styleArtTarget(
    groupName: string,
    style: string,
    state: string,
    owners: ReadonlyArray<TemplateOwner> = [],
    reserved: Set<string> = new Set(),
  ): {
    rowName: string;
    style?: string;
    templateRel: string;
    outputRel: string;
    existing: boolean;
    copy: boolean;
    blocked?: string;
  } {
    const group = this.groups[groupName];
    const declared = this.willDeclareStyles(groupName);
    const existingName = group ? (group.cells[state]?.[style] ?? group.cells[state]?.[stylesOf(group)[0]]) : undefined;
    const existing = group?.variants[`${state}-${style}`] ?? (existingName ? group?.variants[existingName] : undefined);
    if (existing && existing.style === style) {
      const decision = resolveTemplateTarget({
        requestedRel: existing.template,
        group: groupName,
        rowName: existing.name,
        style: existing.style,
        owners,
        reserved,
      });
      if (decision.kind === "refuse") {
        return { ...baseTarget(existing.name, existing.style, existing.template, existing.output, true), copy: false, blocked: decision.reason };
      }
      if (decision.kind === "copy") {
        return {
          ...baseTarget(existing.name, existing.style, decision.rel, existing.output, true),
          copy: true,
          blocked:
            `shared template '${existing.template}' is used by more than one row and ` +
            `itr v0.5.0 has no set-variant-template verb to repoint '${existing.name}'; ` +
            "give the row its own template in the corpus first",
        };
      }
      return { ...baseTarget(existing.name, existing.style, existing.template, existing.output, true), copy: false };
    }
    const rowName = declared.length > 0 ? `${state}-${style}` : state;
    const rowStyle = declared.length > 0 ? style : undefined;
    const templateStyle = declared.length > 0 ? style : IMPLICIT_STYLE;
    const requested = `${groupName}/${state}/${templateStyle}/icon.svg`;
    const target = baseTarget(rowName, rowStyle, requested, `${groupName}-${style}-${state}.svg`, false);
    const decision = resolveTemplateTarget({
      requestedRel: requested,
      group: groupName,
      rowName,
      style: rowStyle,
      owners,
      reserved,
    });
    if (decision.kind === "refuse") return { ...target, copy: false, blocked: decision.reason };
    if (decision.kind === "copy") return { ...target, templateRel: decision.rel, copy: true };
    return { ...target, copy: false };
  }

  /** The styles a group will declare once this save lands. */
  private willDeclareStyles(groupName: string): string[] {
    const group = this.groups[groupName];
    if (!group) return [];
    return [...new Set([...group.styles, ...Object.keys(this.stagedStyles[groupName] ?? {})])];
  }

  /** Every row the loaded corpus draws (the shared-template owner set). */
  private corpusOwners(): TemplateOwner[] {
    const owners: TemplateOwner[] = [];
    for (const group of Object.values(this.groups)) {
      for (const row of Object.values(group.variants)) {
        owners.push({ group: group.group, variant: row.name, templateRel: row.template });
      }
    }
    return owners;
  }

  /**
   * The typed write plan, in an order that is valid at every step AND cannot
   * overwrite art before a refusing verb:
   *
   *   groups -> styles -> surface styles -> variant rows -> deletes ->
   *   template files -> placeholders -> pins
   *
   * Template files are LAST among the file/row writes because `add-variant`
   * and `delete-variant` are the verbs that can refuse; a refusal now leaves
   * every existing template byte-identical. Placeholder rewrites still follow
   * the template write they depend on, and pins follow both.
   */
  writeInstructions(): WriteInstruction[] {
    const writes: WriteInstruction[] = [];
    const templates: WriteInstruction[] = [];
    const owners = this.corpusOwners();
    const reserved = new Set<string>();
    this.plannedStyleTargets = {};
    this.plannedImportTargets = {};
    this.preflightNotes = [];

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

    for (const [group, style] of Object.entries(this.stagedDefaultStyles)) {
      writes.push({ kind: "defaultStyle", group, style });
    }

    for (const [group, categories] of Object.entries(this.stagedCategoryStyles)) {
      for (const [category, style] of Object.entries(categories)) {
        const resolved = category as "bar" | "panel";
        if (style === null) writes.push({ kind: "categoryStyleUnset", group, category: resolved });
        else writes.push({ kind: "categoryStyle", group, category: resolved, style });
      }
    }

    for (const [group, cells] of Object.entries(this.stagedSubstitutions)) {
      for (const [cell, target] of Object.entries(cells)) {
        if (target === null) writes.push({ kind: "substitutionUnset", group, cell });
        else writes.push({ kind: "substitution", group, cell, target });
      }
    }

    for (const [groupName, styles] of Object.entries(this.stagedStyleArt)) {
      for (const [style, art] of Object.entries(styles)) {
        for (const [state, loaded] of Object.entries(art)) {
          const target = this.styleArtTarget(groupName, style, state, owners, reserved);
          this.plannedStyleTargets[`${groupName}|${style}|${state}`] = {
            rowName: target.rowName,
            style: target.style,
            templateRel: target.templateRel,
            outputRel: target.outputRel,
            existing: target.existing,
          };
          if (target.blocked !== undefined) {
            this.preflightNotes.push(target.blocked);
            continue;
          }
          reserved.add(target.templateRel);
          owners.push({ group: groupName, variant: target.rowName, templateRel: target.templateRel });
          templates.push({
            kind: "template",
            group: groupName,
            variant: target.rowName,
            templateRel: target.templateRel,
            svg: loaded.tpl,
          });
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
      const templateStyle = style ?? IMPLICIT_STYLE;
      for (const [variant, art] of Object.entries(variants)) {
        const requested = `${groupName}/${variant}/${templateStyle}/icon.svg`;
        const decision = resolveTemplateTarget({
          requestedRel: requested,
          group: groupName,
          rowName: variant,
          style,
          owners,
          reserved,
        });
        const templateRel = decision.kind === "copy" ? decision.rel : requested;
        const outputRel = `${groupName}-${variant}.svg`;
        if (decision.kind === "refuse") {
          this.preflightNotes.push(decision.reason);
          continue;
        }
        reserved.add(templateRel);
        owners.push({ group: groupName, variant, templateRel });
        this.plannedImportTargets[`${groupName}|${variant}`] = { templateRel, outputRel };
        templates.push({ kind: "template", group: groupName, variant, templateRel, svg: art.tpl });
        writes.push({
          kind: "variant",
          group: groupName,
          variant,
          state: variant,
          style,
          templateRel,
          outputRel,
          mappings: rowMappings(art.env),
        });
      }
    }

    for (const op of this.stagedOps) {
      if (op.kind === "delete" && op.variant !== undefined) {
        writes.push({ kind: "delete", group: op.group, variant: op.variant });
      }
    }

    writes.push(...templates);

    for (const [groupName, variants] of Object.entries(this.stagedPlaceholders)) {
      for (const [variant, specs] of Object.entries(variants)) {
        for (const spec of specs) {
          writes.push({
            kind: "placeholder",
            group: groupName,
            variant,
            templateRel: spec.templateRel,
            shapeIds: [...spec.shapeIds],
            token: spec.token,
            ...(spec.attr === undefined ? {} : { attr: spec.attr }),
          });
        }
      }
    }

    for (const [groupName, variants] of Object.entries(this.stagedTokens)) {
      for (const [variant, pins] of Object.entries(variants)) {
        for (const [token, value] of Object.entries(pins)) {
          if (value !== "") writes.push({ kind: "pin", group: groupName, variant, token, value });
        }
      }
    }
    // Unsets follow the sets so a set -> computed edit ends on the unset for
    // that target (the staging maps already hold at most one of the two).
    for (const [groupName, variants] of Object.entries(this.stagedTokenUnsets)) {
      for (const [variant, tokens] of Object.entries(variants)) {
        for (const token of Object.keys(tokens)) {
          writes.push({ kind: "pinUnset", group: groupName, variant, token });
        }
      }
    }
    for (const [groupName, pins] of Object.entries(this.stagedGroupTokens)) {
      for (const [token, value] of Object.entries(pins)) {
        if (value !== "") writes.push({ kind: "groupPin", group: groupName, token, value });
      }
    }
    for (const [groupName, tokens] of Object.entries(this.stagedGroupTokenUnsets)) {
      for (const token of Object.keys(tokens)) {
        writes.push({ kind: "groupPinUnset", group: groupName, token });
      }
    }
    for (const [groupName, styles] of Object.entries(this.stagedStyleTokens)) {
      for (const [style, pins] of Object.entries(styles)) {
        for (const [token, value] of Object.entries(pins)) {
          if (value !== "") writes.push({ kind: "stylePin", group: groupName, style, token, value });
        }
      }
    }
    for (const [groupName, styles] of Object.entries(this.stagedStyleTokenUnsets)) {
      for (const [style, tokens] of Object.entries(styles)) {
        for (const token of Object.keys(tokens)) {
          writes.push({ kind: "stylePinUnset", group: groupName, style, token });
        }
      }
    }
    return writes;
  }

  /**
   * Validate the entire plan before the first write. Returns named issues; an
   * empty array means the writer may apply it. Covers the grammar, duplicates
   * against the corpus AND this plan, template containment and shared-file
   * overwrite protection.
   */
  preflight(writes: WriteInstruction[], templateRoot?: string): string[] {
    const issues: string[] = [...this.preflightNotes];
    const seenVariants = new Map<string, string>(); // group/name -> cell
    const seenCells = new Map<string, string>();
    const seenStyles = new Set<string>();
    const seenGroups = new Set<string>();
    const templateWrites = new Map<string, number>();

    const owners = this.corpusOwners();
    const ownerIndex = new Map<string, string[]>();
    for (const owner of owners) {
      const key = owner.templateRel;
      const list = ownerIndex.get(key);
      const label = `${owner.group}/${owner.variant}`;
      if (list === undefined) ownerIndex.set(key, [label]);
      else list.push(label);
    }
    for (const write of writes) {
      if (write.kind === "variant") {
        const label = `${write.group}/${write.variant}`;
        owners.push({ group: write.group, variant: write.variant, templateRel: write.templateRel });
        const used = ownerIndex.get(write.templateRel);
        if (used === undefined) ownerIndex.set(write.templateRel, [label]);
        else used.push(label);
      }
    }

    for (const write of writes) {
      switch (write.kind) {
        case "group": {
          if (!isValidName(write.group)) issues.push(`unsafe group name '${write.group}'`);
          if (seenGroups.has(write.group)) issues.push(`duplicate new group '${write.group}'`);
          seenGroups.add(write.group);
          const existing = this.groups[write.group];
          if (existing !== undefined && existing.shell !== true) {
            issues.push(`group '${write.group}' already exists`);
          }
          break;
        }
        case "style": {
          if (!isValidName(write.group)) issues.push(`unsafe group name '${write.group}'`);
          if (!isValidName(write.style)) issues.push(`unsafe style name '${write.style}'`);
          const key = `${write.group}/${write.style}`;
          if (seenStyles.has(key)) issues.push(`duplicate style '${key}'`);
          seenStyles.add(key);
          if (this.groups[write.group]?.styles.includes(write.style)) {
            issues.push(`style '${key}' is already declared`);
          }
          break;
        }
        case "surfaceStyle":
        case "surfaceStyleUnset":
          if (!isValidName(write.group)) issues.push(`unsafe group name '${write.group}'`);
          if (write.kind === "surfaceStyle" && !isValidName(write.style)) {
            issues.push(`unsafe style name '${write.style}'`);
          }
          break;
        case "variant": {
          if (!isValidName(write.group)) issues.push(`unsafe group name '${write.group}'`);
          if (!isValidName(write.variant)) issues.push(`unsafe variant name '${write.variant}'`);
          if (!isValidName(write.state)) issues.push(`unsafe state name '${write.state}'`);
          if (write.style !== undefined && !isValidName(write.style)) {
            issues.push(`unsafe style name '${write.style}'`);
          }
          if (!OUTPUT_RE.test(write.outputRel)) issues.push(`unsafe output name '${write.outputRel}'`);
          if (!this.validateTemplateRel(write.templateRel, templateRoot, issues)) break;
          const nameKey = `${write.group}/${write.variant}`;
          if (seenVariants.has(nameKey)) issues.push(`duplicate variant '${nameKey}' in this plan`);
          if (this.groups[write.group]?.variants[write.variant] !== undefined) {
            issues.push(`variant '${nameKey}' already exists in the corpus`);
          }
          seenVariants.set(nameKey, write.state);
          const cellKey = `${write.group}/${write.state}/${write.style ?? ""}`;
          if (seenCells.has(cellKey)) issues.push(`duplicate (state, style) cell '${cellKey}' in this plan`);
          seenCells.set(cellKey, nameKey);
          if (this.findCell(write.group, write.state, write.style) !== undefined) {
            issues.push(
              `(state, style) cell '${write.group}/${write.state}/${write.style ?? ""}' already exists`,
            );
          }
          break;
        }
        case "template": {
          if (!this.validateTemplateRel(write.templateRel, templateRoot, issues)) break;
          const count = (templateWrites.get(write.templateRel) ?? 0) + 1;
          templateWrites.set(write.templateRel, count);
          if (count > 1) issues.push(`template '${write.templateRel}' is written twice in this plan`);
          const users = (ownerIndex.get(write.templateRel) ?? []).filter(
            (user) => user !== `${write.group}/${write.variant ?? ""}`,
          );
          if (users.length > 0) {
            issues.push(
              `shared template '${write.templateRel}' is also drawn by ${users.join(", ")}; ` +
                "refusing to overwrite it (copy-on-write could not repoint this row)",
            );
          }
          break;
        }
        case "placeholder": {
          if (!isValidName(write.group)) issues.push(`unsafe group name '${write.group}'`);
          if (!isValidName(write.variant)) issues.push(`unsafe variant name '${write.variant}'`);
          if (!this.validateTemplateRel(write.templateRel, templateRoot, issues)) break;
          if (write.shapeIds.length === 0) issues.push(`placeholder '${write.token}' has no shapes`);
          const opacity = tokenFamily(write.token) === "opacity";
          if (opacity && (write.attr === undefined || !OPACITY_ATTRS.includes(write.attr))) {
            issues.push(`opacity placeholder '${write.token}' needs a fill-opacity/stroke-opacity/opacity attribute`);
          }
          if (!opacity && write.attr !== undefined) {
            issues.push(`placeholder '${write.token}' is not an opacity token but names an opacity attribute`);
          }
          const users = (ownerIndex.get(write.templateRel) ?? []).filter(
            (user) => user !== `${write.group}/${write.variant}`,
          );
          if (users.length > 0) {
            issues.push(
              `shared template '${write.templateRel}' is also drawn by ${users.join(", ")}; ` +
                "a placeholder edit would change every row",
            );
          }
          break;
        }
        case "pin":
          if (!isValidName(write.group)) issues.push(`unsafe group name '${write.group}'`);
          if (!isValidName(write.variant)) issues.push(`unsafe variant name '${write.variant}'`);
          break;
        case "groupPin":
          if (!isValidName(write.group)) issues.push(`unsafe group name '${write.group}'`);
          if (!/^[A-Z][A-Z0-9_]*$/.test(write.token)) {
            issues.push(`unsafe placeholder token '${write.token}'`);
          }
          break;
        case "pinUnset":
          if (!isValidName(write.group)) issues.push(`unsafe group name '${write.group}'`);
          if (!isValidName(write.variant)) issues.push(`unsafe variant name '${write.variant}'`);
          if (!/^[A-Z][A-Z0-9_]*$/.test(write.token)) {
            issues.push(`unsafe placeholder token '${write.token}'`);
          }
          break;
        case "groupPinUnset":
          if (!isValidName(write.group)) issues.push(`unsafe group name '${write.group}'`);
          if (!/^[A-Z][A-Z0-9_]*$/.test(write.token)) {
            issues.push(`unsafe placeholder token '${write.token}'`);
          }
          break;
        case "stylePin":
        case "stylePinUnset": {
          if (!isValidName(write.group)) issues.push(`unsafe group name '${write.group}'`);
          if (!isValidName(write.style)) issues.push(`unsafe style name '${write.style}'`);
          if (!this.stylesOf(write.group).includes(write.style)) {
            issues.push(`style '${write.style}' is not declared by '${write.group}'`);
          }
          if (!/^[A-Z][A-Z0-9_]*$/.test(write.token)) {
            issues.push(`unsafe placeholder token '${write.token}'`);
          }
          if (write.kind === "stylePin") {
            if (
              tokenFamily(write.token) === "color" &&
              SURFACE_INK_TOKENS.includes(write.token)
            ) {
              issues.push(`'${write.token}' is automatic surface ink and cannot be style-pinned`);
            }
            if (tokenFamily(write.token) === "opacity") {
              const number = Number(write.value);
              if (!Number.isFinite(number) || number < 0 || number > 1) {
                issues.push(`style opacity '${write.value}' must be a number from 0 to 1`);
              }
            } else if (!/^[a-z][a-z0-9_]*$/.test(write.value)) {
              issues.push(`style color '${write.value}' is not a palette role name`);
            }
          }
          break;
        }
        case "defaultStyle":
          if (!isValidName(write.group)) issues.push(`unsafe group name '${write.group}'`);
          if (!this.stylesOf(write.group).includes(write.style)) {
            issues.push(`default style '${write.style}' is not declared by '${write.group}'`);
          }
          break;
        case "categoryStyle":
        case "categoryStyleUnset":
          if (!isValidName(write.group)) issues.push(`unsafe group name '${write.group}'`);
          if (write.category !== "bar" && write.category !== "panel") {
            issues.push(`unknown consumer category '${String(write.category)}'`);
          }
          if (write.kind === "categoryStyle" && !this.stylesOf(write.group).includes(write.style)) {
            issues.push(`category style '${write.style}' is not declared by '${write.group}'`);
          }
          break;
        case "substitution":
        case "substitutionUnset": {
          if (!isValidName(write.group)) issues.push(`unsafe group name '${write.group}'`);
          if (!/^[^/]+\/[^/]+$/.test(write.cell)) {
            issues.push(`unsafe substitution cell '${write.cell}' (expected <state>/<style>)`);
            break;
          }
          const [cellState, cellStyle] = write.cell.split("/");
          if (this.styleDrawsState(write.group, cellStyle, cellState)) {
            issues.push(`substitution cell '${write.group}/${write.cell}' is already drawn`);
          }
          if (write.kind === "substitution") {
            const target = write.target;
            if (target === undefined || target === "not_drawn" || target === cellStyle) {
              issues.push(`substitution target '${String(target)}' is not a drawing of '${write.group}'`);
            } else if (!this.stylesOf(write.group).includes(target)) {
              issues.push(`substitution target '${target}' is not declared by '${write.group}'`);
            } else if (!this.styleDrawsState(write.group, target, cellState)) {
              issues.push(`substitution target '${target}' does not draw '${cellState}' in '${write.group}'`);
            }
          }
          break;
        }
        case "delete":
          if (!isValidName(write.group)) issues.push(`unsafe group name '${write.group}'`);
          if (!isValidName(write.variant)) issues.push(`unsafe variant name '${write.variant}'`);
          if (this.groups[write.group]?.variants[write.variant] === undefined) {
            issues.push(`delete names unknown variant '${write.group}/${write.variant}'`);
          }
          break;
        default: {
          const exhaustive: never = write;
          void exhaustive;
        }
      }
    }
    return [...new Set(issues)];
  }

  private validateTemplateRel(rel: string, root: string | undefined, issues: string[]): boolean {
    if (!isSafeTemplateRel(rel)) {
      issues.push(`unsafe template path '${rel}' (grammar: <group>/<...>/<name>.svg, no '..' or '/')`);
      return false;
    }
    if (root !== undefined && !isContained(root, rel)) {
      issues.push(`template '${rel}' escapes the template root '${root}'`);
      return false;
    }
    return true;
  }

  /** The existing row that draws `(state, style)`, if any. */
  private findCell(groupName: string, state: string, style: string | undefined): string | undefined {
    const group = this.groups[groupName];
    if (!group) return undefined;
    const resolved = style ?? stylesOf(group)[0] ?? "default";
    for (const row of Object.values(group.variants)) {
      if (row.state === state && row.style === resolved) return row.name;
    }
    return undefined;
  }

  /** Promote staged rows to the model's saved state (post-write). */
  private commit(): void {
    for (const [groupName, styles] of Object.entries(this.stagedStyles)) {
      const group = this.groups[groupName];
      if (!group) continue;
      if (group.styles.length === 0 && !group.styles.includes(IMPLICIT_STYLE)) {
        // `itr manifest add-style` keeps an unstyled group's existing rows valid
        // by declaring the implicit `default` style beside the new one.
        group.styles.push(IMPLICIT_STYLE);
      }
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
    for (const [groupName, style] of Object.entries(this.stagedDefaultStyles)) {
      const group = this.groups[groupName];
      if (group !== undefined) group.defaultStyle = style;
    }
    for (const [groupName, categories] of Object.entries(this.stagedCategoryStyles)) {
      const group = this.groups[groupName];
      if (!group) continue;
      for (const [category, style] of Object.entries(categories)) {
        if (style === null) delete group.categoryStyles[category];
        else group.categoryStyles[category] = style;
      }
    }
    for (const [groupName, cells] of Object.entries(this.stagedSubstitutions)) {
      const group = this.groups[groupName];
      if (!group) continue;
      for (const [cell, target] of Object.entries(cells)) {
        if (target === null) delete group.substitutions[cell];
        else group.substitutions[cell] = target;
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
          const planned = this.plannedStyleTargets[`${groupName}|${style}|${state}`];
          const target =
            planned === undefined
              ? this.styleArtTarget(groupName, style, state)
              : { ...planned, copy: false };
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
        const planned = this.plannedImportTargets[`${groupName}|${variant}`];
        const templateRel = planned?.templateRel ?? `${groupName}/${variant}/${IMPLICIT_STYLE}/icon.svg`;
        const outputRel = planned?.outputRel ?? `${groupName}-${variant}.svg`;
        group.variants[variant] = {
          name: variant,
          state: variant,
          style,
          template: templateRel,
          output: outputRel,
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
      for (const [variant, specs] of Object.entries(variants)) {
        const row = group.variants[variant];
        if (!row || specs.length === 0) continue;
        row.svg = specs[specs.length - 1].tpl;
      }
    }
    for (const [groupName, variants] of Object.entries(this.stagedTokens)) {
      this.savedTokens[groupName] ??= {};
      for (const [variant, pins] of Object.entries(variants)) {
        this.savedTokens[groupName][variant] = {
          ...(this.savedTokens[groupName][variant] ?? {}),
          ...pins,
        };
      }
    }
    for (const [groupName, variants] of Object.entries(this.stagedTokenUnsets)) {
      const group = this.groups[groupName];
      for (const [variant, tokens] of Object.entries(variants)) {
        for (const token of Object.keys(tokens)) {
          const saved = this.savedTokens[groupName]?.[variant];
          if (saved !== undefined) {
            delete saved[token];
            if (Object.keys(saved).length === 0) delete this.savedTokens[groupName][variant];
          }
          const row = group?.variants[variant];
          if (row !== undefined) {
            delete row.pins[token];
            delete row.params[token];
          }
        }
      }
    }
    for (const [groupName, pins] of Object.entries(this.stagedGroupTokens)) {
      const group = this.groups[groupName];
      if (!group) continue;
      for (const [token, value] of Object.entries(pins)) {
        if (value === "") continue;
        group.groupPins[token] = String(value);
      }
    }
    for (const [groupName, tokens] of Object.entries(this.stagedGroupTokenUnsets)) {
      const group = this.groups[groupName];
      if (!group) continue;
      for (const token of Object.keys(tokens)) delete group.groupPins[token];
    }
    for (const [groupName, styles] of Object.entries(this.stagedStyleTokens)) {
      const group = this.groups[groupName];
      if (!group) continue;
      for (const [style, pins] of Object.entries(styles)) {
        group.styleMappings ??= {};
        group.styleMappings[style] ??= {};
        for (const [token, value] of Object.entries(pins)) {
          if (value === "") continue;
          group.styleMappings[style][token] = String(value);
        }
      }
    }
    for (const [groupName, styles] of Object.entries(this.stagedStyleTokenUnsets)) {
      const group = this.groups[groupName];
      if (!group) continue;
      for (const [style, tokens] of Object.entries(styles)) {
        const styleMap = group.styleMappings?.[style];
        if (styleMap === undefined) continue;
        for (const token of Object.keys(tokens)) delete styleMap[token];
        if (Object.keys(styleMap).length === 0) delete group.styleMappings[style];
        if (Object.keys(group.styleMappings).length === 0) group.styleMappings = {};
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
    this.stagedGroupTokens = {};
    this.stagedStyleTokens = {};
    this.stagedTokenUnsets = {};
    this.stagedGroupTokenUnsets = {};
    this.stagedStyleTokenUnsets = {};
    this.stagedPinScopes = {};
    this.stagedSurfaceStyles = {};
    this.stagedDefaultStyles = {};
    this.stagedCategoryStyles = {};
    this.stagedSubstitutions = {};
    this.stagedPlaceholders = {};
    this.styleApplyUndos = {};
    this.proposal = EMPTY_PROPOSAL;
    this.importTarget = null;
    this.tokenTarget = null;
    this.plannedStyleTargets = {};
    this.plannedImportTargets = {};
    this.preflightNotes = [];
    this.mode = "tiles";
  }
}

function tokenListFromRecord(record: Record<string, string>): string[] {
  return Object.keys(record);
}

function baseTarget(
  rowName: string,
  style: string | undefined,
  templateRel: string,
  outputRel: string,
  existing: boolean,
): { rowName: string; style?: string; templateRel: string; outputRel: string; existing: boolean } {
  return { rowName, style, templateRel, outputRel, existing };
}

/** True when a rendered icon still holds a substitution marker. */
export function isResolved(bytes: string): boolean {
  return !hasUnresolvedToken(bytes) && bytes.includes("<svg");
}

export { EMPTY_CORPUS, artFromShow, buildCorpus };
export type { Corpus, GroupDef } from "./corpus.ts";
export type { Palette, PaletteRole };
