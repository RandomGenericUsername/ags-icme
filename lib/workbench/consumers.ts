// Consumer icon-usage declarations (REQ-018).
//
// The workbench tree is owned by the app-side declarations, not by the bar's
// emitted descriptor. Provisioning composes one declaration per consumer at
// `<spine>/icon-consumers/<consumer>.yaml`; a file is either a single
// declaration or a `{version: 1, consumers: [...]}` list document. This module
// reads that text into the platform's typed declaration (`readIconConsumer*`),
// collects many files without ever throwing at the caller, lints them against
// the loaded corpus and builds the read-only "wire a consumer" hint.
//
// Pure: no gi://*, no ags/* imports, no filesystem. The GTK screen enumerates
// the directory and hands the texts here; plain node tests read fixtures with
// `fs` and call the same functions.
//
// The declaration YAML is a small, fixed block shape. It is parsed by a
// deliberately narrow block reader (not a general YAML implementation) and the
// result is validated by the platform reader: the platform, not this file, is
// the one source of declaration truth.

import {
  lintIconConsumers,
  readIconConsumerDeclaration,
  readIconConsumerList,
  type IconConsumerDeclaration,
  type IconConsumerIssue,
} from "ags-platform/ports/icon-consumers";
import type { IconContext } from "ags-platform/ports/icon-consumers";
import type { IconGroup } from "ags-platform/ports/icon-source";
import type { Corpus } from "./corpus.ts";
import type { Surface } from "./layout.ts";

/** One declaration file's name and text, as the caller read them. */
export interface ConsumerDocument {
  /** A display name for the notice: the file's basename. */
  file: string;
  text: string;
}

/** The collected declarations plus the honest per-file notices. */
export interface ConsumerLoad {
  declarations: IconConsumerDeclaration[];
  /** Malformed files and duplicate ids, naming the file. */
  notices: string[];
}

// ---------------------------------------------------------------------------
// The narrow YAML reader
// ---------------------------------------------------------------------------

interface YamlLine {
  indent: number;
  content: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripComment(line: string): string {
  let quote: string | null = null;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote !== null) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "#") return line.slice(0, index);
  }
  return line;
}

function scalar(raw: string): unknown {
  const value = raw.trim();
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1).trim();
    if (inner === "") return [];
    return inner.split(",").map((entry) => scalar(entry));
  }
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null" || value === "~" || value === "") return null;
  if (/^-?\d+$/.test(value)) return Number(value);
  if (/^-?\d+\.\d+$/.test(value)) return Number(value);
  return value;
}

function keyValue(content: string): { key: string; value: string } {
  const at = content.indexOf(":");
  if (at <= 0) {
    throw new Error(`expected a 'key: value' row, got ${JSON.stringify(content)}`);
  }
  return { key: content.slice(0, at).trim(), value: content.slice(at + 1).trim() };
}

function isItem(line: YamlLine): boolean {
  return line.content === "-" || line.content.startsWith("- ");
}

/**
 * The value of a mapping entry whose key sits at `keyIndent`.
 *
 * A block sequence may sit at the SAME indentation as its key — that is
 * PyYAML's default when provisioning composes the declarations:
 *
 *   surfaces:
 *   - solid
 *
 * so an empty value followed by an item at `keyIndent` is a sequence, not a
 * null. A deeper indent is the usual nested block; a same-indent non-item is
 * the next key (null value).
 */
function parseEntryValue(
  lines: YamlLine[],
  index: number,
  keyIndent: number,
  raw: string,
): [unknown, number] {
  if (raw !== "") return [scalar(raw), index];
  if (index >= lines.length) return [null, index];
  const next = lines[index];
  if (next.indent > keyIndent) return parseBlock(lines, index, next.indent);
  if (next.indent === keyIndent && isItem(next)) return parseSequence(lines, index, keyIndent);
  return [null, index];
}

