---
id: REQ-023
title: "Set a group's surface style from the group inspector"
kind: requirement
status: in-progress
lane: direct
links:
  openspec: dotfiles-v3/docs/118-icon-consumer-manifest.md
  bmad: none
worktree: .worktrees/REQ-023/
branch: ticket/REQ-023-surface-style-action
---

# Set a group's surface style from the group inspector

## Requirement

The workbench can already stage `surface_styles` through the engine
(`engine.applyStyle(group, style, surface)` -> one `surfaceStyle` instruction ->
`itr manifest set-surface-style` on Save), and the drawing manager still
exposes it, but the v0.18 group inspector's style axis is preview-only. An owner
who edits the Wi-Fi `badge` color cannot make the bar (surface `wallpaper`)
draw that badge from the group inspector.

1. **One plain action.** On the group inspector's style axis, when the selected
   style differs from the style the surface currently draws
   (`engine.styleOf(group, surface)`), show **"Use <style> on <surface>"**. A
   click calls `engine.applyStyle(group, style, surface)`; a refusal (the style
   cannot render on that surface) shows the toast, a success marks the axis as
   staged and leaves Save to write `surface_styles`. No new write path.
2. **Reachable from a spot.** The same action is available after a slot's
   **Open in library**, where the inspector's surface is the slot's surface, so
   the bar's `wallpaper` can be targeted from the Wi-Fi spot.
3. **Show the current and default style.** The inspector says which style the
   surface currently draws and what the group's default is, in plain copy.
4. **Per surface only.** No per-slot `style` override; the style axis stays a
   surface selection.
5. **Tests.** The action stages `surfaceStyle`, the Save plan contains the op,
   the surface style resolves after staging (preview), the action is absent when
   the surface already draws the style, and an unserved style is refused. The
   help copy stays plain language (guard test).
6. **Release.** PATCH release `v0.18.3`; composition pin `icme: v0.18.3`.

## Acceptance

- [ ] The group inspector shows "Use <style> on <surface>" only when the
  selected style differs from `engine.styleOf(group, surface)`.
- [ ] Clicking it stages exactly one `surfaceStyle` (no new writer); a refusal
  leaves staging untouched and shows the toast.
- [ ] The surface style resolves to the staged choice immediately (preview),
  and the tab/action shows the staged state.
- [ ] Open in library from a slot opens the group at the slot's surface, so the
  action targets that surface.
- [ ] Current and default style are stated in plain copy.
- [ ] Tests cover staging, the Save plan, preview resolution, the absent action
  and the refusal; `make gates` is green.
- [ ] Annotated tag `v0.18.3`; composition pin `icme: v0.18.3`.
