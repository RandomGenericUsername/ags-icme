// Pure SVG helpers for the preview: shape extraction, offscreen ID-buffer
// rewriting (design D7), unresolved-hatch injection, highlight overlays, and
// widget-to-pixbuf coordinate mapping.
//
// Kept dependency-free with erasable types only so plain node can run it
// (see tests/svg.mjs). GTK/Rsvg pixbuf rendering lives in ui/workbench/glyph.ts.

export interface ShapeInfo {
  /** 1-based index; 0 is reserved for background/transparent. */
  id: number;
  /** Placeholder from fill/stroke, or null for statically painted shapes. */
  placeholder: string | null;
  /** Painted attribute carrying the placeholder: "fill" or "stroke". */
  paintAttr: "fill" | "stroke";
  /**
   * The literal paint value when the shape carries no placeholder (a bare
   * shape; `"#rrggbb"` or `"none"`), else null. The bare-shape pane shows it.
   */
  literal: string | null;
  /** Source text of the shape element (for highlight overlays). */
  element: string;
  /** Tag name (path, rect, circle, …). */
  tag: string;
  /**
   * Set when the painted attribute is inherited from an ancestor `<g>` rather
   * than written on the shape. Rewriting it would silently override the group;
   * `withPaintPlaceholder` refuses instead.
   */
  inheritedFromGroup?: "fill" | "stroke";
}

const SHAPE_RE =
  /<(path|rect|circle|ellipse|line|polyline|polygon)\b((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/>|>([\s\S]*?)<\/\1>)/g;

/** Elements whose shapes are definitions/geometry, never icon targets. */
const NON_TARGET_RE = /<(defs|clipPath|mask|symbol)\b[^>]*>[\s\S]*?<\/\1\s*>/g;
const NON_TARGET_SELF_RE = /<(defs|clipPath|mask|symbol)\b[^>]*\/>/g;

const ATTR_VALUE_SOURCE = (name: string): string =>
  `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`;

const ATTR_RE = (name: string): RegExp => new RegExp(ATTR_VALUE_SOURCE(name), "");

const PLACEHOLDER_VALUE_RE = /\{\{(\w+)\}\}/;

function attrValue(element: string, name: string): string | null {
  const match = ATTR_RE(name).exec(element);
  return match ? (match[1] ?? match[2] ?? null) : null;
}

function placeholderOf(value: string | null): string | null {
  if (value === null) return null;
  const match = PLACEHOLDER_VALUE_RE.exec(value);
  return match ? match[1] : null;
}

/** Ranges occupied by `<defs>`/`<clipPath>`/`<mask>`/`<symbol>`. */
function nonTargetRanges(svgBody: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  for (const re of [NON_TARGET_RE, NON_TARGET_SELF_RE]) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(svgBody)) !== null) {
      ranges.push({ start: match.index, end: match.index + match[0].length });
    }
  }
  return ranges;
}

function insideRanges(index: number, ranges: Array<{ start: number; end: number }>): boolean {
  return ranges.some((range) => index >= range.start && index < range.end);
}

/**
 * The innermost `<g>` paint inherited at `index`. Root `<svg>` paint is
 * handled separately: it is the document default, not an ancestor group.
 */
function ancestorGroupPaint(
  before: string,
): { fill: string | null; stroke: string | null } {
  const tagRe = /<(\/?)(g|svg)\b([^>]*)>/g;
  const stack: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(before)) !== null) {
    if (match[2] !== "g") continue;
    if (match[3].trimEnd().endsWith("/")) continue;
    if (match[1] === "/") stack.pop();
    else stack.push(match[3]);
  }
  const attrs = stack[stack.length - 1];
  if (attrs === undefined) return { fill: null, stroke: null };
  return { fill: attrValue(attrs, "fill"), stroke: attrValue(attrs, "stroke") };
}

