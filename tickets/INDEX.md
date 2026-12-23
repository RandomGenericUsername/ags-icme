# Ticket index

> Counting rule: completeness checks cover item files (`tickets/<id>-<slug>/ticket.md`) only.
> `tickets/_template/` (and any `tickets/_fixtures/`) are excluded from counting.

## Epics

(none)

## Requirements

- [REQ-001-standalone-icme/ticket.md](./REQ-001-standalone-icme/ticket.md) — Extract the icon color mapping editor into the standalone ags-icme repo | `done` | links: worktree none, branch main
- [REQ-003-theme-roles/ticket.md](./REQ-003-theme-roles/ticket.md) — Migrate ICME chrome and token list to palette.v1 roles | `done` | links: worktree .worktrees/BUG-001/, branch ticket/BUG-001-window-identity-stale-palette
- [REQ-004-skin-consumption/ticket.md](./REQ-004-skin-consumption/ticket.md) — Consume the ags-platform skin plane | `done` | links: worktree .worktrees/REQ-004/, branch ticket/REQ-004-skin-consumption
- [REQ-005-appearance-migration/ticket.md](./REQ-005-appearance-migration/ticket.md) — Migrate ICME to the v2 Appearance plane | `done` | links: worktree .worktrees/REQ-005/, branch ticket/REQ-005-appearance-migration
- [REQ-006-layout-default-size/ticket.md](./REQ-006-layout-default-size/ticket.md) — Restore the pre-v2 window default size fallback | `done` | links: worktree .worktrees/REQ-006/, branch ticket/REQ-006-layout-default-size
- [REQ-007-generations-v3/ticket.md](./REQ-007-generations-v3/ticket.md) — Consume Generations v3 and the generation-bound appearance refresh | `done` | links: worktree .worktrees/REQ-007/, branch ticket/REQ-007-generations-v3
- [REQ-008-edit-targets/ticket.md](./REQ-008-edit-targets/ticket.md) — Replace manual ICME path pickers with an installed/repo edit-target dropdown | `done` | links: worktree .worktrees/REQ-008/, branch ticket/REQ-008-edit-targets
- [REQ-009-family-typed-substitution/ticket.md](./REQ-009-family-typed-substitution/ticket.md) — Mirror the family-typed placeholder substitution (itr v0.3.2) in the preview | `done` | links: worktree .worktrees/REQ-009/, branch ticket/REQ-009-family-typed-substitution
- [REQ-010-icon-workbench/ticket.md](./REQ-010-icon-workbench/ticket.md) — Build the Icon Workbench: the desktop mirror, slot popover, import, staging drawer | `done` | links: worktree .worktrees/REQ-010/, branch ticket/REQ-010-icon-workbench
- [REQ-011-live-corpus-save/ticket.md](./REQ-011-live-corpus-save/ticket.md) — Close the workbench save gap: manifest-row verbs and the live corpus | `done` | links: worktree .worktrees/REQ-011/, branch ticket/REQ-011-live-corpus-save
- [REQ-012-surface-style-flip/ticket.md](./REQ-012-surface-style-flip/ticket.md) — Stage surface style flips through itr v0.5.0 set-surface-style | `done` | links: worktree .worktrees/REQ-012/, branch ticket/REQ-012-surface-style-flip
- [REQ-013-workbench-regression-placeholder-add/ticket.md](./REQ-013-workbench-regression-placeholder-add/ticket.md) — Fix the empty workbench corpus, panel/chevron chrome, open latency and add placeholder insertion | `done` | links: worktree .worktrees/REQ-013/, branch ticket/REQ-013-workbench-regression-placeholder-add
- [REQ-014-descriptor-driven-canvas/ticket.md](./REQ-014-descriptor-driven-canvas/ticket.md) — Render the real bar on the canvas from the bar's emitted descriptor via the platform desktop kit | `done` | tag: v0.12.0 | links: worktree .worktrees/REQ-014/, branch ticket/REQ-014-descriptor-driven-canvas
- [REQ-015-desktop-panels-canvas/ticket.md](./REQ-015-desktop-panels-canvas/ticket.md) — Open the bar's real desktop panels on the canvas from the emitted descriptor | `done` | tag: v0.13.0 | links: worktree .worktrees/REQ-015/, branch ticket/REQ-015-desktop-panels-canvas
- [REQ-016-icon-inventory-hierarchy/ticket.md](./REQ-016-icon-inventory-hierarchy/ticket.md) — Replace the desktop-mirror canvas with a descriptor-driven icon inventory | `done` | tag: v0.14.0 | links: worktree .worktrees/REQ-016/, branch ticket/REQ-016-icon-inventory-hierarchy
- [REQ-017-save-safety-correctness/ticket.md](./REQ-017-save-safety-correctness/ticket.md) — Make the existing workbench save path safe and correct | `done` | tag: v0.15.0 | links: worktree .worktrees/REQ-017/, branch ticket/REQ-017-save-safety-correctness
- [REQ-018-consumer-declaration-tree/ticket.md](./REQ-018-consumer-declaration-tree/ticket.md) — Build the icon tree from consumer declarations and drop the bar-trigger alias seam | `done` | tag: v0.16.0 | links: worktree .worktrees/REQ-018/, branch ticket/REQ-018-consumer-declaration-tree
- [REQ-019-consumer-manifest-library-bench/ticket.md](./REQ-019-consumer-manifest-library-bench/ticket.md) — Replace declaration/filesystem IA with the manifest-driven library-first bench | `in-progress` | links: worktree .worktrees/REQ-019/, branch ticket/REQ-019-consumer-manifest-library-bench
- [REQ-020-consumer-manifest-add-flows/ticket.md](./REQ-020-consumer-manifest-add-flows/ticket.md) — Add a spot and a manifest-only panel from the consumer manifest | `done` | tag: v0.18.0 | links: worktree .worktrees/REQ-020/, branch ticket/REQ-020-consumer-manifest-add-flows
- [REQ-021-apply-manifest-live/ticket.md](./REQ-021-apply-manifest-live/ticket.md) — Apply a prepared manifest edit to the running desktop | `done` | tag: v0.18.1 | links: worktree .worktrees/REQ-021/, branch ticket/REQ-021-apply-manifest-live
- [REQ-022-button-action/ticket.md](./REQ-022-button-action/ticket.md) — Let a manifest-only button choose the app's registered action | `done` | tag: v0.18.2 | links: worktree .worktrees/REQ-022/, branch ticket/REQ-022-button-action
- [REQ-023-surface-style-action/ticket.md](./REQ-023-surface-style-action/ticket.md) — Set a group's surface style from the group inspector | `done` | tag: v0.18.3 | links: worktree .worktrees/REQ-023/, branch ticket/REQ-023-surface-style-action
- [REQ-024-spot-inspector-icon-edit/ticket.md](./REQ-024-spot-inspector-icon-edit/ticket.md) — Change a spot's icon from the spot inspector | `done` | tag: v0.18.4 | links: worktree .worktrees/REQ-024/, branch ticket/REQ-024-spot-inspector-icon-edit
- [REQ-025-spot-modes/ticket.md](./REQ-025-spot-modes/ticket.md) — Group a consumer's runtime modes under one spot | `done` | tag: v0.18.5 | links: worktree .worktrees/REQ-025/, branch ticket/REQ-025-spot-modes
- [REQ-026-state-scope-pins/ticket.md](./REQ-026-state-scope-pins/ticket.md) — Select a state in the drawing manager and pin a placeholder at drawing, style or group scope | `done` | tag: v0.18.6 | links: worktree .worktrees/REQ-026/, branch ticket/REQ-026-state-scope-pins
- [REQ-027-workbench-scroll-fill/ticket.md](./REQ-027-workbench-scroll-fill/ticket.md) — Make the workbench fill the window and scroll the right pane and drawer | `done` | tag: v0.18.7 | links: worktree .worktrees/REQ-027/, branch ticket/REQ-027-workbench-scroll-fill
- [REQ-028-persistent-edit-target/ticket.md](./REQ-028-persistent-edit-target/ticket.md) — Persist the edit target so the bench edits the repo checkout, not the spine | `done` | tag: v0.18.10 | links: worktree .worktrees/REQ-028/, branch ticket/REQ-028-persistent-edit-target
- [REQ-029-style-level-colors/ticket.md](./REQ-029-style-level-colors/ticket.md) — Persist style-level color mappings and apply colors across a style | `done` | tag: v0.63.0 | links: worktree .worktrees/REQ-029/, branch ticket/REQ-029-style-level-colors
- [REQ-030-immediate-apply-color-opacity/ticket.md](./REQ-030-immediate-apply-color-opacity/ticket.md) — Apply colors and opacity immediately in the workbench editor | `done` | tag: v0.63.1 | links: worktree .worktrees/REQ-030/, branch ticket/REQ-030-immediate-apply-color-opacity
- [REQ-031-before-after-revert/ticket.md](./REQ-031-before-after-revert/ticket.md) — Show before-to-after transitions and a per-change Revert in the immediate-apply editor | `done` | tag: v0.63.2 | links: worktree .worktrees/REQ-031/, branch ticket/REQ-031-before-after-revert

