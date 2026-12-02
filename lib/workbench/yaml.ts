// A deliberately small YAML reader/writer for the workbench's data files.
//
// The app only reads a fixed, block-shaped subset: consumer manifests (doc 118
// §4), `categories.yaml`, and `icons.yaml` rows. It is NOT a general YAML
// implementation. The reader accepts the subset the app repos and PyYAML
// actually emit (block maps, block sequences at the key indentation, inline
// `[...]`/`{...}` values, quoted scalars, comments). Anything outside it throws
// with the offending row, so a malformed file is a named notice, never a
// silently partial tree.
//
// Pure: no gi://*, no ags/* imports.

export type YamlValue =
  | string
  | number
  | boolean
  | null
  | YamlValue[]
  | { [key: string]: YamlValue };

export interface YamlLine {
  indent: number;
  content: string;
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

/** Split on `separator` at bracket/brace/quote depth zero. */
function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote !== null) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "[" || char === "{") depth += 1;
    else if (char === "]" || char === "}") depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function firstKeyColon(text: string): number {
  let quote: string | null = null;
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote !== null) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "[" || char === "{") depth += 1;
    else if (char === "]" || char === "}") depth -= 1;
    else if (char === ":" && depth === 0) return index;
  }
  return -1;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1).replace(/\\(["'\\])/g, "$1");
    }
  }
  return trimmed;
}

function scalar(raw: string): YamlValue {
  const value = raw.trim();
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return unquote(value);
    }
  }
  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1).trim();
    if (inner === "") return [];
    return splitTopLevel(inner, ",").map((entry) => scalar(entry));
  }
  if (value.startsWith("{") && value.endsWith("}")) {
    const inner = value.slice(1, -1).trim();
    if (inner === "") return {};
    const out: Record<string, YamlValue> = {};
    for (const entry of splitTopLevel(inner, ",")) {
      const at = firstKeyColon(entry);
      if (at <= 0) throw new Error(`expected a flow-map 'key: value', got ${JSON.stringify(entry.trim())}`);
      out[unquote(entry.slice(0, at))] = scalar(entry.slice(at + 1));
    }
    return out;
  }
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null" || value === "~" || value === "") return null;
  if (/^-?\d+$/.test(value)) return Number(value);
  if (/^-?\d+\.\d+$/.test(value)) return Number(value);
  return value;
}

function keyValue(content: string): { key: string; value: string } {
  const at = firstKeyColon(content);
  if (at <= 0) {
    throw new Error(`expected a 'key: value' row, got ${JSON.stringify(content)}`);
  }
  return { key: unquote(content.slice(0, at)), value: content.slice(at + 1).trim() };
}

function isItem(line: YamlLine): boolean {
  return line.content === "-" || line.content.startsWith("- ");
}

/**
 * The value of a mapping entry whose key sits at `keyIndent`.
 *
 * A block sequence may sit at the SAME indentation as its key that is PyYAML's
 * default when provisioning composes the declarations:
 *
 *   slots:
 *   - id: bar-audio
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
): [YamlValue, number] {
  if (raw !== "") return [scalar(raw), index];
  if (index >= lines.length) return [null, index];
  const next = lines[index];
  if (next.indent > keyIndent) return parseBlock(lines, index, next.indent);
  if (next.indent === keyIndent && isItem(next)) return parseSequence(lines, index, keyIndent);
  return [null, index];
}

function parseMap(
  lines: YamlLine[],
  start: number,
  indent: number,
): [Record<string, YamlValue>, number] {
  const out: Record<string, YamlValue> = {};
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
): [YamlValue, number] {
  const rest = lines[index].content.replace(/^-\s*/, "");
  if (rest === "") {
    if (index + 1 < lines.length && lines[index + 1].indent > indent) {
      return parseBlock(lines, index + 1, lines[index + 1].indent);
    }
    return [null, index + 1];
  }
  if (rest.startsWith("{") || rest.startsWith("[")) {
    return [scalar(rest), index + 1];
  }
  if (!rest.includes(":")) return [scalar(rest), index + 1];

  // A sequence item that starts a mapping (`- label: "Bar"`). The rest of the
  // mapping sits at the item's child indent.
  const out: Record<string, YamlValue> = {};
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