/** Extract top-level shape elements in document order. */
export function extractShapes(svgBody: string): ShapeInfo[] {
  // Paint attributes inherit from the root <svg> element: icons like the
  // power menu set fill="none" there and paint shapes via stroke, so a
  // shape without its own fill attribute must consult the root before the
  // "missing fill paints black" default applies.
  const rootTag = /<svg\b[^>]*>/.exec(svgBody)?.[0] ?? "";
  const rootFill = attrValue(rootTag, "fill");
  const rootStroke = attrValue(rootTag, "stroke");
  const excluded = nonTargetRanges(svgBody);
  const shapes: ShapeInfo[] = [];
  SHAPE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  let id = 0;
  while ((match = SHAPE_RE.exec(svgBody)) !== null) {
    if (insideRanges(match.index, excluded)) continue;
    id += 1;
    const element = match[0];
    const ownFill = attrValue(element, "fill");
    const ownStroke = attrValue(element, "stroke");
    const inherited = ancestorGroupPaint(svgBody.slice(0, match.index));
    const fill = ownFill ?? inherited.fill ?? rootFill;
    const stroke = ownStroke ?? inherited.stroke ?? rootStroke;
    // Fill wins unless explicitly none (SVG default fill is black, so a
    // missing fill attribute still paints).
    const useStroke = fill === "none";
    const paintValue = useStroke ? stroke : fill;
    const placeholder = placeholderOf(paintValue);
    const inheritedFromGroup = useStroke
      ? ownStroke === null && inherited.stroke !== null
        ? "stroke"
        : undefined
      : ownFill === null && inherited.fill !== null
        ? "fill"
        : undefined;
    shapes.push({
      id,
      placeholder,
      paintAttr: useStroke ? "stroke" : "fill",
      literal: placeholder === null ? paintValue : null,
      element,
      tag: match[1],
      ...(inheritedFromGroup === undefined ? {} : { inheritedFromGroup }),
    });
  }
  return shapes;
}

/**
 * Rewrite one shape's painted attribute to `{{TOKEN}}` (the in-memory twin of
 * `itr template set-placeholder`). Returns null when the shape id is absent.
 * Only the paint attribute is touched; opacity attributes are written by
 * `withOpacityPlaceholder` (itr v0.6.0 authors those).
 */
export function withPaintPlaceholder(
  svgBody: string,
  shapeId: number,
  token: string,
): string | null {
  const shape = extractShapes(svgBody).find((entry) => entry.id === shapeId);
  if (!shape) return null;
  // The paint comes from an ancestor <g>: writing the attribute here would
  // silently override the group and change every sibling. Refuse instead.
  if (shape.inheritedFromGroup !== undefined) return null;
  const element = setAttr(shape.element, shape.paintAttr, `{{${token}}}`);
  return svgBody.replace(shape.element, () => element);
}

/** The opacity attributes itr v0.6.0 can author on a shape. */
export type OpacityAttr = "fill-opacity" | "stroke-opacity" | "opacity";

export const OPACITY_ATTRS: readonly OpacityAttr[] = [
  "fill-opacity",
  "stroke-opacity",
  "opacity",
];

/**
 * Write `{{OPACITY_*}}` to one shape's opacity attribute (the in-memory twin of
 * `itr template set-placeholder --attr`). A missing attribute is added to the
 * opening tag; the shape's paint is never touched.
 */
export function withOpacityPlaceholder(
  svgBody: string,
  shapeId: number,
  token: string,
  attr: OpacityAttr,
): string | null {
  if (!OPACITY_ATTRS.includes(attr)) return null;
  const shape = extractShapes(svgBody).find((entry) => entry.id === shapeId);
  if (!shape) return null;
  const element = setAttr(shape.element, attr, `{{${token}}}`);
  return svgBody.replace(shape.element, () => element);
}

/** Unique flat RGB for a shape id (exact values survive the pixbuf path). */
export function idColorFor(id: number): string {
  const r = id & 0xff;
  const g = (id >> 8) & 0xff;
  const b = (id >> 16) & 0xff;
  const hex = (n: number): string => n.toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/** Decode an ID color back to a shape id; 0 means background/transparent. */
export function shapeIdFromPixel(r: number, g: number, b: number, a: number): number {
  if (a === 0) return 0;
  return r | (g << 8) | (b << 16);
}

function setAttr(element: string, name: string, value: string): string {
  if (ATTR_RE(name).test(element)) {
    return element.replace(ATTR_RE(name), `${name}="${value}"`);
  }
  return element.replace(/(\/>|>[\s\S]*<\/\w+>\s*)$/, ` ${name}="${value}"$1`);
}

function removeAttr(element: string, name: string): string {
  return element.replace(new RegExp(`\\s*\\b${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`, ""), "");
}

/**
 * A conservative well-formedness check for edited SVG source: balanced tags,
 * one `<svg>` root, comments/PIs ignored. It is not a full XML parser (the app
 * has no DOM), but it rejects the truncation/mismatch class a text rewrite can
 * introduce before the bytes reach the staging step.
 */
export function isWellFormedSvg(svg: string): boolean {
  if (typeof svg !== "string" || !/<svg\b/i.test(svg) || !/<\/svg\s*>/i.test(svg)) return false;
  const body = svg
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE[^>]*>/gi, "");
  const tagRe = /<(\/?)([A-Za-z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
  const stack: string[] = [];
  let sawSvg = false;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(body)) !== null) {
    if (body.slice(cursor, match.index).includes("<")) return false;
    cursor = match.index + match[0].length;
    const closing = match[1] === "/";
    const name = match[2];
    const selfClosing = match[4] === "/";
    if (closing) {
      if (stack.pop() !== name) return false;
    } else if (name.toLowerCase() === "svg") {
      sawSvg = true;
      if (!selfClosing) stack.push(name);
    } else if (!selfClosing) {
      stack.push(name);
    }
  }
  if (body.slice(cursor).includes("<")) return false;
  return sawSvg && stack.length === 0;
}

