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

/** The honest structure boundary shared by the UI and the README/tests. */
export const HONEST_STRUCTURE_NOTE =
  "Slots and panels are authored in the app manifests; this bench cannot create them (bar panel phase 2 is deferred). Assignment changes only an existing slot's group.";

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

/** Strip the projection's derived fields so the platform reader sees version 1. */
export function manifestDocument(text: string): unknown {
  const value = parseYaml(text);
  if (!isRecord(value)) return value;
  const copy: Record<string, YamlValue> = { ...value };
  for (const key of TOP_LEVEL_DERIVED) delete copy[key];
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
    ...(state === undefined ? {} : { state }),
    ...(variant === undefined ? {} : { variant }),
    ...(binding.style === undefined ? {} : { style: binding.style }),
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
        ...(slot.state === undefined ? {} : { state: slot.state }),
        ...(slot.variant === undefined ? {} : { variant: slot.variant }),
        ...(slot.style === undefined ? {} : { style: slot.style }),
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
      ...(binding.style === undefined ? {} : { style: binding.style }),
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
  /** The top-level slot id whose `group` changed. */
  slotId: string;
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
    return {
      ok: true,
      prepared: { manifest: next, yaml: manifestHeader(next) + toYaml(next as unknown as YamlValue), slotId: slot.id },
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
    return {
      ok: true,
      prepared: { manifest: next, yaml: manifestHeader(next) + toYaml(next as unknown as YamlValue), slotId: element.id },
    };
  }
  return { ok: false, reason: `slot ${JSON.stringify(targetId)} is not in consumer ${JSON.stringify(manifest.id)}` };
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
