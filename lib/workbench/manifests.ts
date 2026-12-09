// The consumer-manifest loader and its two derived views (doc 118 §4/§8).
//
// The app no longer reads the retired `icon-consumers` declaration files. One
// authored `icon-consumer.yaml` per app is read through the platform contract
// (`readConsumerManifest`), the app's build-time `consumer-registry.json`
// through `readConsumerRegistry`, and both are checked against the corpus with
// `lintConsumerManifest` + `lintConsumerNames`. Provisioning's composed
// projection at `<spine>/icon-consumers/<id>.yaml` is the preferred source; the
// installed app tags are the fallback. Projection-only fields (`groups`,
// `surfaces`) are derived and ignored before the platform reader runs.
//
// Two read-only views are built here so the GTK layer owns no structure:
//
//   library:  categories.yaml -> category -> group -> states/styles + used-by
//   usage:    consumer -> panels -> slots (the only icon bindings)
//
// Pure: no gi://*, no ags/* imports. IO lives in `ui/workbench/Workbench.ts`.

import {
  lintConsumerManifest,
  lintConsumerNames,
  readConsumerManifest,
  readConsumerRegistry,
  type ConsumerElement,
  type ConsumerIconBinding,
  type ConsumerManifest,
  type ConsumerManifestIssue,
  type ConsumerPanel,
  type ConsumerRegistry,
  type ConsumerScript,
  type ConsumerSlot,
} from "ags-platform/ports/consumer-manifest";
import type { IconGroup } from "ags-platform/ports/icon-source";
import type { Corpus } from "./corpus.ts";
import type { Surface } from "./layout.ts";
import { SPOT_STATE_OWNED_WARNING, SPOT_STATE_UNKNOWN_WARNING } from "./copy.ts";
import { parseYaml, toYaml, type YamlValue } from "./yaml.ts";

/** One manifest text, as the caller read it. */
export interface ManifestFile {
  /** A display name for notices: the file's basename or projection id. */
  file: string;
  text: string;
  /** The id hint when the caller knows it (the projection/app tag path). */
  id?: string;
  /** The app checkout this manifest came from, when writable. */
  checkout?: string;
  /** The companion `consumer-registry.json` text, when present. */
  registryText?: string;
  registryFile?: string;
  /** Where the file was found (`projection` is preferred over `tag`). */
  origin?: "projection" | "tag";
}

export interface ManifestLoad {
  manifests: ConsumerManifest[];
  registries: Record<string, ConsumerRegistry>;
  notices: string[];
  /** The file each manifest came from (for the prepared-edit write). */
  sources: Record<string, { file: string; checkout?: string; origin?: "projection" | "tag" }>;
}

