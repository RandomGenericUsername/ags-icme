---
id: REQ-024
title: "Change a spot's icon from the spot inspector"
kind: requirement
status: in-progress
lane: direct
links:
  openspec: dotfiles-v3/docs/118-icon-consumer-manifest.md
  bmad: none
worktree: .worktrees/REQ-024/
branch: ticket/REQ-024-spot-inspector-icon-edit
---

# Change a spot's icon from the spot inspector

## Requirement

The owner must be able to change a spot's icon without leaving
`Consumers -> Bar -> Settings -> the Wi-Fi spot` for the Library tab. The
Library group inspector keeps working for browsing, but the spot inspector is
the one-stop place to set a spot's icon.

1. **One-stop spot inspector.** For the selected spot, in order: the current
   group/icon (existing), group assignment (existing) with a state-vocabulary
   guard, the style axis for the spot's group, `+ style`, `Load art into
   <style>`, and `Edit this icon`; Prepare / Apply stay.
2. **State-vocabulary guard.** Read the spot's current state key from the live
   descriptor when available. Refuse a candidate group whose
   `bar_mappings.states` does not contain that key, or whose variants do not
   draw it; warn (never block) when the key cannot be determined. The refusal
   copy is "This spot's state keys are app-owned; this group does not draw
   them."
3. **Style axis in the spot.** Show the group's styles, the surface's current
   style, and **Use `<style>` on `<surface>`** (the v0.18.3 `surfaceStyle`
   action) when the selected style differs. No Library trip.
4. **Add art from the spot.** `+ style` uses the existing new-style flow;
   `Load art into <style>` uses the existing style-art import/load flow, so the
   owner can add a drawing and drop an SVG for this spot.
5. **Edit the icon in place.** `Edit this icon` opens the existing drawing
   manager for this spot's group/state/style/surface (placeholders, tokens,
   save) with **Back to spot** returning to the same consumer/spot without
   switching tabs or losing the selection.
6. **The app-drawn note stays.** "adding a spot is an app change" remains, but
   changing the existing spot's icon is fully available here.
7. **Tests and release.** Cover the style axis for `wifi-radio` (one style ->
   `+ style`), the use-on-surface action, add-style/load-art, the edit-drawing
   round trip with Back to spot, and the `wifi` group's mismatched state guard.
   Plain copy; guard test stays green. Tag `v0.18.4`; composition pin
   `icme: v0.18.4`.

## Acceptance

- [ ] The spot inspector shows the group's style axis, the current surface
  style and **Use `<style>` on `<surface>`** when different.
- [ ] `+ style` and `Load art into <style>` open the existing manager flows for
  the spot's group; no Library tab switch.
- [ ] `Edit this icon` opens the drawing manager for the spot's
  group/state/style/surface; **Back to spot** returns to the same selected spot.
- [ ] Group assignment refuses a candidate whose declared state table does not
  draw the spot's state key (the `wifi-radio` `wifi` key vs `wifi`'s
  full/high/medium/low), and warns when the key is unknown.
- [ ] The Library group inspector is unchanged and the app-drawn spot note
  stays.
- [ ] Unit + fixture coverage for the above; `make gates` and `make ci` green.
- [ ] Annotated tag `v0.18.4`; composition pin `icme: v0.18.4`.

## What changed

(filled in with the implementation evidence)

## Evidence

(filled in with commands and observed results)

## Deferred

(filled in when the release lands)
