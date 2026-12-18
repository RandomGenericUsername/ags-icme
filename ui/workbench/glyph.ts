// Icon rasterisation for the workbench chrome. Every glyph in the inventory is an
// SVG string from the engine, rendered through librsvg: no font-fallback
// Unicode iconography anywhere (chrome spec).

import { Gdk, Gtk } from "ags/gtk4";
import GdkPixbuf from "gi://GdkPixbuf?version=2.0";

const cache = new Map<string, Gdk.Texture>();
const rasterCache = new Map<string, GdkPixbuf.Pixbuf>();
let blank: Gdk.Texture | null = null;

/** 1x1 transparent texture for a slot with no art (never ask Rsvg to parse ""). */
function blankTexture(): Gdk.Texture {
  if (blank !== null) return blank;
  const pixbuf = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, 1, 1);
  pixbuf.fill(0x00000000);
  blank = Gdk.Texture.new_for_pixbuf(pixbuf);
  return blank;
}

/**
 * Rasterise one SVG string; the same bytes always give the same texture.
 * An empty/unparseable document returns the blank texture instead of throwing:
 * a slice that paints before its corpus lands must not abort the mount queue
 * (the REQ-013 empty-corpus regression).
 *
 * The requested size is handed to the vector loader via size-prepared so
 * librsvg renders at 28px directly (antialiased, aspect preserved). Rendering
 * a 1024px raster and bilinear-downscaling it skipped pixels and looked
 * pixelated/stretched.
 */
export function textureForSvg(svg: string, size?: number): Gdk.Texture {
  const text = String(svg ?? "");
  if (!text.includes("<svg")) return blankTexture();
  const key = size === undefined ? text : `${size}:${text}`;
  const cached = cache.get(key);
  if (cached) return cached;
  try {
    const loader = new GdkPixbuf.PixbufLoader();
    if (size !== undefined && size > 0) {
      loader.connect("size-prepared", (target: GdkPixbuf.PixbufLoader, width: number, height: number) => {
        const sourceW = Number(width);
        const sourceH = Number(height);
        if (!(sourceW > 0) || !(sourceH > 0)) return;
        const scale = size / Math.max(sourceW, sourceH);
        target.set_size(
          Math.max(1, Math.round(sourceW * scale)),
          Math.max(1, Math.round(sourceH * scale)),
        );
      });
    }
    loader.write(new TextEncoder().encode(text));
    loader.close();
    const pixbuf = loader.get_pixbuf();
    if (pixbuf === null) return blankTexture();
    const texture = Gdk.Texture.new_for_pixbuf(pixbuf);
    if (cache.size > 512) cache.clear();
    cache.set(key, texture);
    return texture;
  } catch {
    return blankTexture();
  }
}

/**
 * Rasterise an SVG directly to a pixbuf at a target size (aspect preserved).
 * The shape editor's offscreen ID-buffer pass reads its pixels, so it needs the
 * Pixbuf itself rather than a Gdk.Texture. Unparseable bytes return null.
 */
export function rasterizeSvg(svg: string, size?: number): GdkPixbuf.Pixbuf | null {
  const text = String(svg ?? "");
  if (!text.includes("<svg")) return null;
  const key = size === undefined ? text : `${size}:${text}`;
  const cached = rasterCache.get(key);
  if (cached) return cached;
  try {
    const loader = new GdkPixbuf.PixbufLoader();
    if (size !== undefined && size > 0) {
      loader.connect("size-prepared", (target: GdkPixbuf.PixbufLoader, width: number, height: number) => {
        const sourceW = Number(width);
        const sourceH = Number(height);
        if (!(sourceW > 0) || !(sourceH > 0)) return;
        const scale = size / Math.max(sourceW, sourceH);
        target.set_size(
          Math.max(1, Math.round(sourceW * scale)),
          Math.max(1, Math.round(sourceH * scale)),
        );
      });
    }
    loader.write(new TextEncoder().encode(text));
    loader.close();
    const pixbuf = loader.get_pixbuf();
    if (pixbuf === null) return null;
    if (rasterCache.size > 96) rasterCache.clear();
    rasterCache.set(key, pixbuf);
    return pixbuf;
  } catch {
    return null;
  }
}

/** A true-size icon picture (28px in the bar, 20px in the panel). */
export function iconPicture(svg: string, size: number): Gtk.Picture {
  return new Gtk.Picture({
    paintable: textureForSvg(svg, size),
    content_fit: Gtk.ContentFit.CONTAIN,
    width_request: size,
    height_request: size,
    can_shrink: true,
  });
}

/** A small chrome glyph (close, sliders, chevron, swatch). */
export function glyphPicture(svg: string, width: number, height: number): Gtk.Picture {
  return new Gtk.Picture({
    paintable: textureForSvg(svg),
    content_fit: Gtk.ContentFit.CONTAIN,
    width_request: width,
    height_request: height,
    can_shrink: true,
  });
}

/**
 * A chrome glyph that must never be squeezed by a long row label: the same
 * SVG at the same px on every row (`CHROME.rowChevron`).
 */
export function fixedGlyphPicture(svg: string, size: number): Gtk.Picture {
  return new Gtk.Picture({
    paintable: textureForSvg(svg),
    content_fit: Gtk.ContentFit.CONTAIN,
    width_request: size,
    height_request: size,
    can_shrink: false,
  });
}

export const GLYPHS = {
  close: (color = "currentColor"): string =>
    `<svg viewBox="0 0 11 11" xmlns="http://www.w3.org/2000/svg">` +
    `<path d="M2 2l7 7M9 2l-7 7" stroke="${color}" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  sliders: (color = "currentColor"): string =>
    `<svg viewBox="0 0 11 11" xmlns="http://www.w3.org/2000/svg">` +
    `<path d="M1.5 2.8h8M1.5 5.5h8M1.5 8.2h8" stroke="${color}" stroke-width="1.2"/>` +
    `<circle cx="3.6" cy="2.8" r="1.5" fill="${color}"/>` +
    `<circle cx="7.4" cy="5.5" r="1.5" fill="${color}"/>` +
    `<circle cx="2.8" cy="8.2" r="1.5" fill="${color}"/></svg>`,
  plus: (color = "currentColor"): string =>
    `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">` +
    `<path d="M12 5v14M5 12h14" stroke="${color}" stroke-width="2" stroke-linecap="round"/></svg>`,
  chevron: (color = "#6d7480"): string =>
    `<svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg">` +
    `<path d="M3 1l4 4-4 4" fill="none" stroke="${color}" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  /** Settings/gear chrome for the panel control (never a bar slot). */
  gear: (color = "currentColor"): string =>
    `<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg">` +
    `<circle cx="8" cy="8" r="3" fill="none" stroke="${color}" stroke-width="1.5"/>` +
    `<path d="M8 1.4v2.2M8 12.4v2.2M1.4 8h2.2M12.4 8h2.2M3.3 3.3l1.6 1.6M11.1 11.1l1.6 1.6M12.7 3.3l-1.6 1.6M4.9 11.1l-1.6 1.6" stroke="${color}" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  /** Ink swatch: the surface band with the computed ink dot inside it. */
  swatch: (band: string, ink: string): string =>
    `<svg viewBox="0 0 18 14" xmlns="http://www.w3.org/2000/svg">` +
    `<rect x="0.5" y="0.5" width="17" height="13" rx="3.5" fill="${band}" stroke="rgba(255,255,255,0.25)"/>` +
    `<rect x="7" y="4" width="4" height="6" rx="1" fill="${ink}"/></svg>`,
};