const TOP_LEVEL_DERIVED = ["groups", "surfaces"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The id of a raw manifest document, for a duplicate/fallback decision. */
export function manifestId(text: string): string | null {
  try {
    const value = parseYaml(text);
    if (!isRecord(value) || typeof value.id !== "string") return null;
    return value.id;
  } catch {
    return null;
  }
}

/**
 * Strip the projection's derived fields so the platform reader sees version 1,
 * and normalise the schema_major 3 place shape: a place carries no material
 * and no style. The material lives at the DOCUMENT level (the app's own
 * window; the bar strip defaults to `wallpaper`), so an older manifest that
 * declared it per place has that value lifted to the document and removed
 * from the places.
 */
export function manifestDocument(text: string): unknown {
  const value = parseYaml(text);
  if (!isRecord(value)) return value;
  const copy: Record<string, YamlValue> = { ...value };
  for (const key of TOP_LEVEL_DERIVED) delete copy[key];

  const declaredSlots = Array.isArray(copy.slots) ? copy.slots : [];
  const slotSurfaces = new Set<string>();
  for (const slot of declaredSlots) {
    if (isRecord(slot) && typeof slot.surface === "string") slotSurfaces.add(slot.surface);
  }
  if (copy.surface === undefined && slotSurfaces.size === 1) {
    copy.surface = [...slotSurfaces][0];
  }

  const normalisePlace = (place: YamlValue): YamlValue => {
    if (!isRecord(place)) return place;
    const out: Record<string, YamlValue> = { ...place };
    delete out.style;
    delete out.surface;
    return out;
  };
  if (Array.isArray(copy.slots)) {
    copy.slots = copy.slots.map(normalisePlace);
  }
  if (Array.isArray(copy.panels)) {
    copy.panels = copy.panels.map((panel) => {
      if (!isRecord(panel)) return panel;
      const out: Record<string, YamlValue> = { ...panel };
      const walk = (elements: YamlValue): YamlValue => {
        if (!Array.isArray(elements)) return elements;
        return elements.map((element) => {
          if (!isRecord(element)) return element;
          const normalised = normalisePlace(element);
          if (isRecord(normalised) && normalised.elements !== undefined) {
            return { ...normalised, elements: walk(normalised.elements) };
          }
          return normalised;
        });
      };
      if (out.elements !== undefined) out.elements = walk(out.elements);
      return out;
    });
  }
  return copy;
}

/** Validate one manifest file through the platform reader. */
export function readManifestText(text: string): ConsumerManifest {
  return readConsumerManifest(manifestDocument(text));
}

/**
 * Load every candidate manifest. A malformed file is a named notice and is
 * skipped; a valid projection wins over the installed-tag fallback for the
 * same id. The registry is keyed by the consumer id on its manifest file.
 */
export function loadConsumerManifests(files: readonly ManifestFile[]): ManifestLoad {
  const notices: string[] = [];
  const byId = new Map<string, { manifest: ConsumerManifest; source: ManifestFile }>();
  const registries: Record<string, ConsumerRegistry> = {};
  const sources: ManifestLoad["sources"] = {};
  const ordered = [...files].sort((left, right) => {
    const leftProjection = left.origin === "projection" ? 0 : 1;
    const rightProjection = right.origin === "projection" ? 0 : 1;
    if (leftProjection !== rightProjection) return leftProjection - rightProjection;
    return left.file.localeCompare(right.file);
  });

  for (const entry of ordered) {
    let manifest: ConsumerManifest;
    try {
      manifest = readManifestText(entry.text);
    } catch (error) {
      notices.push(`${entry.file}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (entry.id !== undefined && entry.id !== manifest.id) {
      notices.push(
        `${entry.file}: manifest id ${JSON.stringify(manifest.id)} does not match the source id ${JSON.stringify(entry.id)}; skipped`,
      );
      continue;
    }
    const existing = byId.get(manifest.id);
    if (existing !== undefined) {
      if (existing.source.origin === "projection" && entry.origin !== "projection") {
        // The projection is the composed truth; the tag is only a fallback.
        continue;
      }
      notices.push(
        `${entry.file}: consumer ${JSON.stringify(manifest.id)} is already loaded from ${existing.source.file}; skipped`,
      );
      continue;
    }
    byId.set(manifest.id, { manifest, source: entry });
    sources[manifest.id] = {
      file: entry.file,
      ...(entry.checkout === undefined ? {} : { checkout: entry.checkout }),
      ...(entry.origin === undefined ? {} : { origin: entry.origin }),
    };
    if (entry.registryText !== undefined) {
      try {
        registries[manifest.id] = readConsumerRegistry(JSON.parse(entry.registryText));
      } catch (error) {
        notices.push(
          `${entry.registryFile ?? `${entry.file}:registry`}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  return {
    manifests: [...byId.values()]
      .map((entry) => entry.manifest)
      .sort((left, right) => left.id.localeCompare(right.id)),
    registries,
    notices,
    sources,
  };
}

/** The platform lint view of the loaded corpus (structure only). */
export function iconGroupLookup(corpus: Corpus): Record<string, IconGroup> {
  const lookup: Record<string, IconGroup> = {};
  for (const [name, group] of Object.entries(corpus)) {
    lookup[name] = {
      surface: group.surface,
      serves: group.serves,
      styles: group.styles,
      surface_styles: group.surfaceStyles,
      variants: Object.values(group.variants).map((variant) => ({
        name: variant.name,
        output: variant.output,
        state: variant.state,
        style: variant.style,
        surface: variant.surface,
      })),
    };
  }
  return lookup;
}

function codeNames(manifest: ConsumerManifest): string[] {
  const names: string[] = [];
  for (const slot of manifest.slots) if (slot.state !== undefined) names.push(slot.state);
  const walk = (elements: readonly ConsumerElement[]): void => {
    for (const element of elements) {
      if (element.kind === "disclosure") walk(element.elements);
      const any = element as unknown as Record<string, unknown>;
      for (const key of ["state", "value", "condition", "action"]) {
        if (typeof any[key] === "string") names.push(any[key] as string);
      }
    }
  };
  for (const panel of manifest.panels) {
    if (panel.visibleWhen !== undefined) names.push(panel.visibleWhen);
    names.push(panel.trigger.open);
    walk(panel.elements);
  }
  return names;
}

/** The corpus + registry lint over every loaded manifest. */
export function lintManifests(
  load: ManifestLoad,
  corpus: Corpus,
): ConsumerManifestIssue[] {
  const lookup = iconGroupLookup(corpus);
  const issues: ConsumerManifestIssue[] = [];
  for (const manifest of load.manifests) {
    issues.push(...lintConsumerManifest(manifest, lookup));
    const registry = load.registries[manifest.id];
    if (registry === undefined) {
      if (codeNames(manifest).length > 0) {
        issues.push({
          consumer: manifest.id,
          where: "consumer registry",
          message: `consumer "${manifest.id}" names code functions but no consumer-registry.json was found; state/value/condition/action names are not validated`,
        });
      }
      continue;
    }
    issues.push(...lintConsumerNames(manifest, registry));
  }
  return issues;
}

// ---------------------------------------------------------------------------
// The library taxonomy (`categories.yaml`)
// ---------------------------------------------------------------------------

export interface TaxonomyCategory {
  name: string;
  groups: string[];
}

export interface Taxonomy {
  categories: TaxonomyCategory[];
  notices: string[];
}

/** Read `icons/mappings/categories.yaml` (display grouping only). */
export function readCategories(text: string, file = "categories.yaml"): Taxonomy {
  const value = parseYaml(text);
  if (!isRecord(value) || !Array.isArray(value.categories)) {
    throw new Error(`${file}: expected a 'categories' list`);
  }
  const categories: TaxonomyCategory[] = [];
  const notices: string[] = [];
  const seen = new Set<string>();
  for (const [index, raw] of value.categories.entries()) {
    if (!isRecord(raw)) throw new Error(`${file}: category ${index} is not an object`);
    const name =
      typeof raw.name === "string"
        ? raw.name
        : typeof raw.label === "string"
          ? raw.label
          : null;
    if (name === null) throw new Error(`${file}: category ${index} has no name`);
    const groups: string[] = [];
    if (raw.groups !== undefined) {
      if (!Array.isArray(raw.groups)) throw new Error(`${file}: category ${name} groups is not a list`);
      for (const group of raw.groups) {
        if (typeof group !== "string") throw new Error(`${file}: category ${name} has a non-string group`);
        if (seen.has(group)) {
          notices.push(`${file}: group ${JSON.stringify(group)} appears in more than one category; kept the first`);
          continue;
        }
        seen.add(group);
        groups.push(group);
      }
    }
    categories.push({ name, groups });
  }
  return { categories, notices };
}

export interface LibraryGroup {
  id: string;
  label: string;
  category: string;
  surface: Surface;
  serves: Surface[];
  styles: string[];
  states: string[];
  variantCount: number;
  /** The manifest slots that draw this group (top-level and panel elements). */
  usedBy: UsageSlot[];
}

export interface LibrarySection {
  name: string;
  groups: LibraryGroup[];
}

export function labelForId(id: string): string {
  return id
    .split("-")
    .filter((part) => part !== "")
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * Arrange the corpus groups into the categories file. A group the file omits
 * lands under `Uncategorized`; a category naming a missing group is a notice.
 * Every corpus group appears exactly once.
 */
export function buildLibrary(
  corpus: Corpus,
  taxonomy: Taxonomy | null,
  usedBy: Record<string, UsageSlot[]> = {},
): { sections: LibrarySection[]; notices: string[] } {
  const notices: string[] = [];
  const groups = new Set(Object.keys(corpus));
  const placed = new Set<string>();
  const sections: LibrarySection[] = [];

  const sectionFor = (name: string): LibrarySection => {
    const existing = sections.find((section) => section.name === name);
    if (existing !== undefined) return existing;
    const created = { name, groups: [] };
    sections.push(created);
    return created;
  };

  for (const category of taxonomy?.categories ?? []) {
    const section = sectionFor(category.name);
    for (const id of category.groups) {
      const group = corpus[id];
      if (group === undefined) {
        notices.push(`category ${JSON.stringify(category.name)} names group ${JSON.stringify(id)}, which the corpus does not declare`);
        continue;
      }
      if (placed.has(id)) continue;
      placed.add(id);
      section.groups.push(libraryGroup(group, category.name, usedBy[id] ?? []));
    }
  }
  for (const id of Object.keys(corpus)) {
    if (placed.has(id)) continue;
    placed.add(id);
    sectionFor(taxonomy === null ? "Uncategorized" : "Uncategorized").groups.push(
      libraryGroup(corpus[id], "Uncategorized", usedBy[id] ?? []),
    );
  }
  if (taxonomy === null && sections.length > 0) {
    notices.push("categories.yaml not found - every group is listed under Uncategorized");
  }
  return { sections, notices: [...(taxonomy?.notices ?? []), ...notices] };
}

function libraryGroup(group: Corpus[string], category: string, usedBy: UsageSlot[]): LibraryGroup {
  const states = Object.keys(group.states);
  return {
    id: group.group,
    label: labelForId(group.group),
    category,
    surface: group.surface,
    serves: [...group.serves],
    styles: group.styles.length > 0 ? [...group.styles] : ["default"],
    states: states.length > 0 ? states : [...new Set(Object.values(group.variants).map((row) => row.state))],
    variantCount: Object.keys(group.variants).length,
    usedBy,
  };
}

// ---------------------------------------------------------------------------
// The usage view (consumer -> panels -> slots)
// ---------------------------------------------------------------------------

export interface UsageSlot {
  consumer: string;
  consumerLabel: string;
  panel: string;
  panelLabel: string;
  /** The editable id: a top-level slot id or an inline element id. */
  id: string;
  group: string;
  surface: Surface;
  /** The visual place shared by runtime modes; absent means the slot is its own. */
  spot?: string;
  state?: string;
  variant?: string;
  style?: string;
  size?: number;
  kind: "slot" | ConsumerElement["kind"];
  /** The top-level slot an element references, when it references one. */
  slotRef?: string;
  /** The element text, when present. */
  text?: string;
}

export interface UsagePanel {
  id: string;
  label: string;
  trigger?: { slot: string; open: string };
  parent?: string;
  visibleWhen?: string;
  slots: UsageSlot[];
}

export interface UsageConsumer {
  id: string;
  label: string;
  manifest: ConsumerManifest;
  panels: UsagePanel[];
  scripts: readonly ConsumerScript[];
}

const ICON_ELEMENT_KINDS = new Set<ConsumerElement["kind"]>([
  "row",
  "icon",
  "slider",
  "switch",
  "icon-toggle",
  "button",
  "empty",
  "footer-row",
]);

function usageSlot(
  consumer: ConsumerManifest,
  panel: ConsumerPanel | null,
  binding: ConsumerSlot | (ConsumerIconBinding & { id: string; kind: ConsumerElement["kind"] }),
): UsageSlot | null {
  if (binding.group === undefined || binding.surface === undefined) return null;
  const state = binding.state;
  const variant = binding.variant;
  if (state === undefined && variant === undefined) return null;
  const element = binding as ConsumerIconBinding & { id?: string; kind?: ConsumerElement["kind"]; text?: string };
  const id =
    "id" in binding && typeof binding.id === "string"
      ? binding.id
      : `${consumer.id}:slot`;
  return {
    consumer: consumer.id,
    consumerLabel: labelForId(consumer.id),
    panel: panel?.id ?? `${consumer.id}:slots`,
    panelLabel: panel?.label ?? "Icon slots",
    id,
    group: binding.group,
    surface: binding.surface,
    ...("spot" in binding && typeof binding.spot === "string" ? { spot: binding.spot } : {}),
    ...(state === undefined ? {} : { state }),
    ...(variant === undefined ? {} : { variant }),
    ...(binding.size === undefined ? {} : { size: binding.size }),
    kind: "slot",
    ...(element.kind === undefined ? {} : { kind: element.kind }),
  } as UsageSlot;
}

function addElementSlots(
  consumer: ConsumerManifest,
  panel: ConsumerPanel,
  elements: readonly ConsumerElement[],
  out: UsageSlot[],
  tops: Map<string, ConsumerSlot>,
): void {
  for (const element of elements) {
    if (element.kind === "disclosure") {
      addElementSlots(consumer, panel, element.elements, out, tops);
      continue;
    }
    if (!ICON_ELEMENT_KINDS.has(element.kind)) continue;
    const binding = element as ConsumerElement & ConsumerIconBinding;
    if (binding.slot !== undefined) {
      const slot = tops.get(binding.slot);
      if (slot === undefined) continue;
      out.push({
        consumer: consumer.id,
        consumerLabel: labelForId(consumer.id),
        panel: panel.id,
        panelLabel: panel.label,
        id: element.id,
        group: slot.group,
        surface: slot.surface,
        ...(slot.spot === undefined ? {} : { spot: slot.spot }),
        ...(slot.state === undefined ? {} : { state: slot.state }),
        ...(slot.variant === undefined ? {} : { variant: slot.variant }),
        ...(slot.size === undefined ? {} : { size: slot.size }),
        kind: element.kind,
        slotRef: slot.id,
        ...("text" in element && typeof element.text === "string" ? { text: element.text } : {}),
      });
      continue;
    }
    if (binding.group === undefined || binding.surface === undefined) continue;
    if (binding.state === undefined && binding.variant === undefined) continue;
    out.push({
      consumer: consumer.id,
      consumerLabel: labelForId(consumer.id),
      panel: panel.id,
      panelLabel: panel.label,
      id: element.id,
      group: binding.group,
      surface: binding.surface,
      ...(binding.state === undefined ? {} : { state: binding.state }),
      ...(binding.variant === undefined ? {} : { variant: binding.variant }),
      ...(binding.size === undefined ? {} : { size: binding.size }),
      kind: element.kind,
      ...("text" in element && typeof element.text === "string" ? { text: element.text } : {}),
    });
  }
}

/** Build the consumer -> panels -> slots view from the manifests. */
export function buildUsage(manifests: readonly ConsumerManifest[]): UsageConsumer[] {
  return manifests
    .map((manifest) => {
      const tops = new Map(manifest.slots.map((slot) => [slot.id, slot]));
      const strip: UsageSlot[] = [];
      for (const slot of manifest.slots) {
        const entry = usageSlot(manifest, null, slot);
        if (entry !== null) strip.push(entry);
      }
      const panels: UsagePanel[] = [
        {
          id: `${manifest.id}:slots`,
          label: manifest.slots.length > 0 ? "Icon slots" : "Consumer",
          slots: strip,
        },
        ...manifest.panels.map((panel) => {
          const slots: UsageSlot[] = [];
          addElementSlots(manifest, panel, panel.elements, slots, tops);
          return {
            id: panel.id,
            label: panel.label,
            trigger: panel.trigger,
            ...(panel.parent === undefined ? {} : { parent: panel.parent }),
            ...(panel.visibleWhen === undefined ? {} : { visibleWhen: panel.visibleWhen }),
            slots,
          };
        }),
      ];
      return {
        id: manifest.id,
        label: labelForId(manifest.id),
        manifest,
        panels,
        scripts: manifest.scripts ?? [],
      };
    })
    .sort((left, right) => left.id.localeCompare(right.id));
}

// ---------------------------------------------------------------------------
// Spots and their runtime modes (REQ-025)
// ---------------------------------------------------------------------------

/** One visual place: a manifest `spot`, or the slot itself when it has none. */
export interface UsageSpot {
  /** The manifest `spot` value, else the slot id. Unique within a panel. */
  key: string;
  /** The place's name: the explicit spot, else the slot's group. */
  label: string;
  /** The slot(s) this place draws; more than one means runtime modes. */
  slots: UsageSlot[];
}

/** The visual place a slot occupies (the manifest `spot`, else its own id). */
export function spotGroupKey(slot: UsageSlot): string {
  return slot.spot ?? slot.id;
}

/**
 * A mode's human label. The group is the app's own name for the mode, so
 * `wifi` / `wifi-status` / `ethernet` read as "Wi-Fi" / "Wi-Fi status" /
 * "Ethernet" inside the one Network spot.
 */
export function spotModeLabel(slot: UsageSlot): string {
  return slot.group
    .split("-")
    .filter((word) => word !== "")
    .map((word, index) => {
      if (word === "wifi") return "Wi-Fi";
      return index === 0 ? word[0].toUpperCase() + word.slice(1) : word;
    })
    .join(" ");
}

/**
 * Group slots by their visual place, preserving slot order. A slot without a
 * `spot` is one place keyed by its id, so an unspotted consumer is unchanged.
 */
export function groupUsageSlots(slots: readonly UsageSlot[]): UsageSpot[] {
  const order: string[] = [];
  const grouped = new Map<string, UsageSlot[]>();
  for (const slot of slots) {
    const key = spotGroupKey(slot);
    if (!grouped.has(key)) {
      order.push(key);
      grouped.set(key, []);
    }
    grouped.get(key)?.push(slot);
  }
  return order.map((key) => {
    const group = grouped.get(key) ?? [];
    const explicit = group[0]?.spot;
    return {
      key,
      label: explicit === undefined ? labelForId(group[0]?.group ?? key) : labelForId(explicit),
      slots: group,
    };
  });
}

/**
 * Filter spots by the Consumers search. A query matching the place itself keeps
 * every mode; otherwise only the matching modes remain (a spot with no matching
 * mode disappears).
 */
export function filterUsageSpots(spots: readonly UsageSpot[], query: string): UsageSpot[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [...spots];
  const out: UsageSpot[] = [];
  for (const spot of spots) {
    if (`${spot.key} ${spot.label}`.toLowerCase().includes(needle)) {
      out.push(spot);
      continue;
    }
    const slots = spot.slots.filter((slot) =>
      `${slot.id} ${slot.group} ${spotModeLabel(slot)} ${slot.surface}`.toLowerCase().includes(needle),
    );
    if (slots.length > 0) out.push({ ...spot, slots });
  }
  return out;
}

/** Every group -> the manifest slots that draw it. */
export function usageByGroup(consumers: readonly UsageConsumer[]): Record<string, UsageSlot[]> {
  const out: Record<string, UsageSlot[]> = {};
  for (const consumer of consumers) {
    for (const panel of consumer.panels) {
      for (const slot of panel.slots) {
        (out[slot.group] ??= []).push(slot);
      }
    }
  }
  return out;
}

/** The groups a slot's surface can be served by (the assignment choice set). */
export function groupsServing(corpus: Corpus, surface: Surface): string[] {
  return Object.keys(corpus)
    .filter((name) => corpus[name].serves.includes(surface))
    .sort((left, right) => left.localeCompare(right));
}

/** Where a spot's live state key came from (REQ-024). */
export type StateKeySource = "live" | "manifest" | "unknown";

/** The spot's current state key, as far as the bench can honestly tell. */
export interface SpotStateVocabulary {
  key: string | null;
  source: StateKeySource;
}

/**
 * Read the spot's state key. The live bar descriptor wins; otherwise a literal
 * `state` in the app's icon file is used. A `*StateKey` name is a code seam, not
 * a key, so it stays unknown and the guard warns instead of blocking.
 */
export function spotStateVocabulary(slot: UsageSlot, liveStateKey?: string): SpotStateVocabulary {
  const live = (liveStateKey ?? "").trim();
  if (live !== "") return { key: live, source: "live" };
  const declared = (slot.state ?? "").trim();
  if (declared !== "" && !/StateKey$/.test(declared)) {
    return { key: declared, source: "manifest" };
  }
  return { key: null, source: "unknown" };
}

/** The state-vocabulary guard's verdict for one candidate group. */
export interface SpotStateGuard {
  /** False means a guaranteed blank: the assignment is refused. */
  ok: boolean;
  /** True means the key is unknown: show the warning, still allow. */
  warn: boolean;
  key: string | null;
  source: StateKeySource;
  message?: string;
}

/**
 * A candidate group must draw the spot's state key. When the group declares
 * `bar_mappings.states`, that table is the app-owned vocabulary and the key
 * must be in it; otherwise the group's variant states decide. An unknown key
 * warns (never blocks) so the owner is not trapped when the descriptor is off.
 */
export function stateVocabularyGuard(
  corpus: Corpus,
  groupId: string,
  vocabulary: SpotStateVocabulary,
): SpotStateGuard {
  const group = corpus[groupId];
  if (group === undefined) {
    return {
      ok: false,
      warn: false,
      key: vocabulary.key,
      source: vocabulary.source,
      message: "This icon is missing from the library.",
    };
  }
  const key = vocabulary.key;
  if (key === null) {
    return {
      ok: true,
      warn: true,
      key,
      source: vocabulary.source,
      message: SPOT_STATE_UNKNOWN_WARNING,
    };
  }
  const declaredStates = Object.keys(group.states);
  const draws =
    declaredStates.length > 0
      ? Object.prototype.hasOwnProperty.call(group.states, key)
      : Object.prototype.hasOwnProperty.call(group.cells, key) ||
        Object.values(group.variants).some((row) => row.state === key) ||
        Object.prototype.hasOwnProperty.call(group.variants, key);
  if (!draws) {
    return {
      ok: false,
      warn: false,
      key,
      source: vocabulary.source,
      message: SPOT_STATE_OWNED_WARNING,
    };
  }
  return { ok: true, warn: false, key, source: vocabulary.source };
}

export interface SlotLookup {
  consumer: UsageConsumer;
  panel: UsagePanel;
  slot: UsageSlot;
}

export function findUsageSlot(
  consumers: readonly UsageConsumer[],
  consumerId: string,
  slotId: string,
): SlotLookup | null {
  const consumer = consumers.find((entry) => entry.id === consumerId);
  if (consumer === undefined) return null;
  for (const panel of consumer.panels) {
    const slot = panel.slots.find((entry) => entry.id === slotId);
    if (slot !== undefined) return { consumer, panel, slot };
  }
  return null;
}

export interface PreparedManifest {
  manifest: ConsumerManifest;
  yaml: string;
  /**
   * `icon-consumer.json` regenerated from the YAML with the platform reader
   * (the app's `consumer-check` compares this file).
   */
  json?: string;
  /**
   * `consumer-registry.json` with any host-managed open flag merged into
   * `states`, when the app ships one. Code maps stay the app's.
   */
  registryJson?: string;
  /** The top-level slot id (assignment) or the edited element/panel id. */
  slotId: string;
  /** What the edit does, for the drawer/inspector sentence. */
  change?: "slot" | "spot" | "panel";
  /** The panel the edit belongs to, when one does. */
  panelId?: string;
}

/** The standard element kinds a panel may gain from the bench. */
export const SPOT_ELEMENT_KINDS = [
  "icon",
  "row",
  "slider",
  "switch",
  "icon-toggle",
  "button",
  "empty",
  "footer-row",
] as const;

export type SpotElementKind = (typeof SPOT_ELEMENT_KINDS)[number];

/** The actions a consumer registers, in registry order. */
export function consumerActions(registry: ConsumerRegistry | undefined): readonly string[] {
  return registry === undefined ? [] : [...registry.actions];
}

/** The kinds that require a live `value` function name. */
const VALUE_ELEMENT_KINDS = new Set<SpotElementKind>(["slider", "switch", "icon-toggle"]);

/** The kinds whose glyph is mandatory. */
const GLYPH_ELEMENT_KINDS = new Set<SpotElementKind>([
  "icon",
  "row",
  "slider",
  "icon-toggle",
  "footer-row",
]);

export type SpotSurface = Surface;

/** A static icon binding a panel element can carry (one `variant`, no `state`). */
export interface StaticSpotSpec {
  group: string;
  surface: SpotSurface;
  /** A literal corpus variant name. */
  variant: string;
  style?: string;
  size?: number;
  text?: string;
  /** A registered value function name (required by slider/switch/icon-toggle). */
  value?: string;
  condition?: string;
  action?: string;
}

export interface AddSpotSpec extends StaticSpotSpec {
  kind: SpotElementKind;
  /** Explicit element id; generated from the panel id otherwise. */
  id?: string;
  /** Insert before this top-level element index (0-based); end by default. */
  position?: number;
}

/** One standard element in a newly prepared panel. */
export type NewPanelElementSpec =
  | { kind: "section-header"; id?: string; text: string; condition?: string }
  | { kind: "hero"; id?: string; text?: string; value: string; condition?: string }
  | (AddSpotSpec & { kind: SpotElementKind });

export type NewPanelTriggerSpec =
  | { kind: "existing"; slot: string }
  | {
      kind: "new";
      slot: string;
      group: string;
      surface: SpotSurface;
      variant: string;
      style?: string;
      size?: number;
    };

export interface AddPanelSpec {
  id: string;
  label: string;
  trigger: NewPanelTriggerSpec;
  /** Standard elements, in order. At least one is required. */
  elements: readonly NewPanelElementSpec[];
  parent?: string;
  visibleWhen?: string;
}

/** The honest line for a panel the bench cannot add to. */
export const APP_DRAWN_PANEL = "This panel is drawn by the app; adding a spot is an app change.";
/** The honest line for an app that draws its own panels. */
export const APP_DRAWN_CONSUMER = "This app draws its own panels; adding a panel is an app change.";

/** Whether a panel is rendered by the generic manifest host (bar v0.9.0). */
export function isManifestOnlyPanel(panel: ConsumerPanel): boolean {
  return panel.trigger.open === `${panel.id}Open`;
}

/** The first bespoke component a panel declares, recursively. */
export function panelComponent(panel: ConsumerPanel): string | undefined {
  const walk = (elements: readonly ConsumerElement[]): string | undefined => {
    for (const element of elements) {
      if (element.kind === "component") return element.component;
      if (element.kind === "disclosure") {
        const found = walk(element.elements);
        if (found !== undefined) return found;
      }
    }
    return undefined;
  };
  return walk(panel.elements);
}

/**
 * Whether the bench may add a spot to this panel. Only a manifest-only panel
 * with no `component` elements is rendered from the manifest by the host; every
 * other panel is app-drawn and a spot there is an app change.
 */
export function addSpotEligibility(
  panel: ConsumerPanel,
): { ok: true } | { ok: false; bespoke: boolean; reason: string } {
  const component = panelComponent(panel);
  if (component !== undefined) {
    return { ok: false, bespoke: true, reason: APP_DRAWN_PANEL };
  }
  if (!isManifestOnlyPanel(panel)) {
    return { ok: false, bespoke: false, reason: APP_DRAWN_PANEL };
  }
  return { ok: true };
}

/**
 * Whether a consumer can host a new manifest-only panel. The bar v0.9.0 ships
 * the generic host; another app qualifies once it already declares a
 * manifest-only panel (the same host seam). Other apps draw their own panels.
 */
export function consumerSupportsManifestPanels(consumer: UsageConsumer): boolean {
  return consumer.id === "bar" || consumer.manifest.panels.some(isManifestOnlyPanel);
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function slotById(manifest: ConsumerManifest, id: string): ConsumerSlot | undefined {
  return manifest.slots.find((slot) => slot.id === id);
}

function elementById(
  elements: readonly ConsumerElement[],
  id: string,
): ConsumerElement | undefined {
  for (const element of elements) {
    if (element.id === id) return element;
    if (element.kind === "disclosure") {
      const found = elementById(element.elements, id);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/**
 * Change ONLY a slot's group. The slot id, surface, state/variant, style and
 * size belong to the app; the group is the one assignment the bench owns.
 * Returns the full prepared manifest (uncommitted) and the YAML to write/copy.
 */
export function prepareSlotEdit(
  manifest: ConsumerManifest,
  targetId: string,
  group: string,
  corpus: Corpus,
): { ok: true; prepared: PreparedManifest } | { ok: false; reason: string } {
  const top = slotById(manifest, targetId);
  const next = clone(manifest);
  if (top !== undefined) {
    const slot = next.slots.find((entry) => entry.id === targetId);
    if (slot === undefined) return { ok: false, reason: `slot ${JSON.stringify(targetId)} not found` };
    const resolved = corpus[group];
    if (resolved === undefined) return { ok: false, reason: `group ${JSON.stringify(group)} is not in the corpus` };
    if (!resolved.serves.includes(slot.surface)) {
      return {
        ok: false,
        reason: `group ${JSON.stringify(group)} serves [${resolved.serves.join(", ")}], not the slot surface ${slot.surface}`,
      };
    }
    (slot as { group: string }).group = group;
    const yaml = manifestHeader(next) + toYaml(next as unknown as YamlValue);
    return {
      ok: true,
      prepared: {
        manifest: next,
        yaml,
        json: regenerateConsumerJson(yaml),
        slotId: slot.id,
        change: "slot",
      },
    };
  }

  // An inline panel element is its own binding. A `slot` reference edits the
  // top-level slot it names (assign changes the group, never the reference).
  for (const panel of next.panels) {
    const element = elementById(panel.elements, targetId);
    if (element === undefined) continue;
    const binding = element as ConsumerElement & ConsumerIconBinding;
    if (binding.slot !== undefined) {
      return prepareSlotEdit(next, binding.slot, group, corpus);
    }
    const resolved = corpus[group];
    if (resolved === undefined) return { ok: false, reason: `group ${JSON.stringify(group)} is not in the corpus` };
    if (binding.surface === undefined) {
      return { ok: false, reason: `element ${JSON.stringify(targetId)} carries no surface` };
    }
    if (!resolved.serves.includes(binding.surface)) {
      return {
        ok: false,
        reason: `group ${JSON.stringify(group)} serves [${resolved.serves.join(", ")}], not the slot surface ${binding.surface}`,
      };
    }
    (element as { group?: string }).group = group;
    const yaml = manifestHeader(next) + toYaml(next as unknown as YamlValue);
    return {
      ok: true,
      prepared: {
        manifest: next,
        yaml,
        json: regenerateConsumerJson(yaml),
        slotId: element.id,
        change: "slot",
      },
    };
  }
  return { ok: false, reason: `slot ${JSON.stringify(targetId)} is not in consumer ${JSON.stringify(manifest.id)}` };
}

// ---------------------------------------------------------------------------
// New spots and panels (the static, manifest-rendered slice)
// ---------------------------------------------------------------------------

function allElementIds(elements: readonly ConsumerElement[], out: Set<string> = new Set()): Set<string> {
  for (const element of elements) {
    out.add(element.id);
    if (element.kind === "disclosure") allElementIds(element.elements, out);
  }
  return out;
}

function usedIdSet(manifest: ConsumerManifest): Set<string> {
  const used = new Set<string>();
  for (const slot of manifest.slots) used.add(slot.id);
  for (const panel of manifest.panels) {
    used.add(panel.id);
    allElementIds(panel.elements, used);
  }
  for (const script of manifest.scripts ?? []) used.add(script.id);
  return used;
}

function freeIdFrom(used: Set<string>, base: string): string {
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

function validateStaticSpot(spec: StaticSpotSpec, corpus: Corpus, where: string): string | null {
  const group = corpus[spec.group];
  if (group === undefined) return `${where}: group ${JSON.stringify(spec.group)} is not in the library`;
  if (!group.serves.includes(spec.surface)) {
    return `${where}: group ${JSON.stringify(spec.group)} serves [${group.serves.join(", ")}], not ${spec.surface}`;
  }
  if (!Object.prototype.hasOwnProperty.call(group.variants, spec.variant)) {
    return `${where}: group ${JSON.stringify(spec.group)} has no drawing ${JSON.stringify(spec.variant)}`;
  }
  if (spec.style !== undefined && !group.styles.includes(spec.style)) {
    return `${where}: group ${JSON.stringify(spec.group)} does not declare style ${JSON.stringify(spec.style)} (declared: [${group.styles.join(", ")}])`;
  }
  if (spec.size !== undefined && (!Number.isInteger(spec.size) || spec.size <= 0)) {
    return `${where}: size must be a positive whole number`;
  }
  return null;
}

function buildSpotElement(
  spec: AddSpotSpec,
  manifest: ConsumerManifest,
  panelId: string,
  reserved?: Set<string>,
): ConsumerElement {
  const used = reserved ?? usedIdSet(manifest);
  const base = spec.id ?? freeIdFrom(used, `${panelId}-${spec.kind}`);
  used.add(base);
  const element: Record<string, unknown> = {
    kind: spec.kind,
    id: base,
    group: spec.group,
    surface: spec.surface,
    variant: spec.variant,
  };
  if (spec.style !== undefined) element.style = spec.style;
  if (spec.size !== undefined) element.size = spec.size;
  if (spec.text !== undefined) element.text = spec.text;
  if (spec.value !== undefined) element.value = spec.value;
  if (spec.condition !== undefined) element.condition = spec.condition;
  if (spec.action !== undefined) element.action = spec.action;
  return element as unknown as ConsumerElement;
}

function validateSpotKind(spec: AddSpotSpec): string | null {
  if (!(SPOT_ELEMENT_KINDS as readonly string[]).includes(spec.kind)) {
    return `unknown element kind ${JSON.stringify(spec.kind)}`;
  }
  if (VALUE_ELEMENT_KINDS.has(spec.kind) && (spec.value === undefined || spec.value.trim() === "")) {
    return `${spec.kind} needs a live value name from the app's registry`;
  }
  if (spec.kind === "button" && (spec.action === undefined || spec.action.trim() === "")) {
    return "button needs an action registered by the app; the bench offers the app's actions";
  }
  if (GLYPH_ELEMENT_KINDS.has(spec.kind) && (spec.variant === undefined || spec.variant.trim() === "")) {
    return `${spec.kind} needs a drawing (variant)`;
  }
  return null;
}

/** The platform reader + corpus lint, applied to a draft manifest. */
function finalizePrepared(
  draft: ConsumerManifest,
  corpus: Corpus,
  options: {
    change: PreparedManifest["change"];
    targetId: string;
    panelId?: string;
    registry?: ConsumerRegistry;
  },
): { ok: true; prepared: PreparedManifest } | { ok: false; reason: string } {
  const draftYaml = manifestHeader(draft) + toYaml(draft as unknown as YamlValue);
  let validated: ConsumerManifest;
  try {
    validated = readManifestText(draftYaml);
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
  const issues = [...lintConsumerManifest(validated, iconGroupLookup(corpus))];
  if (options.registry !== undefined) {
    issues.push(...lintConsumerNames(validated, registryWithHostOpenFlags(validated, options.registry)));
  }
  if (issues.length > 0) {
    return { ok: false, reason: issues.map((issue) => issue.message).join("; ") };
  }
  const yaml = manifestHeader(validated) + toYaml(validated as unknown as YamlValue);
  const json = regenerateConsumerJson(yaml);
  const registryJson =
    options.registry === undefined ? undefined : regenerateConsumerRegistry(validated, options.registry);
  return {
    ok: true,
    prepared: {
      manifest: validated,
      yaml,
      json,
      ...(registryJson === undefined ? {} : { registryJson }),
      slotId: options.targetId,
      change: options.change,
      ...(options.panelId === undefined ? {} : { panelId: options.panelId }),
    },
  };
}

/**
 * Append a static spot (one literal `variant`, never a `state`) to a
 * manifest-only standard panel. A bespoke or app-drawn panel is refused with
 * the honest line; the edit is uncommitted and returns the YAML + JSON.
 */
export function prepareAddSpot(
  manifest: ConsumerManifest,
  panelId: string,
  spec: AddSpotSpec,
  corpus: Corpus,
  registry?: ConsumerRegistry,
): { ok: true; prepared: PreparedManifest } | { ok: false; reason: string } {
  const panel = manifest.panels.find((entry) => entry.id === panelId);
  if (panel === undefined) return { ok: false, reason: `panel ${JSON.stringify(panelId)} is not in consumer ${JSON.stringify(manifest.id)}` };
  const eligibility = addSpotEligibility(panel);
  if (!eligibility.ok) return { ok: false, reason: eligibility.reason };
  const kindIssue = validateSpotKind(spec);
  if (kindIssue !== null) return { ok: false, reason: kindIssue };
  const spotIssue = validateStaticSpot(spec, corpus, `panel ${JSON.stringify(panelId)}`);
  if (spotIssue !== null) return { ok: false, reason: spotIssue };

  const next = clone(manifest);
  const target = next.panels.find((entry) => entry.id === panelId);
  if (target === undefined) return { ok: false, reason: `panel ${JSON.stringify(panelId)} is not in consumer ${JSON.stringify(manifest.id)}` };
  const element = buildSpotElement(spec, next, panelId);
  const position = spec.position ?? target.elements.length;
  if (!Number.isInteger(position) || position < 0 || position > target.elements.length) {
    return { ok: false, reason: `position must be between 0 and ${target.elements.length}` };
  }
  const elements = [...target.elements];
  elements.splice(position, 0, element);
  (target as { elements: readonly ConsumerElement[] }).elements = elements;
  return finalizePrepared(next, corpus, {
    change: "spot",
    targetId: element.id,
    panelId,
    ...(registry === undefined ? {} : { registry }),
  });
}

/**
 * Create a manifest-only standard panel. The trigger is an existing free bar
 * slot or a new static bar slot created in the same edit; the open flag is the
 * host-derived `<panelId>Open`, so bar v0.9.0 renders and opens the panel with
 * no app code. A bespoke panel (any `component`) is refused.
 */
export function prepareAddPanel(
  manifest: ConsumerManifest,
  spec: AddPanelSpec,
  corpus: Corpus,
  registry?: ConsumerRegistry,
): { ok: true; prepared: PreparedManifest } | { ok: false; reason: string } {
  const next = clone(manifest);
  const panelId = String(spec.id ?? "").trim();
  const label = String(spec.label ?? "").trim();
  if (panelId === "") return { ok: false, reason: "a panel needs an id" };
  if (label === "") return { ok: false, reason: "a panel needs a label" };
  if (next.panels.some((entry) => entry.id === panelId)) {
    return { ok: false, reason: `panel ${JSON.stringify(panelId)} already exists` };
  }
  if (spec.elements.length === 0) return { ok: false, reason: "a panel needs at least one element" };

  const open = `${panelId}Open`;
  if (next.panels.some((panel) => panel.trigger.open === open)) {
    return { ok: false, reason: `open flag ${JSON.stringify(open)} is already used` };
  }

  const slots = [...next.slots];
  if (spec.trigger.kind === "existing") {
    const triggerSlot = slots.find((slot) => slot.id === spec.trigger.slot);
    if (triggerSlot === undefined) {
      return { ok: false, reason: `trigger slot ${JSON.stringify(spec.trigger.slot)} is not declared` };
    }
    if (next.panels.some((panel) => panel.trigger.slot === triggerSlot.id)) {
      return { ok: false, reason: `slot ${JSON.stringify(triggerSlot.id)} already opens another panel` };
    }
  } else {
    const trigger = spec.trigger;
    const triggerIssue = validateStaticSpot(trigger, corpus, "new trigger spot");
    if (triggerIssue !== null) return { ok: false, reason: triggerIssue };
    if (slots.some((slot) => slot.id === trigger.slot)) {
      return { ok: false, reason: `slot ${JSON.stringify(trigger.slot)} already exists` };
    }
    const slot: Record<string, unknown> = {
      id: trigger.slot,
      group: trigger.group,
      surface: trigger.surface,
      variant: trigger.variant,
    };
    if (trigger.style !== undefined) slot.style = trigger.style;
    if (trigger.size !== undefined) slot.size = trigger.size;
    slots.push(slot as unknown as ConsumerSlot);
  }
  (next as { slots: readonly ConsumerSlot[] }).slots = slots;

  const elements: ConsumerElement[] = [];
  const reserved = usedIdSet(next);
  for (const entry of spec.elements) {
    if (entry.kind === "section-header") {
      if (entry.text.trim() === "") return { ok: false, reason: "a section header needs text" };
      const id = entry.id ?? freeIdFrom(reserved, `${panelId}-header`);
      reserved.add(id);
      const element: Record<string, unknown> = {
        kind: "section-header",
        id,
        text: entry.text,
      };
      if (entry.condition !== undefined) element.condition = entry.condition;
      elements.push(element as unknown as ConsumerElement);
      continue;
    }
    if (entry.kind === "hero") {
      if (entry.value.trim() === "") return { ok: false, reason: "a hero needs a live value name" };
      const id = entry.id ?? freeIdFrom(reserved, `${panelId}-hero`);
      reserved.add(id);
      const element: Record<string, unknown> = {
        kind: "hero",
        id,
        value: entry.value,
      };
      if (entry.text !== undefined) element.text = entry.text;
      if (entry.condition !== undefined) element.condition = entry.condition;
      elements.push(element as unknown as ConsumerElement);
      continue;
    }
    const kindIssue = validateSpotKind(entry);
    if (kindIssue !== null) return { ok: false, reason: kindIssue };
    const spotIssue = validateStaticSpot(entry, corpus, `panel ${JSON.stringify(panelId)}`);
    if (spotIssue !== null) return { ok: false, reason: spotIssue };
    elements.push(buildSpotElement(entry, next, panelId, reserved));
  }

  const panel: ConsumerPanel = {
    id: panelId,
    label,
    trigger: { slot: spec.trigger.slot, open },
    ...(spec.parent === undefined ? {} : { parent: spec.parent }),
    ...(spec.visibleWhen === undefined ? {} : { visibleWhen: spec.visibleWhen }),
    elements,
  };
  const panels = [...next.panels, panel];
  (next as { panels: readonly ConsumerPanel[] }).panels = panels;
  return finalizePrepared(next, corpus, {
    change: "panel",
    targetId: panelId,
    panelId,
    ...(registry === undefined ? {} : { registry }),
  });
}

/**
 * Regenerate `icon-consumer.json` from the prepared YAML with the SAME
 * platform reader the app uses, so its `consumer-check` stays current. The
 * platform reader is the normaliser; the JSON is deterministic.
 */
export function regenerateConsumerJson(yaml: string): string {
  return `${JSON.stringify(readManifestText(yaml), null, 2)}\n`;
}

/**
 * The app registry plus the host-derived open flags of every manifest-only
 * panel. Code maps stay the app's; the bench only adds the states the generic
 * host owns, so the name lint sees the same registry the prepared file has.
 */
export function registryWithHostOpenFlags(
  manifest: ConsumerManifest,
  registry: ConsumerRegistry,
): ConsumerRegistry {
  const states = new Set(registry.states);
  for (const panel of manifest.panels) {
    if (isManifestOnlyPanel(panel)) states.add(panel.trigger.open);
  }
  return {
    states: [...states].sort(),
    values: [...registry.values],
    conditions: [...registry.conditions],
    actions: [...registry.actions],
  };
}

/**
 * Merge a manifest-only panel's host-derived open flags into the app's
 * existing registry. Code maps stay the app's; this only adds the one state the
 * generic host owns.
 */
export function regenerateConsumerRegistry(
  manifest: ConsumerManifest,
  registry: ConsumerRegistry,
): string {
  return `${JSON.stringify(registryWithHostOpenFlags(manifest, registry), null, 2)}\n`;
}

/** One authored manifest as the bench shows it (doc 118, no derived fields). */
export function manifestYaml(manifest: ConsumerManifest): string {
  return manifestHeader(manifest) + toYaml(manifest as unknown as YamlValue);
}

function manifestHeader(manifest: ConsumerManifest): string {
  return (
    `# ${manifest.id}/icon-consumer.yaml - authored by the app, prepared by icme (uncommitted)\n` +
    `# One manifest: slots are the icon bindings; panels own their elements.\n`
  );
}
