// Pure SVG text handling for the workbench: import normalisation, real
// parsing (shapes / literal colors / existing tokens) and the geometry
// signature the ladder detector compares.
//
// No DOM: the real app is GTK, so the parser is the repo's existing
// shape extractor plus attribute regexes. That keeps import and preview on the
// same reading of the bytes (`lib/svg.ts`).

import { extractShapes } from "../svg.ts";

export interface ParsedArt {
  /** Normalised SVG source (viewBox kept, presentation-only attrs dropped). */
  svg: string;
  /** Shape count (path/rect/circle/ellipse/line/polyline/polygon). */
  shapes: number;
  /** Literal `#hex` paints found in fill/stroke. */
  colors: string[];
  /** Existing `{{TOKEN}}` placeholders. */
  tokens: string[];
  /** Geometry-only signature (paint and opacity excluded). */
  signature: string;
}

const ROOT_RE = /<svg\b([^>]*)>([\s\S]*)<\/svg\s*>/i;
const SCRIPT_RE = /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi;
const PRESENTATION_ATTR_RE = /\s(?:width|height|class|style)\s*=\s*"[^"]*"/gi;
const VIEWBOX_RE = /\sviewBox\s*=\s*"[^"]*"/i;
const COLOR_ATTR_RE = /(?:fill|stroke)\s*=\s*"(#[0-9a-fA-F]{3,8})"/g;
const TOKEN_RE = /\{\{(\w+)\}\}/g;
const GEOMETRY_ATTRS = ["d", "x", "y", "cx", "cy", "r", "rx", "ry", "points", "x1", "y1", "x2", "y2", "width", "height"];

function attr(element: string, name: string): string {
  const match = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(element);
  return match ? match[1] : "";
}

/**
 * Normalise dropped/pasted SVG text: keep one `<svg>` root, drop scripts and
 * presentation-only attributes, ensure a viewBox. Returns null when the text
 * is not an SVG document.
 */
export function normalizeSvgText(text: string): string | null {
  const withoutScripts = String(text).replace(SCRIPT_RE, "").trim();
  const match = ROOT_RE.exec(withoutScripts);
  if (!match) return null;
  let head = match[1].replace(PRESENTATION_ATTR_RE, "");
  if (!VIEWBOX_RE.test(head)) head += ' viewBox="0 0 24 24"';
  return `<svg${head}>${match[2]}</svg>`;
}

/** Parse normalised SVG source for the import proposal. */
export function parseArt(text: string): ParsedArt | null {
  const svg = normalizeSvgText(text);
  if (svg === null) return null;
  const shapes = extractShapes(svg);
  const colors = new Set<string>();
  for (const match of svg.matchAll(COLOR_ATTR_RE)) colors.add(match[1]);
  const tokens = new Set<string>();
  for (const match of svg.matchAll(TOKEN_RE)) tokens.add(match[1]);
  return {
    svg,
    shapes: shapes.length,
    colors: [...colors],
    tokens: [...tokens],
    signature: signatureOf(shapes.map((shape) => shape.element), shapes.map((shape) => shape.tag)),
  };
}

function signatureOf(elements: string[], tags: string[]): string {
  const parts = elements.map((element, index) => {
    const geometry = GEOMETRY_ATTRS.map((name) => `${name}=${attr(element, name)}`).join(";");
    return `${tags[index]}:${geometry}`;
  });
  return parts.sort().join("|");
}

/**
 * Tokenize literal ink on PAINT attributes only: `fill`, `stroke` and gradient
 * `stop-color`. `url(#gradient)` paint-server references and any other hex
 * (ids, filter references, geometry) are left untouched.
 */
const PAINT_ATTR_RE = /(\b(?:fill|stroke|stop-color)\s*=\s*)("([^"]*)"|'([^']*)')/gi;

export function tokenizeForeground(svg: string): string {
  return svg.replace(PAINT_ATTR_RE, (_match, prefix: string, quoted: string, double: string, single: string) => {
    const value = double ?? single ?? "";
    if (/^\s*url\(/i.test(value)) return `${prefix}${quoted}`;
    const quote = quoted.startsWith("'") ? "'" : '"';
    const replaced = value.replace(/#[0-9a-fA-F]{3,8}\b/g, "{{COLOR_FOREGROUND}}");
    return `${prefix}${quote}${replaced}${quote}`;
  });
}

/** Whether a substituted markup still carries an unresolved `{{TOKEN}}`. */
export function hasUnresolvedToken(svg: string): boolean {
  return /\{\{\w+\}\}/.test(svg);
}

/**
 * Parse-to-serialize fixpoint used by the byte-identity fixture: the same
 * document read back must serialise to the same bytes (deterministic).
 */
export function canonicalize(svg: string): string {
  return normalizeSvgText(svg) ?? svg;
}