/**
 * Rewrite every shape's paint in its unique ID color for the offscreen
 * hit-test pass. Structural twin of the visible pass: same geometry,
 * flat opaque colors. Shapes explicitly filled "none" keep no fill and
 * paint their stroke instead; elements with no stroke attribute get
 * stroke="none" so no hairline bleeds into neighboring ids.
 */
export function rewriteWithIdColors(svgBody: string): string {
  const shapes = extractShapes(svgBody);
  let out = svgBody;
  for (const shape of shapes) {
    const color = idColorFor(shape.id);
    let element = shape.element;
    if (shape.paintAttr === "stroke") {
      element = setAttr(element, "stroke", color);
      element = setAttr(element, "stroke-opacity", "1");
    } else {
      element = setAttr(element, "fill", color);
      element = setAttr(element, "fill-opacity", "1");
      if (attrValue(shape.element, "stroke") === null) {
        element = setAttr(element, "stroke", "none");
      } else {
        element = setAttr(element, "stroke", color);
      }
    }
    out = out.replace(shape.element, () => element);
  }
  return out;
}

const HATCH_DEFS =
  `<defs><pattern id="icme-unresolved" width="12" height="12" ` +
  `patternTransform="rotate(45)" patternUnits="userSpaceOnUse">` +
  `<rect width="12" height="12" fill="#3a3f47"/>` +
  `<line x1="0" y1="0" x2="0" y2="12" stroke="#e0a45e" stroke-width="3"/>` +
  `</pattern></defs>`;

/** Inject the hatch pattern backing UNRESOLVED_FILL into a substituted body. */
export function withHatchDefs(substitutedSvg: string): string {
  return substitutedSvg.replace(/<svg\b[^>]*>/, (open) => `${open}${HATCH_DEFS}`);
}

/**
 * Append an outline duplicate of one shape for hover/selection highlight.
 * Keeps the shape's geometry, drops its paint, strokes in the given color.
 */
export function withHighlight(
  substitutedSvg: string,
  shape: ShapeInfo,
  color: string,
  strokeWidth: number,
): string {
  let element = removeAttr(shape.element, "fill");
  element = removeAttr(element, "stroke");
  element = removeAttr(element, "fill-opacity");
  element = removeAttr(element, "stroke-opacity");
  element = setAttr(element, "fill", "none");
  element = setAttr(element, "stroke", color);
  element = setAttr(element, "stroke-width", String(strokeWidth));
  return substitutedSvg.replace(/<\/svg\s*>\s*$/, () => `${element}</svg>`);
}

export interface PixbufPoint {
  px: number;
  py: number;
}

/**
 * Map a widget click to pixbuf pixels for a CONTAIN-fit picture
 * (aspect-preserving, centered). Returns null when the click lands on
 * letterbox bars.
 */
export function mapClickToPixbuf(
  x: number,
  y: number,
  allocWidth: number,
  allocHeight: number,
  bufWidth: number,
  bufHeight: number,
): PixbufPoint | null {
  if (allocWidth <= 0 || allocHeight <= 0 || bufWidth <= 0 || bufHeight <= 0) {
    return null;
  }
  const scale = Math.min(allocWidth / bufWidth, allocHeight / bufHeight);
  const contentWidth = bufWidth * scale;
  const contentHeight = bufHeight * scale;
  const offsetX = (allocWidth - contentWidth) / 2;
  const offsetY = (allocHeight - contentHeight) / 2;
  const px = Math.floor((x - offsetX) / scale);
  const py = Math.floor((y - offsetY) / scale);
  if (px < 0 || py < 0 || px >= bufWidth || py >= bufHeight) return null;
  return { px, py };
}

export interface UsageCount {
  shapes: number;
  variants: number;
}

/**
 * Count shapes using a placeholder across variant bodies: total shapes and
 * the number of variants containing at least one such shape.
 */
export function usageCount(svgBodies: string[], placeholder: string): UsageCount {
  let shapes = 0;
  let variants = 0;
  for (const body of svgBodies) {
    const hits = extractShapes(body).filter((shape) => shape.placeholder === placeholder);
    if (hits.length > 0) variants += 1;
    shapes += hits.length;
  }
  return { shapes, variants };
}