function parseMap(lines: YamlLine[], start: number, indent: number): [Record<string, unknown>, number] {
  const out: Record<string, unknown> = {};
  let index = start;
  while (index < lines.length && lines[index].indent === indent && !isItem(lines[index])) {
    const entry = keyValue(lines[index].content);
    index += 1;
    const [value, next] = parseEntryValue(lines, index, indent, entry.value);
    out[entry.key] = value;
    index = next;
  }
  return [out, index];
}

function parseSequenceItem(
  lines: YamlLine[],
  index: number,
  indent: number,
): [unknown, number] {
  const rest = lines[index].content.replace(/^-\s*/, "");
  if (rest === "") {
    if (index + 1 < lines.length && lines[index + 1].indent > indent) {
      return parseBlock(lines, index + 1, lines[index + 1].indent);
    }
    return [null, index + 1];
  }
  if (!rest.includes(":")) return [scalar(rest), index + 1];

  // A sequence item that starts a mapping (`- label: "Bar"`). The rest of the
  // mapping sits at the item's child indent.
  const out: Record<string, unknown> = {};
  const first = keyValue(rest);
  let cursor = index + 1;
  if (first.value === "") {
    if (cursor < lines.length && lines[cursor].indent > indent) {
      const [value, next] = parseBlock(lines, cursor, lines[cursor].indent);
      out[first.key] = value;
      cursor = next;
    } else {
      out[first.key] = null;
    }
  } else {
    out[first.key] = scalar(first.value);
  }
  while (cursor < lines.length && lines[cursor].indent > indent) {
    const childIndent = lines[cursor].indent;
    const entry = keyValue(lines[cursor].content);
    cursor += 1;
    const [value, next] = parseEntryValue(lines, cursor, childIndent, entry.value);
    out[entry.key] = value;
    cursor = next;
  }
  return [out, cursor];
}

function parseSequence(lines: YamlLine[], start: number, indent: number): [unknown[], number] {
  const out: unknown[] = [];
  let index = start;
  while (index < lines.length && lines[index].indent === indent && isItem(lines[index])) {
    const [value, next] = parseSequenceItem(lines, index, indent);
    out.push(value);
    index = next;
  }
  return [out, index];
}

function parseBlock(lines: YamlLine[], start: number, indent: number): [unknown, number] {
  return isItem(lines[start])
    ? parseSequence(lines, start, indent)
    : parseMap(lines, start, indent);
}

/**
 * Parse the declaration YAML into the plain value the platform reader wants.
 * JSON is accepted too (it is a YAML subset) so a composed list document can
 * be emitted as JSON without a second path.
 */
export function parseConsumerYaml(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed === "") throw new Error("the declaration file is empty");
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }
  const lines: YamlLine[] = [];
  for (const raw of text.split("\n")) {
    if (raw.includes("\t")) throw new Error("tab indentation is not supported");
    const withoutComment = stripComment(raw);
    if (withoutComment.trim() === "") continue;
    lines.push({
      indent: withoutComment.length - withoutComment.trimStart().length,
      content: withoutComment.trim(),
    });
  }
  if (lines.length === 0) throw new Error("the declaration file has no rows");
  const [value, next] = parseBlock(lines, 0, lines[0].indent);
  if (next !== lines.length) {
    throw new Error(`unreadable row: ${JSON.stringify(lines[next].content)}`);
  }
  return value;
}

/**
 * Parse one file into declarations: a single declaration or a list document.
 * Throws the platform's `IconConsumerError` on any contract violation.
 */
export function parseConsumerDocument(text: string): IconConsumerDeclaration[] {
  const value = parseConsumerYaml(text);
  if (isRecord(value) && Array.isArray(value.consumers)) {
    return [...readIconConsumerList(value).consumers];
  }
  return [readIconConsumerDeclaration(value)];
}

/**
 * Collect many declaration files. A malformed file and a duplicate consumer id
 * are notices that name the file; every other declaration still loads. The
 * caller never has to catch: this is the tree's input, not a validator gate.
 */