## Bugs

- [BUG-001-window-identity-stale-palette/ticket.md](./BUG-001-window-identity-stale-palette/ticket.md) — ICME window identity mismatch and stale palette UI | `done` | severity: high | fixed with ags-platform v0.4.0 provider; companion REQ-003-theme-roles
- [BUG-002-request-reply-source-id/ticket.md](./BUG-002-request-reply-source-id/ticket.md) — The `ags request` reply can be cancelled by a stale Gtk tick id | `done` | severity: high | fixed in v0.11.1; links: worktree .worktrees/BUG-002/, branch ticket/BUG-002-request-reply-source-id
- [BUG-003-workbench-style-filter-panel-control/ticket.md](./BUG-003-workbench-style-filter-panel-control/ticket.md) — Filter the variant grid by the selected style and move the panel opener off the Wi-Fi slot | `done` | severity: high | fixed in v0.11.2; links: worktree .worktrees/BUG-003/, branch ticket/BUG-003-workbench-style-filter-panel-control
- [BUG-004-live-window-not-registered/ticket.md](./BUG-004-live-window-not-registered/ticket.md) — The live editor window grows past the screen and never looks registered | `done` | severity: high | tag: v0.12.1 | links: worktree .worktrees/BUG-004/, branch ticket/BUG-004-live-window-not-registered
- [BUG-005-workbench-plain-language-help/ticket.md](./BUG-005-workbench-plain-language-help/ticket.md) — The workbench shows developer jargon and no plain-language help | `done` | severity: medium | tag: v0.17.1 | links: worktree .worktrees/BUG-005/, branch ticket/BUG-005-workbench-plain-language-help
- [BUG-006-staged-save-feedback/ticket.md](./BUG-006-staged-save-feedback/ticket.md) — The spot inspector gives no feedback that a style pick was only staged | `done` | severity: medium | tag: v0.18.8 | links: worktree .worktrees/BUG-006/, branch ticket/BUG-006-staged-save-feedback
- [BUG-007-computed-unpin/ticket.md](./BUG-007-computed-unpin/ticket.md) — Selecting computed - no pin does not remove the existing placeholder pin | `done` | severity: medium | tag: v0.18.9 | links: worktree .worktrees/BUG-007/, branch ticket/BUG-007-computed-unpin
- [BUG-008-token-role-options/ticket.md](./BUG-008-token-role-options/ticket.md) — Token role dropdown hides corpus roles outside the hardcoded PIN_ROLES subset | `done` | severity: medium | tag: v0.18.11 | links: worktree .worktrees/BUG-008/, branch ticket/BUG-008-token-role-options
- [BUG-009-edit-target-state-dir/ticket.md](./BUG-009-edit-target-state-dir/ticket.md) — The saved edit target never persists because its config path is a symlink into the installed unit | `done` | severity: high | tag: v0.18.12 | links: worktree .worktrees/BUG-009/, branch ticket/BUG-009-edit-target-state-dir
- [BUG-010-hover-layout-flicker/ticket.md](./BUG-010-hover-layout-flicker/ticket.md) — Moving the mouse over color choices flickers and reflows the editor right pane | `done` | severity: high | tag: v0.63.3 | links: worktree .worktrees/BUG-010/, branch ticket/BUG-010-hover-layout-flicker
- [BUG-011-style-remove-undo/ticket.md](./BUG-011-style-remove-undo/ticket.md) — Removing a style color rule leaves the drawing colorless instead of restoring its previous color | `done` | severity: high | tag: v0.63.4 | links: worktree .worktrees/BUG-011/, branch ticket/BUG-011-style-remove-undo
- [BUG-012-right-pane-scroll-reset/ticket.md](./BUG-012-right-pane-scroll-reset/ticket.md) — Clicking a shape or color in the icon page Colors editor scrolls the right pane back to the top | `done` | severity: medium | tag: v0.63.5 | links: worktree .worktrees/BUG-012/, branch ticket/BUG-012-right-pane-scroll-reset
- [BUG-013-icon-scroll-state-style/ticket.md](./BUG-013-icon-scroll-state-style/ticket.md) — Clicking state/style/drawing cells on the icon page scrolls the right pane back to the top | `done` | severity: medium | tag: v0.63.6 | links: worktree .worktrees/BUG-013/, branch ticket/BUG-013-icon-scroll-state-style
- [BUG-014-drawing-scope-preserves-style-pins/ticket.md](./BUG-014-drawing-scope-preserves-style-pins/ticket.md) — Editing a single drawing at This drawing scope wipes staged style color rules | `done` | severity: high | tag: v0.63.7 | links: worktree .worktrees/BUG-014/, branch ticket/BUG-014-drawing-scope-preserves-style-pins

## Ops tasks

- [OPS-001-dev-pin-parity/ticket.md](./OPS-001-dev-pin-parity/ticket.md) — Bump the local ags-platform pin from v1.0.0 to v1.0.1 | `done` | links: worktree .worktrees/OPS-001/, branch ticket/OPS-001-dev-pin-parity
- [OPS-002-dev-pin-parity/ticket.md](./OPS-002-dev-pin-parity/ticket.md) — Bump the local dev pins to ags-platform v1.1.0 / contracts v0.12.0 | `done` | links: worktree .worktrees/OPS-002/, branch ticket/OPS-002-dev-pin-parity
- [OPS-003-dev-pin-parity/ticket.md](./OPS-003-dev-pin-parity/ticket.md) — Bump the local dev pin to ags-platform v1.2.0 | `done` | links: worktree .worktrees/OPS-003/, branch ticket/OPS-003-dev-pin-parity-v120

## Spikes

(none)

## Tasks

(none)

## Done (links only, newest last)

(none)