function parseSequence(lines: YamlLine[], start: number, indent: number): [YamlValue[], number] {
  const out: YamlValue[] = [];
  let index = start;
  while (index < lines.length && lines[index].indent === indent && isItem(lines[index])) {
    const [value, next] = parseSequenceItem(lines, index, indent);
    out.push(value);
    index = next;
  }
  return [out, index];
}

function parseBlock(lines: YamlLine[], start: number, indent: number): [YamlValue, number] {
  return isItem(lines[start])
    ? parseSequence(lines, start, indent)
    : parseMap(lines, start, indent);
}

/**
 * Parse the supported YAML subset. JSON is accepted too (it is a YAML subset)
 * so a composed artifact can be emitted as JSON without a second path.
 */
export function parseYaml(text: string): YamlValue {
  const trimmed = text.trim();
  if (trimmed === "") throw new Error("the file is empty");
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed) as YamlValue;
  }
  const lines: YamlLine[] = [];
  for (const raw of text.split("\n")) {
    if (raw.includes("\t")) throw new Error("tab indentation is not supported");
    const withoutComment = stripComment(raw);
    if (withoutComment.trim() === "" || withoutComment.trim() === "---") continue;
    lines.push({
      indent: withoutComment.length - withoutComment.trimStart().length,
      content: withoutComment.trim(),
    });
  }
  if (lines.length === 0) throw new Error("the file has no rows");
  const [value, next] = parseBlock(lines, 0, lines[0].indent);
  if (next !== lines.length) {
    throw new Error(`unreadable row: ${JSON.stringify(lines[next].content)}`);
  }
  return value;
}

// ---------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------

/**
 * YAML 1.1 resolves these unquoted words to booleans/null (PyYAML does, even
 * though our reader is stricter). A literal text value such as `Off` must be
 * quoted or the app's PyYAML-generated JSON disagrees with ours.
 */
const YAML_11_WORDS = /^(?:y|yes|n|no|true|false|on|off|null|~)$/i;

function quote(value: string): string {
  if (value === "") return '""';
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return JSON.stringify(value);
  if (YAML_11_WORDS.test(value)) return JSON.stringify(value);
  if (/^[A-Za-z0-9_./@+-]+$/.test(value)) return value;
  return JSON.stringify(value);
}

function writeScalar(value: YamlValue): string {
  if (value === null) return "null";
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  if (typeof value === "string") return quote(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[${value.map((entry) => writeScalar(entry)).join(", ")}]`;
  }
  if (Object.keys(value).length === 0) return "{}";
  return `{ ${Object.entries(value)
    .map(([key, entry]) => `${key}: ${writeScalar(entry)}`)
    .join(", ")} }`;
}

function writeMap(value: Record<string, YamlValue>, indent: number): string[] {
  const pad = " ".repeat(indent);
  const lines: string[] = [];
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) continue;
    if (Array.isArray(entry) && entry.length > 0 && entry.every((item) => typeof item === "object" && item !== null && !Array.isArray(item))) {
      lines.push(`${pad}${key}:`);
      for (const item of entry) {
        const child = writeMap(item as Record<string, YamlValue>, indent + 4);
        const first = child.shift() ?? `${" ".repeat(indent + 2)}{}`;
        lines.push(`${" ".repeat(indent + 2)}- ${first.trimStart()}`);
        lines.push(...child);
      }
    } else if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
      lines.push(`${pad}${key}:`);
      lines.push(...writeMap(entry as Record<string, YamlValue>, indent + 2));
    } else {
      lines.push(`${pad}${key}: ${writeScalar(entry)}`);
    }
  }
  return lines;
}

/** Round-trippable YAML for the manifest tab and the prepared slot edit. */
export function toYaml(value: YamlValue): string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return `${writeScalar(value)}\n`;
  }
  return `${writeMap(value, 0).join("\n")}\n`;
}
