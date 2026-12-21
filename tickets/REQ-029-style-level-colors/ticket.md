---
id: REQ-029
title: "Persist style-level color mappings and apply colors across a style"
kind: requirement
status: in-progress
lane: direct
links:
  openspec: none
  bmad: none
worktree: .worktrees/REQ-029/
branch: ticket/REQ-029-style-level-colors
---

# Persist style-level color mappings and apply colors across a style

## Requirement

The corpus has only group and variant color mappings, so applying one color to
every drawing of a style rewrote N templates and N variant pins and could leave
the style silently disagreeing with itself (the wifi badge drift). Add a real
persistent style layer (`style_mappings`) as the fourth layer of the merge order
and expose it in the icon bench without showing internal token names.

- `icons.yaml` group `style_mappings: {<style>: {TOKEN: value}}` is parsed into
  the workbench corpus (`GroupDef.styleMappings`), shown with origin `style`,
  and merged `defaults < group < style_mappings[<variant style>] < variant`.
- The engine stages real `stylePin` / `stylePinUnset` ops and write
  instructions (`itr mapping set/unset --style`), preserving the REQ-026
  single-swap staging invariant (one token has one pending scope).
- Applying a color or opacity to a shape at style scope canonicalizes the
  target token across the style, normalizes differing drawings through the
  existing placeholder-rewrite machinery (no SVG write for drawings already on
  the token), removes redundant/dead variant pins, and writes one style rule
  (or drops it when it repeats the inherited value). A drawing that cannot be
  normalized fails loudly with no partial staging.
- Re-applying a different color to a style-mapped part edits only the style
  rule (zero SVG writes). Variant pins still win (per-state exceptions).
- Reserved surface ink `COLOR_FOREGROUND` / `COLOR_JOIN` is never style-pinnable.
- The bench offers an in-window **Apply to** scope choice (This drawing /
  All drawings in the `<style>` style (N)) for both Color and Opacity, a
  **Defined for the `<style>` style** section with human summaries and
  Change/Remove actions, and style-aware "After applying" preview text. No
  `{{TOKEN}}` names appear in the UI or toasts.
- Preview (`envFull`) equals itr render with the style layer.

## Acceptance

- [ ] `readManifestRows` parses `style_mappings`; `artFromShow` handles origin
      `style`; `GroupDef.styleMappings` carries the layer.
- [ ] `envFull`/`colorMappings` precedence is defaults < group < style < variant
      including staged style pins/unsets; preview equals itr render.
- [ ] `stylePin`/`stylePinUnset` ops, write plan, `mappingSetArgv` /
      `mappingUnsetArgv` `--style`, and `save-gio` handling are wired.
- [ ] Style apply canonicalizes the token, normalizes divergent drawings (wifi
      badge drift fixture), removes old/dead variant pins, and skips SVG writes
      for drawings already on the token.
- [ ] Re-applying a different color at style scope writes one style pin and zero
      placeholder writes; a style pin equal to the inherited group/default value
      is dropped/unset (no dead pin).
- [ ] Reserved ink is refused at style scope; an un-normalizable drawing fails
      loudly with nothing staged.
- [ ] The bench has an in-window scope selector for Color and Opacity, the
      "Defined for the `<style>` style" section with Change/Remove, style-aware
      preview text, and no token names in UI strings/toasts.
- [ ] Unit/fixture/save/conformance suites cover the above and pass
      `make gates`.
- [ ] Annotated tag `v0.63.0` pushed to origin; CHANGELOG updated.