export function collectConsumerDeclarations(entries: readonly ConsumerDocument[]): ConsumerLoad {
  const notices: string[] = [];
  const byId = new Map<string, { file: string; declaration: IconConsumerDeclaration }>();
  const files = [...entries].sort((left, right) => left.file.localeCompare(right.file));
  for (const entry of files) {
    let declarations: IconConsumerDeclaration[];
    try {
      declarations = parseConsumerDocument(entry.text);
    } catch (error) {
      notices.push(`${entry.file}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    for (const declaration of declarations) {
      const existing = byId.get(declaration.id);
      if (existing !== undefined) {
        notices.push(
          `${entry.file}: consumer "${declaration.id}" is already declared by ${existing.file}; skipped`,
        );
        continue;
      }
      byId.set(declaration.id, { file: entry.file, declaration });
    }
  }
  const declarations = [...byId.values()]
    .map((entry) => entry.declaration)
    .sort((left, right) => left.id.localeCompare(right.id));
  return { declarations, notices };
}

// ---------------------------------------------------------------------------
// Corpus-facing helpers: lint, ownership, wiring hint
// ---------------------------------------------------------------------------

/** The platform-lint view of the loaded corpus (structure only). */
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

/** The platform surface lint over every loaded declaration. */
export function lintDeclarations(
  declarations: readonly IconConsumerDeclaration[],
  corpus: Corpus,
): readonly IconConsumerIssue[] {
  return lintIconConsumers(declarations, iconGroupLookup(corpus));
}

/** The consumer that declares `group`, or null when it is unassigned. */
export function consumerIdForGroup(
  declarations: readonly IconConsumerDeclaration[],
  group: string,
): string | null {
  for (const declaration of declarations) {
    if (declaration.groups.includes(group)) return declaration.id;
  }
  return null;
}

/** Every group at least one declaration claims. */
export function declaredGroups(declarations: readonly IconConsumerDeclaration[]): Set<string> {
  const groups = new Set<string>();
  for (const declaration of declarations) {
    for (const group of declaration.groups) groups.add(group);
  }
  return groups;
}

/** The context whose default surface is `surface` (a starting suggestion). */
export function suggestedContext(surface: Surface): IconContext {
  if (surface === "wallpaper") return "bar";
  if (surface === "solid") return "overlay";
  return "window";
}

/** The read-only instruction panel for an unassigned group. */
export interface WiringHint {
  group: string;
  surface: Surface;
  /** The target app's declaration id placeholder. */
  consumerId: string;
  categoryLabel: string;
  context: IconContext;
  /** A copyable single-declaration YAML entry. */
  declaration: string;
  /** The platform call-site patterns (state-key and variant). */
  stateCall: string;
  variantCall: string;
  /** The ordered next steps, including the no-app-write rule. */
  steps: string[];
}

/**
 * Build the "wire a consumer" hint. `variants` is only used to make the
 * variant call-site copyable; a group with no known row keeps a placeholder.
 */
export function wiringHint(
  group: string,
  surface: Surface,
  variants: readonly string[] = [],
): WiringHint {
  const consumerId = "your-app";
  const categoryLabel = "New category";
  const context = suggestedContext(surface);
  const variant = variants[0] ?? "<variant>";
  const declaration = [
    `# <consumer>/icon-consumers.yaml`,
    `version: 1`,
    `id: ${consumerId}`,
    `surfaces:`,
    `  - ${surface}`,
    `groups:`,
    `  - ${group}`,
    `categories:`,
    `  - label: ${categoryLabel}`,
    `    context: ${context}`,
    `    surface: ${surface}`,
    `    groups:`,
    `      - ${group}`,
  ].join("\n");
  const stateCall = `iconByStateKey("${group}", "${surface}", (state) => state.stateKey)`;
  const variantCall = `iconByVariant("${group}", "${surface}", (state) => "${variant}")`;
  return {
    group,
    surface,
    consumerId,
    categoryLabel,
    context,
    declaration,
    stateCall,
    variantCall,
    steps: [
      `1. Add the declaration entry below to the consuming app's icon-consumers.yaml.`,
      `2. Provision it to <spine>/icon-consumers/<consumer>.yaml, then reload this bench.`,
      `3. Paint the group through the platform icon source at the call site below.`,
      `4. This bench never writes into an app repo - a save touches only the corpus.`,
    ],
  };
}
