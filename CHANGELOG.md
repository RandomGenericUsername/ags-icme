## v0.63.7 - 2026-12-23

- **Drawing-scope edits keep staged style rules — BUG-014.** Editing one
  drawing at **This drawing** scope (single shape or **Select whole drawing**,
  color or opacity) no longer clears the token's staged style or group pin.
  The drawing-layer staging helpers now supersede only that variant row's
  pending pin, while `style_mappings`/group pins stay separate layers: the
  **Defined for the `<style>` style** card keeps listing the rule, the
  `stylePin` step stays in the save plan, the variant override wins only for
  that drawing in preview/render (defaults < group < style < variant), and
  other drawings keep following the style rule. Staged style unsets and staged
  group pins/unsets also survive; on-disk style rules are untouched. Style
  apply still normalizes and removes dead/redundant variant pins per REQ-029,
  group-scope staging is unchanged, and token fields report each row's scope
  from its own layer. Style-rule **Remove** (BUG-011) still undoes the apply
  and now preserves a variant override added later on the same token. The
  bottom style card is computed outside the drawing/apply-scope editor and
  stays visible for every drawing/scope; Change/Remove, immediate apply,
  before→after/Revert, scroll preservation, fixed status/error slots,
  focus/caret, in-window-only controls and no-token-name UI are unchanged.
- **Tests.** `tests/workbench.mjs` covers staged/on-disk style rules, same and
  different token/role, single-shape/whole-drawing color and opacity, staged
  style unsets, staged group pins/unsets, 3-layer precedence, save/reload and
  Remove-undo with a later variant override; the new
  `drawing-scope-style-pins` fixture (31 fixtures) and
  `tests/app-contract.test.mjs` pin the per-layer helpers and the card outside
  the apply-scope editor.

## v0.63.6 - 2026-12-23

- **Icon-page scroll preservation across state/style/drawing changes —
  BUG-013.** Clicking any element in **Its drawings** (state × style drawing
  cells, missing-cell pickers, default/category style overrides, the inline
  `+ Style` form) or changing state/style on the same icon no longer jumps the
  right pane back to the top. `rightPaneIdentity()` is now `icon|<group>` for
  icon pages (independent of state/style/drawing), `place|<consumer>|<panel>|<slot>`
  for place panes and `new-icon` for the wizard, so in-icon rebuilds keep the
  BUG-012 post-allocation/clamped scroll restore while selecting another icon
  in the sidebar, a place pane/row or New icon still resets to the top.
  Immediate apply, before→after/Revert, style Remove undo, focus/caret,
  geometry-neutral hover/fixed status slots and no-token-name UI are unchanged.
- **Tests.** `tests/app-contract.test.mjs` pins the group-only icon identity,
  the in-place rendering path of the Its drawings controls and state pills,
  and the identity reset on sidebar icon/place/New-icon navigation.

## v0.63.5 - 2026-12-23

- **Right-pane scroll preservation — BUG-012.** Clicking a shape in the preview
  or shapes list, clicking a palette color or Automatic surface ink, typing
  opacity live, switching the Color/Opacity tab or Apply-to scope, and style
  Change/Remove no longer jump the right pane back to the top. `renderPane()`
  captures the vertical adjustment value before rebuilding, restores it only
  when the pane identity (New icon / icon group+style+effective state / place
  slot) is unchanged, and waits for GTK layout (adjustment `changed` + idle
  fallback) before clamping the target to the new maximum. Navigating to a
  different icon, drawing/state/style, place or New icon keeps starting at the
  top. Immediate apply, Revert, style-rule Remove undo, focus/caret restore,
  geometry-neutral hover/fixed status slots and no-token-name UI are unchanged.
- **Tests.** `tests/app-contract.test.mjs` pins the pane-identity rule, capture
  before `clearHost(right)`, post-layout clamped restoration, different-pane
  reset, and the shape-click/palette-color in-place paths.

## v0.63.4 - 2026-12-23

- **Style rule Remove undoes the style apply — BUG-011.** Removing a rule in
  **Defined for the `<style>` style** no longer leaves the drawing
  unresolved/colorless. A style-scope apply records a targeted undo record
  (prior template rewrites, prior style/token staging, deleted variant pins and
  per-shape paint state); **Remove** reverses only that apply, so the affected
  shapes return to their previous placeholder/literal paint and per-row variant
  pins, the style rule is gone, and unrelated staged edits made afterwards
  (another shape, another style rule) survive. Repeated apply-changes on the
  same token keep the original pre-rule record, so Remove returns to the
  pre-rule colors; opacity style applies undo the same way. Style rules loaded
  from disk/saved earlier have no undo record: removal still falls back safely
  when the token has a lower mapping, and otherwise refuses with a clear inline
  error instead of corrupting the icon.
- **Tests.** `tests/workbench.mjs`, the new `style-remove-undo` fixture in
  `tests/workbench-fixtures.mjs` (30 fixtures) and
  `tests/app-contract.test.mjs` cover exact template/pin/style restoration,
  later unrelated edits, repeated apply-change, opacity normalization, safe
  refusal without a fallback, and the Remove button status/error wiring.

## v0.63.3 - 2026-12-23

- **Geometry-neutral hover and fixed-height status line — BUG-010.** Moving
  the pointer over the Colors palette roles or Automatic surface ink no longer
  swaps the wrapping `afterLine` status text, so hover cannot resize the assign
  section or re-wrap the scrolled right pane. Hover feedback is CSS
  `border-color` only (`.wb-pe-role:hover`), and hovering the preview picture
  only swaps the paintable. The status line and inline error line now occupy
  fixed-height regions (`lines`, `ellipsize: END`, word-char wrap, fixed height
  request + CSS min-height), so apply/revert/error text changes never resize
  the section or shift the scroll pane. Immediate apply, live opacity,
  before→after/revert status copy, Revert, scope selector, Clear selection,
  focus/caret and in-window-only controls are unchanged.
- **Tests.** `tests/app-contract.test.mjs` asserts hover handlers do not
  rewrite layout-affecting status text, the preview hover only swaps the
  paintable, the status/error slots are fixed-height, and role hover CSS is
  geometry-neutral.

## v0.63.2 - 2026-12-23

- **Before → after status and per-change Revert — REQ-031.** Immediate color
  clicks and opacity edits now report the transition in the status line
  (`Shape 2: inverse_primary → accent`, `fill-opacity 0.5 → 0.25`,
  `badge style (4 drawings) · Background: … → … · new drawings in this style
  follow automatically.`) using human labels only. A new inline **Revert**
  button restores the exact pre-apply staging snapshot (no orphan pins,
  template rewrites or staged ops) and the status line reports the revert
  (`Reverted: Shape 2 back to inverse_primary`).
- **Revert engine + tests.** `Workbench.captureStaging()` /
  `restoreStaging()` snapshot the staging maps and staged ops so Revert cancels
  only the last apply (no orphan pins, template rewrites or staged ops; earlier
  staging survives). `tests/workbench.mjs`, the new `revert-apply` fixture in
  `tests/workbench-fixtures.mjs` and `tests/app-contract.test.mjs` pin the
  status copy, snapshot restore plan equality and inline Revert wiring.

## v0.63.1 - 2026-12-23

- **Immediate apply in the color/opacity editor — REQ-030.** The Color and
  Opacity tabs drop the separate Apply button: clicking a palette role or
  automatic surface ink applies immediately at the selected **Apply to**
  scope, and valid opacity edits apply live while typing or on Enter (the
  attribute selector applies the current valid value when switched). Invalid
  or intermediate opacity text stays inline without toast spam and the entry
  keeps focus/caret. The status line now states the current/just-applied
  result, with hover preview of a color before click, and errors remain inline
  plus toast. New `lib/workbench/opacity.ts` rejects partial drafts like
  `0.` while accepting complete 0..1 decimals.
- **Tests.** `tests/workbench.mjs` and `tests/workbench-fixtures.mjs` cover the
  immediate style-scope color click (including the same-color no-op and one-rule
  re-color), live drawing-scope opacity and invalid-draft refusal;
  `tests/app-contract.test.mjs` pins the removed Apply button, direct handlers,
  live opacity wiring, caret restore, hover preview and no native popups.
- **Release:** annotated tag `v0.63.1`; composition pin bump belongs to the
  `dotfiles-v3` coordinator slice.

## v0.63.0 - 2026-12-21

- **Style-level color rules (`style_mappings`) — REQ-029.** Owner-directed
  overturn of the v0.18.6 "no per-style pin level" decision (recorded in
  `tickets/REQ-026-state-scope-pins/ticket.md`): a group may persist
  `style_mappings: {<style>: {TOKEN: value}}` between group and variant
  mappings. Precedence is
  `defaults < group color_mappings < style_mappings[<variant's style>] < variant`
  and the workbench preview/engine env carries the style layer (origin `style`).
  Applying a color or opacity to a style is one persisted rule plus label
  normalization, not a bulk of variant pins. The REQ-026 single-swap staging
  invariant is preserved (one token has one pending scope).
- **Style apply semantics.** A style apply canonicalizes one hidden token
  across the style (the shape's existing non-reserved token when compatible,
  else the corresponding shape's shared token, an existing style pin, a group
  pin matching the role/usage, or a deterministic collision-safe hidden token),
  normalizes drawings that disagree through the existing placeholder rewrite
  path (zero SVG writes for drawings already on the token), removes dead
  variant pins, and writes one `style_mappings[<style>]` rule (or drops it when
  it repeats the inherited group/default value; emptied style maps are removed
  by the itr unset writer). An un-normalizable drawing fails loudly with
  nothing staged. Re-applying a different color edits only the rule (zero SVG
  writes); variant pins still win as per-state exceptions (e.g. the wifi arc
  opacity ladder). Reserved `COLOR_FOREGROUND`/`COLOR_JOIN` are never
  style-pinnable.
- **Workbench UI.** The color editor has an in-window **Apply to** selector
  (This drawing / All drawings in the `<style>` style (N)) for both Color and
  Opacity, style-aware "After applying" text, and a **Defined for the `<style>`
  style** section with human summaries and Change/Remove actions. No
  `{{TOKEN}}` names appear in the UI or toasts; no native GTK popups/dialogs.
- **Write path.** New `stylePin` / `stylePinUnset` engine ops and write
  instructions; `mappingSetArgv` / `mappingUnsetArgv` take optional `--style`
  (mutually exclusive with `--variant`); `save-gio` runs
  `itr mapping set/unset --style`.
- **Tests.** `tests/workbench.mjs` covers manifest/corpus style_mappings
  parsing, the 3-layer precedence and preview, the wifi badge drift
  normalization, re-apply zero SVG writes, dead-pin drop/unset, opacity
  variant exceptions, reserved-ink refusal, fail-loud no-partial and
  removeStylePin; `tests/workbench-fixtures.mjs` state-scope fixture expects one
  style write; `tests/workbench-save.mjs` preflights style pins;
  `tests/app-contract.test.mjs` pins the new UI/ops/argv wiring.
- **Release:** annotated tag `v0.63.0`; composition pin `icme: v0.63.0`
  (handled in dotfiles-v3 slice 5).

# Changelog

## v0.18.12 - 2026-12-06

- **The saved edit target now persists (BUG-009).** The choice moves from
  `$XDG_CONFIG_HOME/ags-icme/target.json` to
  `$XDG_STATE_HOME/ags-icme/target.json`
  (default `~/.local/state/ags-icme/target.json`). The config dir is a symlink
  to the immutable installed tag, so the old write landed in the tag (or
  failed), no file existed after a relaunch, and `./bootstrap.sh` rewrote the
  spine. State is durable across tag updates and outside every unit.
- **Read, migrate, never write config.** The reader prefers the state file; if
  it is absent, a legacy config file is migrated only when it is a real file in
  a real, user-writable directory — a config dir/file that is a symlink into the
  unit is ignored, never treated as config, never written. The state directory
  is created on demand.
- **Verified persistence.** The write is read back; a failed or unverified
  write raises and the **Edit target** control shows a toast. The footer names
  the saved target after a relaunch.
- **Tests.** `tests/target-store.mjs` covers the state path, both round-trips,
  refused/corrupt writes, no config write, migration gating (symlink dir/file,
  non-writable dir, malformed/missing file), state precedence and a simulated
  relaunch; conformance pins the state path and the migration/write guards.
- **Release:** annotated tag `v0.18.12`; composition pin `icme: v0.18.12`.

## v0.18.11 - 2026-12-06

- **The pin role dropdown is the live skin palette (BUG-008).** The shipped
  Wi-Fi badge's `surface_container_high` background was unselectable after the
  first change because the dropdown came from a hardcoded `PIN_ROLES` subset
  (`primary`, `error`, `on_surface`, ...). The options are now derived from the
  Theme provider's role -> hex map, sorted, with **Computed - no pin** first.
  Every skin role is offered, so `surface_container_high`, `tertiary`,
  `on_backdrop`, `on_primary`, `surface_container`, ... all stay reachable.
- **Unavailable roles stay visible.** The row's current pin is always listed
  even when the skin does not resolve it, and a role declared by the corpus
  `vocabulary.json` but missing from the skin is kept too. Both are labelled
  `not in skin palette` (and tinted with the error role in the row), because
  selecting one renders `icme-unresolved`; neither is silently dropped. A
  literal hex is never offered as a role.
- **One source for both role pickers.** The placeholder editor and the
  add-placeholder form use the same `Workbench.roleOptions()` source; the
  fallback palette only covers headless/pre-generation runs.
- **Tests.** `tests/token-roles.mjs` covers the four reported roles, an
  off-palette current pin, computed-first ordering, declared vocabulary roles
  and the absence of the curated subset; conformance guards the palette source
  and the `vocabulary.json` wiring.
- **Release:** annotated tag `v0.18.11`; composition pin `icme: v0.18.11`.

## v0.18.10 - 2026-12-05

- **The bench edits the repo checkout by default (REQ-028).** The owner's saved
  choice at `$XDG_CONFIG_HOME/ags-icme/target.json`
  (`{ kind: "repo", root }` or `{ kind: "spine" }`) now wins over detection:
  saved → detected checkout → spine. A saved repo whose root no longer contains
  `icons/mappings/icons.yaml` and `icons/templates` falls through instead of
  saving into an unusable folder.
- **Edit target control + honest footer.** The footer has an **Edit target**
  menu with **Choose assets repo folder...** (validated; a missing authored file
  is refused with a toast) and **Use installed spine**. Changing it persists the
  choice and reloads the corpus/show. The footer always names the live target:
  `repo: <path>` or `installed spine (temporary - provisioning reverts it)`.
- **Durable repo saves.** With a repo target, Save writes the authored checkout
  first and mirrors the same bytes to the spine for the live runtime (the v0.15
  repo-first/mirror behavior); the drawer states “Saved to the repo. Provisioning
  deploys the pinned tag; tag + bump the pin to keep it.” With the spine target,
  the existing overwrite warning stays and the bench never writes a repo.
- **Tests.** `tests/targets.mjs` covers target parse/serialize round-trip, repo
  root validation (missing files refused), resolution precedence and the footer
  text; `tests/workbench-save.mjs` covers the repo-mirror vs spine-warning
  route; conformance pins the persistence/control/save wiring and keeps the
  no-legacy-file-chooser guard.
- **Release:** annotated tag `v0.18.10`; composition pin `icme: v0.18.10`.

## v0.18.9 - 2026-12-05

- **Computed means unpin (BUG-007).** Selecting **(computed - no pin)** in the
  drawing manager used to write nothing, so the existing `color_mappings`
  entry stayed on disk and the preview kept the pinned color. The empty value
  now stages the scope-correct removal: a variant unset for **This drawing**,
  the bulk of variant unsets for the pinned states under **All states in this
  style**, or a group unset for **Whole group**.
- **Two new staged ops.** `pinUnset {group, variant, token}` and
  `groupPinUnset {group, token}` write through the pinned itr v0.6.1 verb
  `itr mapping unset <icons.yaml> --icon <group> [--variant <variant>]
  --placeholder <token>`. Pins precede unsets in the plan; a set followed by
  the same target's unset supersedes the set, and a pin that existed only in
  staging is cancelled with no write at all.
- **The preview and origin follow.** The token field now shows a group pin as
  its value (defaulting the scope selector to **Whole group**), the computed
  preview resolves to the fallback ink immediately, the origin reads
  **computed**, and the field stays computed after Save/reload.
- **Tests.** Unit cases cover disk variant/group/bulk pins -> computed, the
  set-then-computed cancel, the exact unset argv, preview/origin, plan order
  and the reloaded fixture; the new `computed-unpin` fixture pins the
  end-to-end flow. Conformance pins the new ops, argv builder and save wiring.
- **Release:** annotated tag `v0.18.9`; composition pin `icme: v0.18.9`.

## v0.18.8 - 2026-12-05

- **Staging now says so (BUG-006).** The owner clicked **Use badge on
  wallpaper**, saw no response and assumed it failed; the action only staged
  `surface_styles` and the UI never said a Save was required. Every staging
  action in the spot/group inspector now shows a plain toast:
  `Staged — Save & regenerate to apply`; **Use <style> on <surface>** names the
  result (`Staged: <surface> now draws <style> — Save & regenerate`).
- **The pending state is loud.** The footer count updates on every staging
  action, **review changes** becomes `review changes (N)`, a staged style tab
  shows `*`, and **Save & regenerate** gains a `wb-save-staged` outline/dot
  while ops are pending. The tokens/pins and style-add/load-art manager flows
  acknowledge themselves too.
- **Still staged, never auto-saved.** Staging remains the only mutation and
  Save the only write; the drawer does not open automatically (a toast plus the
  button emphasis is enough).
- **Tests.** The new `staged-feedback` fixture pins the generic and use-style
  toast text, the footer count/staged flag/review count per staging op, and that
  staging leaves an injected fake writer untouched while Save makes the only
  call. Conformance asserts the toast wiring, the starred staged tab, the
  save-button class and the `wb-save-staged` CSS.
- **Release:** annotated tag `v0.18.8`; composition pin `icme: v0.18.8`.

## v0.18.7 - 2026-12-04

- **The workbench fills its window (REQ-027).** The root is a vexpand child of
  the editor window and the body, library tree and right pane all vexpand, so
  the pane no longer stops short and leaves a dead middle.
- **The inspector and drawing manager scroll in the pane.** The right pane is
  now a vertical `Gtk.ScrolledWindow` (horizontal scrollbar never, vertical
  automatic), so long spot/group inspector content scrolls instead of clipping
  at the top. The left tree keeps its own independent scroll; the top bar,
  tabs, toolbar/help and footer stay fixed.
- **The staged drawer is a bounded bottom panel.** **review changes** reveals it
  through a `Gtk.Revealer` (hidden by default), capped at ~30% of the default
  window with its own scrolled diff. When hidden the body gets the full height;
  no fixed pane height is left behind to create a gap. Save opens the drawer
  with its result.
- **Tests.** Conformance asserts the right pane is inside a ScrolledWindow
  (hscroll NEVER / vscroll AUTOMATIC), the body and panes vexpand, the drawer
  is a hidden-by-default revealer with a capped scroller, and no pane rule
  reintroduces a fixed height.
- **Release:** annotated tag `v0.18.7`; composition pin `icme: v0.18.7`.

## v0.18.6 - 2026-12-04

- **State tiles navigate the drawing manager (REQ-026).** Clicking a state in
  the drawing manager's tile grid now opens that state's drawing with the same
  group, style and surface (and the same spot context, so **Back to spot** still
  works). The header names the selected state. Navigation stages nothing and
  the fixed read-only state map never moves.
- **Placeholder edits have a scope.** Each token row in the placeholder editor
  now offers **This drawing**, **All states in this style** and **Whole group**.
  - **This drawing** is the existing variant pin (`mapping set --variant`).
  - **All states in this style** stages one variant pin for every state row in
    the selected style (N variant writes).
  - **Whole group** stages a group-scope pin
    (`{kind:"groupPin", group, token, value}`); Save runs
    `itr mapping set <icons.yaml> --icon <group> --placeholder <token> --token
    <value>` with no `--variant`, so every style and state inherits it.
  Switching a token's scope keeps its value. The group-scope preview is Save's
  render (a row's own pin still wins, as on disk), and the origin reads **group
  pin (staged)**. No per-style pin level is added: "all states in this style"
  is a bulk of ordinary variant pins.
- **Tests.** The engine suite covers full -> high -> medium navigation (same
  spot/style/surface, unmoved state map, no staging) and the three scopes'
  ops/argv/preview/counts plus a group pin surviving a corpus reload. The new
  `state-scope` fixture pins the same contract; the suite is 25/25.
- **Release:** annotated tag `v0.18.6`; composition pin `icme: v0.18.6`.

## v0.18.5 - 2026-12-04

- **One spot, several runtime modes (REQ-025).** `ags-platform v1.9.2` adds an
  optional slot `spot`; slots sharing it are modes of one visual place. The
  Consumers view now groups them: the bar's `wifi`, `wifi-status` and
  `ethernet` slots render as one **Network** spot with a
  **Wi-Fi · Wi-Fi status · Ethernet** mode selector. A slot without `spot`
  stays its own spot.
- **The inspector edits the selected mode.** Clicking a mode selects that
  slot; the existing spot inspector (group, style, **Use <style> on
  <surface>**, **+ style**, **Load art into <style>**, **Edit this icon**,
  Prepare/Apply) follows it. Selecting a spot keeps the mode already chosen
  instead of resetting to the first.
- **Consumers has its own heading.** The left pane reads **SPOTS - ICONS IN
  THIS CONSUMER** on the Consumers tab; the Library heading
  (**ICONS - FAMILIES, STYLES, STATES**) and view are unchanged. Search
  matches the place and its modes: a place query keeps every mode, a mode
  query filters the selector to the matching modes.
- **Tests.** The bar fixture's three network slots share `spot: network`; the
  consumers fixture proves one Network spot with three modes, the mode-driven
  inspector model, an unspotted slot as its own spot, and spot/mode search.
  The unit suite pins the platform reader/round-trip and the conformance guard
  pins the grouping model, the heading and the selector wiring. The fixture
  suite stays at 24/24.
- **Platform pin.** `ags-platform v1.9.2` (the optional slot `spot`);
  `contracts` stays `v0.14.0`.
- **Release:** annotated tag `v0.18.5`; composition pin `icme: v0.18.5`.

## v0.18.4 - 2026-12-04

- **The spot inspector is the one-stop icon editor (REQ-024).** From
  `Consumers -> Bar -> Settings -> the Wi-Fi spot`, the owner can now change the
  icon, style and art without opening the Library. The pane shows the current
  group/icon, the compatible-group assignment, the group's style axis with
  **Use <style> on <surface>** (the v0.18.3 `surfaceStyle` action), **+ style**,
  **Load art into <style>**, and **Edit this icon**.
- **State-vocabulary guard.** Assignment reads the spot's live state key from
  the bar descriptor (or a literal app manifest state) and refuses a candidate
  group that does not draw it: state `wifi` is refused for the `wifi` group,
  whose full/high/medium/low table is app-owned. The copy is "This spot's state
  keys are app-owned; this group does not draw them." An unreadable state key
  warns without blocking.
- **Edit in place, return to the spot.** **Edit this icon** opens the existing
  drawing manager on the spot's group/state/style/surface (placeholders,
  tokens, save). **Back to spot** returns to the same consumer/spot with the
  tab and selection intact. The Library group inspector is unchanged, and the
  app-drawn note ("adding a spot is an app change") stays.
- **Tests.** `tests/workbench.mjs` covers the live state key, the `wifi-radio`
  one-style axis, the use-on-surface action, add-style/load-art, the drawing
  round trip and the `wifi` refusal. The new `spot-inspector` fixture takes the
  suite to 24/24; the conformance guard pins the plain copy and the wiring.
- **Release:** annotated tag `v0.18.4`; composition pin `icme: v0.18.4`.

## v0.18.3 - 2026-12-03

- **The group inspector sets a surface's style (REQ-023).** The v0.18 group
  inspector's style axis was preview-only. When the selected style differs
  from the style the surface currently draws, it now offers **Use <style> on
  <surface>**. It calls the existing `engine.applyStyle(group, style, surface)`
  -> one `surfaceStyle` write -> `itr manifest set-surface-style` on Save; there
  is no new write path. A style the surface cannot render is refused with the
  toast and leaves staging untouched.
- **Reachable from a spot.** The same action is there after a slot's **Open in
  library**, because the inspector keeps the slot's surface; the bar's
  `wallpaper` can be targeted from the Wi-Fi spot. The group inspector says
  "This surface currently draws <style>. The default is <default>." and marks a
  staged pick on the style axis.
- **Per surface, not per slot.** The action changes only
  `surface_styles[surface]`; it adds no per-slot `style` override.
- **Tests.** `tests/workbench.mjs` and the new `surface-action` fixture cover
  the action label/summary, one staged `surfaceStyle`, the Save plan, the
  preview resolution, the absent action when the surface already draws the
  style, the staged marker and the unserved refusal. The conformance guard pins
  the plain copy and the slot-surface path.
- **Release:** annotated tag `v0.18.3`; composition pin `icme: v0.18.3`.

## v0.18.2 - 2026-12-03

- **A button chooses a registered action (REQ-022).** In **Add a spot** and
  **New panel**, the `button` element kind now shows a label field and an
  **action** dropdown filled from the selected app's `consumer-registry.json`
  `actions`. The prepared element carries `text` and `action`, so a
  manifest-only panel can create a working button (for example the bar's
  `devLaunch` test action) without an app change. An app with no actions says
  "This app registers no actions".
- **Named refusal before writing.** Prepare and Apply run the platform
  `lintConsumerNames` against the consumer registry. A button without an
  action, or one naming an action the app did not register, is refused with
  the named issue before anything is written. Apply adds the host-managed
  `<panelId>Open` flag to the registry it lints, so a newly prepared panel is
  not falsely refused.
- **Plain copy.** The form and help say: "Buttons need an action registered by
  the app; the bench offers the app's actions." The jargon guard stays green.
- **Tests.** `tests/workbench-fixtures.mjs` grows to 22/22 with `button-action`:
  the registry action source, text + action in a new panel and spot (YAML and
  JSON), and refusal of a missing, unregistered or empty-registry action.
  `tests/apply.mjs` pins a registered action applying and an unregistered one
  refused with no write/restart.
- **Release:** annotated tag `v0.18.2`; composition pin `icme: v0.18.2`.

## v0.18.1 - 2026-12-03

- **Apply to desktop (temporary) (REQ-021).** The slot-assignment, add-spot and
  add-panel flows gain an Apply action next to **Prepare manifest edit**. It
  re-reads the edited YAML with the platform `readConsumerManifest`, refuses
  with the named `lintConsumerManifest` corpus issues (writing nothing), and
  then writes the validated manifest JSON to the app's runtime projection at
  `runtimeConsumerManifestPath(id)` — never a hand-built path.
- **The bar restarts; other apps wait.** For `bar` the apply runs
  `systemctl --user restart dotfiles-ags-bar` through a small exec helper. A
  failed restart is reported and the written file stays for the next bar start;
  a non-bar app reports that it applies on next launch.
- **The authored edit stays the permanent one.** Prepare still writes the
  checkout's `icon-consumer.yaml`, regenerated `icon-consumer.json` and merged
  `consumer-registry.json` (uncommitted). Apply is additional, not a
  replacement. The UI states: "Applied to the running desktop. Provisioning
  reverts this; keep the authored manifest to make it permanent."
- **Platform pin.** `ags-platform v1.9.1` (the runtime consumer-manifest
  loader); CI checks out the same tag. `contracts` stays `v0.14.0`.
- **Tests.** New `tests/apply.mjs` (fake fs + fake exec): the JSON write with
  no derived fields, the named validation refusal, the restart command, the
  restart-failure warning, the non-bar path and the notes. The conformance
  guard asserts the platform path helper and the jargon-free copy.
- **Release:** annotated tag `v0.18.1`; composition pin `icme: v0.18.1`.

## v0.18.0 - 2026-12-02

- **Add a spot where the app renders the panel (REQ-020).** A manifest-only
  panel (derived `<panelId>Open`, no `component` elements) offers **Add a
  spot**: element kind -> static slot (surface-compatible group, literal
  `variant`, optional `style`/`size`) -> position. The prepared edit appends
  the element; it never adds a top-level slot or a panel. A bespoke panel (any
  `component` element) and an app that draws its own panels show the honest
  line "This panel is drawn by the app; adding a spot is an app change."
  instead of a dead flow.
- **New panel (manifest-only).** **New panel** prepares a standard panel:
  id/label, a trigger from a free bar slot or a new static bar slot created in
  the same edit, and standard elements (heading + spot). Its open flag is
  derived (`<panelId>Open`), so the bar v0.9.0 generic host renders and opens
  it without app code.
- **Prepared edit writes the generated artifacts.** The app checkout's
  `icon-consumer.yaml` is written uncommitted, `icon-consumer.json` is
  regenerated from that YAML with the same `readConsumerManifest` reader the
  app uses, and `consumer-registry.json` is merged with the new host open flag
  when those files exist. No commit, no tag. A YAML 1.1 quoting fix keeps a
  literal `Off` from becoming `false` in PyYAML.
- **OPACITY add-placeholder (itr v0.6.0).** The OPACITY refusal is gone. The
  add-placeholder form offers `COLOR_*` and `OPACITY_*`; an `OPACITY_*` token
  is written with `itr template set-placeholder --attr
  fill-opacity|stroke-opacity|opacity --name OPACITY_*` and pinned to a 0..1
  value. The `COLOR_*` path keeps the inferred `fill`/`stroke` write.
- **Copy and README.** The help panel lists four actions (browse/edit, see
  usage, assign an existing spot, add a spot/panel where the app renders them);
  the boundary is honest about app-drawn panels.
- **Tests.** `tests/workbench-fixtures.mjs` grows to 21/21: `new-panel`,
  `add-spot`, `regenerate-json`, `opacity-placeholder`, `bespoke-refusal` plus
  the existing 16. `make ci` green.
- **Release:** annotated tag `v0.18.0`; composition pin `icme: v0.18.0`.

## v0.17.1 - 2026-12-02

- **Plain-language workbench help (BUG-005).** The Consumers banner, slot
  inspector boundary and no-slot toast no longer show phase/deferred/
  descriptive-only jargon. A new always-available **What can I do?** toolbar
  button opens a short panel with three actions: browse/edit an icon in
  Library, see where it is used in Consumers, and change an existing spot's
  icon (Consumers -> Assign; the app applies it on its next update).
- **Boundary where it matters.** The assignment panes say: "You can change the
  icon inside spots that already exist. Adding new panels or buttons is an app
  change, not a bench action." The no-compatible-spot toast is "No existing
  spot uses this icon on that surface."
- **Empty states.** No manifests: "No app manifests found. Run provisioning,
  then reopen." No icons: "No icons found. Run provisioning, then reopen."
- **Guard test.** `make conformance` scans the workbench UI string literals
  and fails on `phase 2`, `deferred`, `descriptive-only`, the old honest-note
  name, or the old note wording. No data-model, manifest, save or refresh
  behavior changed; the Library/Consumers/Manifest tabs stay.
- **Release:** annotated tag `v0.17.1`; composition pin `icme: v0.17.1`.

## v0.17.0 - 2026-12-02

- **The bench reads the consumer manifest, not the retired declaration
  (REQ-019).** `lib/workbench/manifests.ts` loads `icon-consumer.yaml` through
  `ags-platform/ports/consumer-manifest` (`readConsumerManifest`), the app's
  `consumer-registry.json` through `readConsumerRegistry`, and lints the corpus
  with `lintConsumerManifest` + the code seam with `lintConsumerNames`.
  Malformed manifests/registries are named notices. The old
  `ports/icon-consumers` declarations, `consumers.ts`, `inventory.ts` and the
  per-file declaration fixtures are deleted.
- **Projection first, installed tags as fallback.** The engine projection
  `<spine>/icon-consumers/<id>.yaml` is preferred; a missing/unusable
  projection falls back to `<spine>/apps/<dir>/<tag>/icon-consumer.yaml`. The
  projection's derived `groups`/`surfaces` fields are ignored before the
  platform reader. The live `bar-layout.json` is still read for the selected
  state; it no longer owns structure.
- **Library-first IA.** `categories.yaml` -> categories -> groups -> states,
  one entry per group, per-group style tabs (bare/badge), and a `used by` list
  from the manifests' slots. The group inspector shows the selected style's
  state grid and references; a drawing opens the existing placeholder manager.
- **Consumers IA.** Manifest -> consumer -> panels -> slots. The slot
  inspector shows consumer/panel/slot, surface, state/variant and current
  group; assignment changes ONLY the slot's group and offers only groups that
  serve the surface. The prepared full `icon-consumer.yaml` is written to a
  discoverable app checkout (uncommitted) and is always copyable; `open in
  library` jumps to the group.
- **No new structure.** Slots/panels cannot be created from the bench (bar
  panel phase 2 deferred); the honest note is in the Consumers view and the
  slot inspector. No skin/surface picker: previews use the system palette and
  the manifest's (or group's) surface.
- **Placeholder rules.** `COLOR_*` role pins and `OPACITY_*` numerics keep the
  v0.15 behavior; every row names its origin (group default / variant pin /
  staged). `COLOR_FOREGROUND`/`COLOR_JOIN` are surface-owned and read-only, and
  add-placeholder offers only `COLOR_*`.
- **Platform pin.** `AGS_PLATFORM_VERSION` and the CI checkout ref move to
  `v1.9.0` (consumer-manifest contract). `contracts` stays `v0.14.0`.
- **Tests:** 16 fixtures kept; the six manifest fixtures are
  `library`, `library-drawing`, `consumers`, `slot-assign`,
  `manifest-honest`, `projection-fallback`. `tests/consumers.mjs` covers the
  loader/lint/library/usage/assignment rules. Fixtures use the v1.5.0 family
  corpus + `categories.yaml`, the real bar/app manifests (17 slots / 10 panels)
  and a projection copy with derived fields.

## v0.16.0 - 2026-12-01

- **The inventory is rooted in the consumer declarations (REQ-018).** Every
  `<spine>/icon-consumers/*.yaml` is read on mount and whenever the corpus/
  layout refreshes. Single declarations and `{version: 1, consumers: [...]}`
  list documents are parsed through the platform v1.8.1
  `readIconConsumerDeclaration`/`readIconConsumerList`. A malformed file and a
  duplicate consumer id are named notices and skipped; an absent directory
  leaves the live bar and `Unassigned` visible. A declaration that names a group
  the corpus lacks renders a named error node without hiding the consumer.
- **Consumer -> category -> group -> live slot -> panel.** The tree is
  `Icon consumers` (consumers sorted by id) -> the declaration categories in
  order -> the declared groups resolved against the corpus (surface, styles,
  variant count) -> the bar's live descriptor slots -> the panels they open.
  Each group row shows the corpus rows or the live call sites; an icon row keeps
  the `(group, surface, state-key)` address and opens the same manager.
- **Live bar refinement without the alias seam.** The bar subtree nests its
  panels under the emitted slot ids directly; `ags-bar` v0.7.0 made
  `trigger.nodeId` equal the slot id, so `BAR_TRIGGER_SLOT_ALIASES` is deleted.
  A trigger with no matching slot stays an honest `unsupported` node. Declared
  groups the descriptor does not model (media/tray/app-icons/power-mode/
  brightness) keep their corpus rows and are labeled
  `declared by bar, not modeled by the live descriptor`.
- **Unassigned + wiring hints.** A corpus group no declaration or descriptor
  slot references is listed once under `Unassigned`, count visible. Selecting
  one (or opening a live slot whose group has no consumer) shows the read-only
  `Wire a consumer` panel: the exact declaration YAML entry and the
  `iconByStateKey`/`iconByVariant` call-site pattern. The hint is informational;
  no app repo is written and the save path still writes only the corpus.
- **Platform pin.** `AGS_PLATFORM_VERSION` and the CI checkout ref move to
  `v1.8.1` (consumer declaration + category-surface override contract).
  `contracts` stays `v0.14.0`.
- **Tests:** new `tests/consumers.mjs` covers single/list documents, the absent
  directory, a malformed file, a duplicate id, a missing corpus group, the
  platform lint and the wiring hint. `tests/workbench-fixtures.mjs` grows
  `consumers` and `triggers` fixtures (16/16). The declaration fixtures live in
  `tests/fixtures/icon-consumers*/`.

## v0.15.0 - 2026-12-01

- **The save path is now preflighted, ordered and atomic (REQ-017).** The whole
  write plan is validated before the first byte: the corpus name grammar
  `^[a-z0-9][a-z0-9-]*$`, template-path containment, duplicate variants and
  `(state, style)` cells, and shared-template ownership. Templates are written
  only after the manifest verbs that can refuse (`add-variant`,
  `delete-variant`), so a refusal leaves every existing template byte-identical.
  The GJS executor writes templates with `Gio.File.replace_contents` (atomic
  temp+rename) and keeps `<file>.bak` of the previous bytes, never
  `file_set_contents` truncating in place.
- **Copy-on-write for shared templates.** `lib/workbench/save-plan.ts` decides
  in-place vs copy-on-write to `<group>/<variant>/<style>/icon.svg`; a new row
  whose requested path is shared gets the canonical path, and a canonical path
  that is also shared is refused with a named error. An existing row whose
  template is shared cannot be repointed by itr v0.5.0 (no
  `set-variant-template` verb), so the save refuses with that named reason
  instead of silently changing sibling rows.
- **mtime guard + reload.** `Workbench` captures `icons.yaml` and every corpus
  template mtime at load; a save refuses when any changed and offers a Reload
  action that re-reads the manifest/show (staging discarded deliberately).
- **Save durability.** A repo-checkout target is written first, then the
  changed `icons.yaml`/templates are mirrored to the installed spine (best
  effort, reported). A spine-only target warns that bootstrap rsyncs
  `delete: true`. A missing writer, stale target or preflight issue is an
  explicit failure; a mid-plan refusal reports the steps already applied and
  keeps staging.
- **Descriptor robustness.** `bar-layout.json` panels/sections/elements are
  guarded: malformed contents become an `unsupported` inventory node with a
  notice instead of throwing. The artifact is watched with a debounced Gio
  monitor plus a manual "Refresh layout" action; a missing descriptor keeps its
  honest notice.
- **Corpus reader.** `bar_mappings` is key-order independent (keys after
  `states` are not states), duplicate state keys and duplicate `(state, style)`
  cells are errors, value-line inline comments are a named error, and known
  non-group top-level keys (`template_dir`/`output_dir`/`unsafe`) are ignored
  while anything else is a named error. No top-level version is required.
- **SVG edit safety.** `setAttr`/`removeAttr` are quote-aware (single-quoted
  attributes no longer duplicate and blank the glyph), shapes under
  `defs`/`clipPath`/`mask`/`symbol` are excluded from targeting, an inherited
  ancestor `<g fill|stroke>` is refused with a reason instead of overridden,
  `tokenizeForeground` only tokenizes `fill`/`stroke`/`stop-color` values (never
  `url(#...)`), and an edit that stops parsing is refused before staging.
- **Cleanup.** The dead legacy UI modules (`DiffPane`, `GroupTree`,
  `InputsPanel`, `Preview`, `ScopeSwitch`, `SelectionPanel`, `TokenPicker`,
  `TemplatesTab`), the dead EditorWindow save/pick state and the `.canvas`/
  `.canvas-bar` styles are deleted. The manager vocabulary is now
  `ManagerMode`/`ManagerModel`/`manager()`/`managerMode()`/`managerWidth`/
  `.wb-manager-*`. `lib/model.ts`/`lib/templates.ts`/`lib/diff.ts` stay because
  the pure suites still import them.
- **Tests:** new `tests/workbench-save.mjs` covers the name grammar, path
  containment, preflight (unsafe/duplicate/shared), copy-on-write, mtime guard,
  reader duplicate/order cases, quote-aware edits, `defs` exclusion,
  `url(#)` preservation and partial-failure bookkeeping. `14 / 14` fixtures and
  `make ci` stay green.

## v0.14.0 - 2026-11-30

- **The desktop-mirror canvas is replaced by an icon inventory (REQ-016).**
  Owner decision: re-drawing the desktop was more effort than the tool is
  worth. The workbench is now a two-pane screen: LEFT a tree of consumers ->
  their icons -> nested panels -> their icons, RIGHT the selected icon's
  existing manager. `lib/workbench/inventory.ts` builds the tree purely from
  `$XDG_STATE_HOME/ags/bar-layout.json` + the warm corpus. Bar is first; every
  panel nests under the control its `trigger.nodeId` names (Bluetooth bar icon
  -> Bluetooth popup -> its icons; settings gear -> Settings -> Wi-Fi tile ->
  Wi-Fi page -> its icons; popup gear -> its popover). Rows show resolved art,
  group, location (bar/panel) and counts; panels/sections expand. Clicking an
  icon opens the same group-scoped, style-filtered, placeholder-capable
  manager (now a pane, not a popover). Media/tray/recording bar widgets and the
  tray panel's `media-strip` trigger are listed honestly as `not modeled`.
  Corpus groups with no descriptor call site are not listed; a missing
  descriptor keeps the honest notice.
- **Desktop rendering code is deleted, not left dead.** `ui/workbench/Canvas.ts`,
  `ui/workbench/Popover.ts`, `ui/workbench/icon-source.ts` and
  `lib/workbench/panels.ts` are gone; `renderDesktopBar`/`renderDesktopPanels`/
  `DesktopNodeView`, node markers, the panel open stack, the scene/wallpaper,
  tick callback and zoom (fit/1:1/2x) are removed. `descriptor.ts` is now the
  artifact reader + slot derivation, `layout.ts` keeps only the slot address
  and icon sizes, and `app.tsx` no longer imports the kit stylesheet. The
  corpus reader, engine, managers, staging/drawer/save, request surface,
  appearance refresh and the 1280x800 default window size stay.
- **Fixtures:** the five canvas/panels fixtures are replaced by four inventory
  fixtures: `inventory` (Bar-first order, the Bluetooth/Settings/page nesting,
  panel-once, descriptor-only groups, counts), `inventory-manager` (a tree
  click opens the same manager, missing media group is honest),
  `inventory-panels` (expander order/counts), and `inventory-honest`
  (media/tray/recording + tray panel, unresolved trigger, missing/invalid
  descriptor, v1 legacy panel). The manager/staging fixtures stay green
  (`14 / 14 PASS`).
- Live proof: the inventory + manager launched on the real desktop; the tree
  and a selected manager were captured under `/tmp/opencode/`; the log is free
  of CRITICAL/rejections.

## v0.13.0 — 2026-11-30

- **The canvas opens the bar's real panels (REQ-015).** `ags-bar` v0.6.43
  emits the full panel inventory (`panels`, the ten `DesktopPanelDefinition`s:
  settings, the Wi-Fi and Bluetooth pages, the Wi-Fi/Bluetooth/battery popups,
  the sound panel, the tray, the sound-settings popover and the speed-test
  popover) and the declarative `state` snapshot alongside the bar. The adapter
  passes both through unchanged; `ui/workbench/Canvas.ts` renders every panel
  through `renderDesktopPanels` (inert) and mounts them in the scene.
- Trigger wiring comes from the descriptor (`trigger.nodeId`, `parent`,
  `role`): clicking the bar control a panel names opens that panel
  (open/close toggle, replacing a different root), settings tiles open their
  pages, popup gears open their in-panel popovers, a page's header back closes
  one step, and click-away/Esc close the stack. `lib/workbench/panels.ts` is
  the pure state machine that proves the behaviour headless. Primary click on
  a control that opens a panel opens the panel; secondary click always opens
  the icon's slot manager, so every icon slot inside a panel stays editable.
- Every panel icon slot is an engine call site: its `(group, surface,
  stateKey)` maps to `engine.slotBytes` and the group-scoped popover, by the
  same `wb-node-<id>` controller path the bar slots use.
- The v1 artifact without `panels` keeps the current single-panel behaviour;
  when the inventory is present the legacy connectivity rows take the bar's
  own `connectivity-*` ids and the inventory renders instead.
- The scene is now inside a no-natural-size viewport: a fit-scale panel keeps
  CSS font sizes, so its natural width can exceed its scaled descriptor width.
  The viewport keeps the layer-shell window at its 1280x800 default (the
  BUG-004 class) and the panel host box supplies the `.${family}-surface` glass
  the kit expects.
- Tuple: `ags-platform` v1.6.0 (the panel kit) / `contracts` v0.14.0.
- Fixtures: the eleven existing fixtures stay green; `panels` renders the ten
  declared panels once by id with their slots in declared order, `panels-
  trigger` covers open/toggle/sub-panel/back/click-away/state refusal,
  `panels-slot` opens the manager from panel icons, and `panels-inert` proves
  zero handlers. `tests/fixtures/bar-layout-panels.json` is the real v0.6.43
  emitter output (provenance beside it).
- Live proof: the settings panel and the Wi-Fi popup were opened through their
  bar triggers on the running app; the Wi-Fi page opened from the settings
  tile; click-away and Esc closed the stack without hiding the window.

## v0.12.1 — 2026-11-30

- **Live window sizing fixed (BUG-004).** The workbench canvas used to mount
  the kit at scale 1 during `WorkbenchView` construction, before the window
  was mapped. That requested the full 1920x1080 scene and grew the layer-shell
  window to 1920x1125, covering the monitor with the desktop mirror and
  clipping the footer off-screen; the editor looked like it never opened. The
  canvas now starts with an unknown scale, defers the mount to the map tick,
  scales the scene to the real 1280x800 allocation, clips it
  (`overflow: HIDDEN`) and stays idempotent while the fit scale is unchanged.
- The kit subtree mounts inside a gnim `createRoot`, so the per-node effects
  are disposed on a remount instead of warning
  `effects created outside a createRoot` and accumulating.
- `main()` registers the editor window before `appearance.apply()` and quits
  the instance if construction fails, so a windowless bus owner can no longer
  answer the launcher's `ags toggle` with `no window registered`.
- The footer's two status labels ellipsize, keeping the window at the
  1280x800 default instead of widening to 1316.
- `make live-window` (LOCAL) runs the real app and checks the window name is
  registered, `ags request show` answers `ok` in under 1 s, and the live log is
  free of registration / GLib source / promise-rejection errors.

## v0.12.0 — 2026-11-30

- The workbench canvas now renders the REAL bar from the bar's emitted
  descriptor through the shared platform desktop kit (REQ-014). `ags-bar`
  v0.6.41 writes `$XDG_STATE_HOME/ags/bar-layout.json`; `lib/workbench/descriptor.ts`
  validates it and adapts it to the platform `DesktopBarDescriptor`, and
  `ui/workbench/Canvas.ts` mounts `renderDesktopBar` + `DesktopNodeView` from
  `ags-platform` v1.5.0. The demo `APP_LAYOUT`/`PANEL_ROWS`/`PANEL_CONTROL_ID`
  tables and the local `wb-bar`/`wb-panel`/`wb-prow`/`wb-spot`/`wb-panelctl`
  styling are gone; the kit's `kit/desktop/style.css` is included.
- Slots are derived from the descriptor (13 real call sites in the emitted
  artifact: eight bar nodes plus five settings-panel rows), not a demo list.
  Every node renders inert; slot controllers attach by node id and map
  `(group, surface, stateKey)` to `engine.slotBytes` (content-addressed SVG
  files for the kit's `IconSource`) and the group-scoped popover. The
  descriptor's `panel-opener` node toggles the panel, which starts closed.
- A missing/unreadable/invalid descriptor shows "bar layout descriptor not
  found - start the bar" and nothing else: there is no silent fallback layout.
  Bar-owned chrome the shared kit does not implement (`media`, `tray`,
  `recording`) is reported as unsupported, never re-created.
- Fixtures: the ten existing fixtures are adapted to the descriptor (paint now
  covers 13 descriptor slots; scope/swap use the live state keys; surface uses
  the corpus's own dark-glass bluetooth call site) and a new `canvas` fixture
  renders `tests/fixtures/bar-layout.json` (a byte copy of the real emitter
  output) through the kit: every declared node exactly once, every slot
  address, closed panel/opener, unsupported-chrome reporting, missing notice.
- The local/CI tuple moves to `ags-platform` v1.5.0 / `contracts` v0.14.0.

## v0.11.2 — 2026-11-30

- The variant grid now follows the style axis. It lists one tile per fixed
  state of the SELECTED style instead of every row of the group, so a styled
  group no longer mixes its `default`/`bold`/`rounded` drawings. Network on the
  `default` style offers only the five signal-level default rows
  (`wifi-{full,high,medium,low,not-connected}-default`); a `bold` pick offers
  the bold rows, and the fixed state map and inspect-only tile semantics are
  unchanged. Surface-bound groups follow the same rule with their per-surface
  art: the bar bluetooth slot shows the `rune` rows, the panel slot the `badge`
  rows. A style created in this session lists its state rows immediately, with
  the dashed placeholder until the art is loaded; imported rows stay
  inspectable in every grid.
- The network/wifi slot opens its category manager again. `bar-network` was
  `PANEL_OPENER_SLOT`, so its click toggled the connectivity panel and the
  network manager was unreachable from the wifi icon. Every slot click now
  routes to its manager. The panel moved to a dedicated gear control at the
  end of the bar - a filled, outlined pill that is NOT a slot (the nine-slot
  call-site table is unchanged) - and it starts closed. `PANEL_OPENER_SLOT` is
  replaced by `PANEL_CONTROL_ID` (`bar-panel-control`).
- Fixtures/unit/conformance pin both fixes: `paint` proves the panel control is
  outside the slot table and the panel starts closed; `scope`/`swap` assert the
  filtered sets; conformance rejects a slot-id panel special case in the
  canvas and pins the separate control.

## v0.11.1 — 2026-11-30

- Fix the `ags request` reply being cancelled by the workbench canvas. The
  `unmap` handler cancelled the GTK tick callback returned by
  `overlay.add_tick_callback` with `GLib.source_remove(tick_id)`. A GTK tick
  id is not a GLib source id and GTK has already removed the tick source on
  unmap, so the stale integer could be recycled by the next live source — in
  practice the `GLib.idle_add` that flushes the request reply. After a hide
  (Escape, or a `request hide`), `show`/`toggle` then timed out, the provisioned
  launcher retried, and the owner saw "several presses"; the log carried
  `GLib-CRITICAL: Source ID N was not found when attempting to remove it`.
  Unmap now calls `Gtk.Widget.remove_tick_callback`. The one-slot
  `requestHandler` and the one-idle-turn reply are unchanged.
- The instance name was not the cause: AGS serves the request method as
  `io.Astal.Application.Request` at the fixed `/io/Astal/Application` path
  (`/usr/share/ags/js/lib/app/dbus.ts`), and a hyphenated probe instance
  (`icme-test`) answered in 13 ms. The v0.11.0 tree was correct; the reply was
  being lost.
- Measured on the v0.11.1 artifact: `show` 17 ms, `toggle` x3 12–14 ms,
  `hide` 12 ms, `show` after hide 13 ms, all `ok`; the layer stays mapped at
  `281,164 1358x800` after every show/toggle. `tests/requests.mjs` pins
  hide-then-show, and conformance forbids `GLib.source_remove(tickId)` and
  pins the idle reply flush.

## v0.11.0 — 2026-11-30

- Fix the empty workbench corpus. The v1.2.0 `icons.yaml` reader was not the
  dropper: `network` parsed fine. The corpus never landed because the mount
  order painted the empty corpus first, the Rsvg throw aborted the remaining
  mount effects (including the show-corpus effect), and the loader also bailed
  while `show` was null. The canvas now loads the manifest structure
  immediately (all 23 groups, `network` included), merges art when the show
  arrives, and an empty/unparseable SVG renders a blank texture instead of
  throwing. A byte copy of the live v1.2.0 corpus is a fixture and the `corpus`
  fixture pins 23 groups + a painted network slot.
- The connectivity panel starts closed and the network bar icon opens/closes
  it; the nine-slot call-site table is unchanged. Panel-row chevrons use one
  fixed-size SVG at `CHROME.rowChevron` (10px) on every row and re-size with
  zoom.
- Open latency: the show is cached in memory and under
  `$XDG_CACHE_HOME/ags-icme/mapping-show.json`, keyed by target + icons/defaults
  mtimes; repeated refreshes reuse the in-flight/cached payload instead of
  spawning `itr mapping show` again. Measured cold: structure at ~30 ms, art at
  ~0.86 s; warm: cached art at ~36 ms with the warm refresh in the background.
  `itr mapping show` itself is ~0.84 s; the corpus build is ~15 ms.
- One-press launcher: the single request handler routes `appearance-refresh` to
  the platform helper and `toggle`/`show` to `lib/requests.ts`, which
  presents/focuses the window and never toggles it off (Escape hides). The
  reply is flushed on the next loop turn, so a request during window mapping
  cannot hang the launcher.
- Add-placeholder: the per-variant placeholder editor inserts a `COLOR_*` token
  at one shape or the whole art and pins it to a role. The save plan runs
  `itr template set-placeholder` per chosen shape before `itr mapping set`, and
  the preview is the save-truth bytes. OPACITY_* insertion is a blocking
  finding: itr v0.5.0 `template set-placeholder` only rewrites the fill/stroke
  paint attribute and has no `fill-opacity`/`stroke-opacity` verb, so the
  action refuses and names the gap rather than writing a wrong paint value.
- `make test` adds `show-cache` and `requests` suites; the workbench fixture
  suite grows to ten (`corpus`, `placeholder`); `make conformance` asserts the
  composed request handler still uses the platform v3 helper.

## v0.10.0 — 2026-11-29

- A style pick on the style axis is now a manifest write, not a preview: selecting
  a declared style for the slot's surface stages
  `surface_styles[<surface>] = <style>` and saves through itr v0.5.0
  `manifest set-surface-style`. Selecting the style the surface already renders
  is a no-op; `use default` stages `--unset`, so the surface returns to
  `styles[0]` (an absent entry is the server default). The panel and the bar
  keep independent picks - the bluetooth flip moves only the surface it names.
- The typed plan gains `surfaceStyle` / `surfaceStyleUnset`, ordered after
  `add-style` and before the template/variant rows, so a style created in the
  same save can be picked on a surface immediately (create + pick + save is a
  valid manifest). A refused `set-surface-style` leaves the file byte-identical
  and staging intact, with the CLI's guard text on the drawer.
- Tests and fixtures pin the flip: the engine suite asserts the exact sentence,
  the exact `icons.yaml` row, the no-op, the unset replacement, the saved
  corpus state and the refusal; `surface` asserts a bluetooth bar flip is
  exactly one `set-surface-style` write with the exact argv, that `use default`
  is exactly one `--unset`, and that the bar's bytes return. Byte identity is
  unchanged.

## v0.9.0 — 2026-11-29

- Save routes every staged row through the itr v0.4.0 manifest verbs (D5:
  Python owns YAML): a style or a newly chosen style axis entry ->
  `itr manifest add-style`; style-art and imported rows -> the template file
  plus `itr manifest add-variant` (`--state`, `--style`, `--mapping`); a new
  category -> `itr manifest add-group` then `add-variant` per loaded state; a
  delete -> `itr manifest delete-variant`. Placeholder pins keep
  `itr mapping set`. The typed plan is ordered groups -> styles -> template
  files -> variant rows -> pins -> deletes, so an intermediate file is always a
  valid manifest; re-loading art into a declared style rewrites that row's
  template only. A refused verb leaves the file byte-identical, keeps staging
  intact, and its guard text (for example the mapped-variant delete refusal)
  reaches the drawer verbatim. `UnsupportedRowError` and the `row` write branch
  are gone.
- The workbench now runs on the authoring checkout's real corpus instead of the
  mockup subset: `lib/workbench/manifest-read.ts` reads the schema_major 2
  structure from `icons.yaml` (surface, serves, styles, `surface_styles`, the
  fixed `bar_mappings.states` table, each row's state/style/template/output),
  while art bodies, merged `color_mappings` and the palette come from the pinned
  itr `mapping show`. The canvas keeps its declared bar/panel call sites; every
  popover, tile, state map and token editor resolves the real groups (23 groups
  / 132 rows in `dotfiles-assets` v1.1.0). A style resolves per surface, and a
  missing group or an unserved call-site surface is loud instead of blank.
- The 8 fixtures keep their strength on real data: `swap` re-resolves the state
  to its bold row, `surface` proves rune (bar) vs badge (panel) from
  `surface_styles`, `byteidentity` pins the real four-arc wifi ladder, `save`
  pins the typed verb order. The suite runs from a byte snapshot of the
  manifest (`tests/fixtures/corpus/`), and `ICME_CORPUS_MANIFEST` re-checks the
  live checkout against it.

## v0.8.0 — 2026-11-29

- Build the Icon Workbench (the `dotfiles-v3` REQ-149 slice 4b): the app window
  is now the desktop mirror at true sizes - scene 1920x1080, a 48px transparent
  bar with 28px icons over the live wallpaper, and the 340px dark-glass panel
  with 44px rows and 20px icons. Ink comes from the surface contract
  (`wallpaper -> on_backdrop`, `dark-glass -> on_surface`) and is rendered,
  never asked for.
- Labeled zoom (fit / 1:1 / 2x inspection); slots are derived from the declared
  app layout and identified by `(group, surface, state-key)`, so a new binding
  is one layout row, not a registry entry.
- The 300px slot popover: title, ink line (swatch + sentence, role secondary),
  group-scoped inspection tiles (the live state ringed; clicking a tile never
  re-points a state), the fixed read-only state map, the style axis with
  name-only `+ style` creation (then one SVG per state, dashed placeholders for
  unloaded states), the per-variant placeholder editor (`COLOR_*` role pins,
  `OPACITY_*` numbers 0..1, live save-truth preview), guarded delete and the
  import tile.
- Import: reuse-or-create corpus search, drop/paste, real parsing (shapes,
  literal colors, existing tokens), family-typed token proposal, ladder
  detection (one template + `OPACITY_*`), name -> staged variant, and a
  first-class new category (name + surface + serves -> one staged row).
- The changes drawer: human sentences plus the exact `icons.yaml` diff,
  Save -> write the authoring checkout -> `icme.saved` -> regenerate -> refresh,
  Discard, and the promotion note (commit/tag/pin stay a manual git step).
  Browsing never mutates the live desktop; staging is the only mutation.
- The 8-fixture acceptance suite (`node tests/workbench-fixtures.mjs`) and the
  engine unit suite (`node tests/workbench.mjs`) join `make test`.
- The GJS executor writes placeholder pins through `itr mapping set` and
  imported art through the template file + `itr mapping register`. Style,
  category, style-art and delete rows are rejected before any write until the
  schema_major 2 manifest writer lands (itr slices 2/3); staging survives.
- The legacy three-pane editor assembly is no longer the window body. Its
  modules stay as the shell library for the follow-up template-surgery slice.

## v0.7.0 — 2026-11-29

- Mirror itr v0.3.2's family-typed placeholder substitution in
  `lib/substitute.ts` (contract-coupled with `icon-templates-renderer`
  REQ-002; the second half of the `dotfiles-v3` REQ-149 icon-workbench slice 4).
- `OPACITY_*` mapping values now resolve to a numeric literal in `0..1` and are
  emitted verbatim after itr's strict literal-grammar and range validation; a
  valid opacity never consults the palette. `COLOR_*` and every non-family name
  keep the v1 role/`#hex` behaviour.
- `substitute()` gained explicit modes: `preview` (default, today's display-only
  unresolved marker), `safe` (raises itr's `InvalidOpacityValueError` /
  `MissingMappingError` / `ColorSchemeKeyNotFoundError` with the exact
  messages) and `unsafe` (token left verbatim; an out-of-range opacity is never
  emitted).
- `tests/fixtures/substitution.json` gained 8 family cases (valid, invalid,
  unsafe, quoted and unquoted numeric scalars) with every pre-existing case
  byte-identical; `tests/contract.mjs` pins preview, safe and unsafe output, and
  the new `tests/substitution.mjs` suite is part of `make test`.
- No UI behavior change, no appearance/save/handler change and no pin change in
  this repo.

## v0.6.1 — 2026-11-19

- Bump the local dev/test/CI `ags-platform` pin from v1.1.0 to v1.2.0 (the
  media-controls/settings icon-registry release) in the Makefile, CI, README,
  AGENTS and the source pin assertion. The composition tuple is now
  `ags-platform` v1.2.0 / `contracts` v0.12.0; `contracts` stays at v0.12.0.
- Dev-pin parity release only: no app/UI/handler behavior change, no change to
  `lib/`, `ui/`, `style.css`, the edit-target feature or `contracts`.

## v0.6.0 — 2026-11-19

- The Inputs pane now resolves two explicit edit targets: the installed spine
  and the `dotfiles-assets` checkout. The manual path pickers are replaced by
  one target dropdown plus read-only resolved paths.
- Repository detection checks `DOTFILES_DEV_INPUTS_ROOT`, `ICME_REPO_ROOT`, a
  cwd ancestor, a sibling `dotfiles-assets`, and the legacy `dotfiles-v3`
  layout; the default target is the repo when one is detected.
- Pending-lock behavior is preserved: switching targets with pending edits
  still prompts, and discarding pending edits on switch is unchanged.
- New `lib/targets.ts` with `tests/targets.mjs` coverage.
- Appearance refresh, the save path and `icme.saved` behavior are unchanged.

## v0.5.2 — 2026-11-12

- Bump the local dev pins to `ags-platform` v1.1.0 (the REQ-020 required
  `surface.window` role) and `contracts` v0.12.0 (the host-defaults,
  format-aware-consumer, host-rectangle-radii and window-role vocabulary) in
  the Makefile, CI, README, AGENTS and the source pin assertion. The app.tsx
  header comment names the new contracts version. No app/UI behavior, handler
  or ack behavior, deferred-save logic, `style.css`, layout token or lane
  policy changed.

## v0.5.1 — 2026-11-07

- Bump the local dev pin from `ags-platform` v1.0.0 to v1.0.1 (the BUG-002
  appearance CSS hex-literal validation patch) and keep `contracts` at v0.8.0
  in the Makefile, CI, README, AGENTS and the source pin assertion. No app
  code, handler/ack behavior, deferred-save logic, `style.css`, layout token or
  lane policy changed.

## v0.5.0 — 2026-11-07

- Consume Generations v3: `ags-platform` v1.0.0 / `contracts` v0.8.0. The
  app-scoped Appearance consumer now reads only
  `$XDG_STATE_HOME/dotfiles/current/manifest.json` and
  `current/appearance/ags-icme.css`; `createAppearance({ configDir:
  "ags-icme" })` and `appearance.apply()` are unchanged.
- The runtime refresh is the generation-bound
  `appearance-refresh <genHash>` protocol. `createAppearanceRefreshHandler`
  still wraps the editor work and answers exactly one JSON string naming the
  requested generation; the v2 `palette-refresh` `{ ok: true }` ack is gone.
- Preserve the deferred-save behavior. The v3 work union has no `busy` status,
  so an in-flight show refresh now returns `deferred` with a reason instead of
  `busy`. Pending edits, selection, loaded inputs, the layout tokens and
  `style.css` are unchanged.
- Pin the local tuple to `ags-platform` v1.0.0 / `contracts` v0.8.0 and update
  the source gates that asserted the v2 `palette-refresh` protocol.

## v0.4.1 — 2026-11-06

- Restore the `ui/EditorWindow.tsx` default-size fallbacks to the pre-v2
  `1280x800`. The `layout.ags-icme.root-width` / `root-height` tokens are still
  read, and the corrected `dotfiles-assets` v0.12.2 manifest supplies the same
  `1280x800`; a missing appearance generation no longer shrinks the window to
  the `960x600` CSS minimums. No other behavior, class or structure changed.

## v0.4.0 — 2026-11-06

- Consume the ags-platform v0.9.0 unified Appearance plane
  (contracts v0.7.0): one module-level
  `createAppearance({ configDir: "ags-icme" })` is applied in `main()`,
  installing the runtime-composed palette + skin + mode sheet from the single
  `current/appearance` hop. The split `theme.apply()` / `skin.apply()` startup
  pair is gone; `style.css` stays the bundled glass fallback.
- Replace the palette-refresh wrapper with
  `createAppearanceRefreshHandler(appearance, work)`. The platform re-applies
  the whole appearance first and the app work preserves the editor's
  `deferred`/`busy`/`applied` result, pending edits, selection and loaded
  inputs. No new request command is added.
- Read the window size from the TSX-owned layout tokens
  `layout.ags-icme.root-width` (960) / `root-height` (600) instead of literals.
- Pin the local tuple to `ags-platform` v0.9.0 / `contracts` v0.7.0.

## v0.3.0 — 2026-11-05

- Consume the ags-platform v0.8.0 app-scoped Skin plane:
  `createAppSkin({ configDir: "ags-icme" })` is applied immediately after
  `theme.apply()` in `main()`, reading
  `$XDG_CONFIG_HOME/ags-icme/skin.css` composed over the shared palette and
  token map. `style.css` stays the bundled glass fallback; the adapter monitor
  reloads the skin, so the existing pending-preserving `palette-refresh`
  handler and all structure/behavior are unchanged.
- Pin the local tuple to `ags-platform` v0.8.0 / `contracts` v0.6.0.

## v0.2.0 — 2026-11-01

- Standardize the window name on the manifest-instance convention:
  `icon-color-mapping-editor-window` (registered, looked up in `app.get_window`
  and selected in `style.css`). The provisioned launcher already probes this
  spelling first, so toggling works without a cross-repo launcher change.
- Consume the ags-platform v0.4.0 Theme provider: `theme.palette()` supplies
  the `palette.v1` role/hex map and `theme.subscribe()` drives live updates.
  All direct `colors.yaml` reads and the app-local path/mtime fingerprint are
  gone. `itr mapping` shell-outs and the YAML write path are unchanged.
- The token picker and vocabulary mini picker list the 51 `palette.v1` roles
  (50 Material roles + `on_backdrop`), never legacy `colorN`; previews resolve
  through the provider's roles.
- Migrate the chrome stylesheet from legacy `@color_*` tokens to roles:
  ink `@on_surface`, panels `@surface*`, actions `@primary`/`@on_primary`,
  attention `@tertiary`, muted `@on_surface_variant`, errors `@error`. Alpha,
  geometry and selectors are unchanged.

## v0.1.0 — 2026-10-27

- Extract the icon color mapping editor from `ags-apps` v0.5.0 into the
  standalone `ags-icme` repo (repo root is the app package).
- Keep the identity tuple: app `icme`, instance `icon-color-mapping-editor`,
  config dir `ags-icme`, window `icme-window`, launcher
  `icon-color-mapping-editor`, keybind “Open icon color mapping editor”.
  Mode is `live` with `holdsUnsavedState: true`.
- Carry the real v0.5.0 pending-preserving `palette-refresh` handler:
  `createPaletteRefreshHandler` + `refreshEditorPalette()`, deferred during a
  save, busy during an in-flight refresh, fingerprint-idempotent, staging maps
  and selection preserved, Theme pointer applied only on convergence.
- Add the standalone dev flow (`AGENTS.md`, tickets, worktree guard, Makefile,
  CI, tests, `templates/ags-app/`) and the manifest/handler/template
  conformance gate.
- Copy the v0.5.0 app tests (substitution contract, SVG, model, diff,
  templates, `icme.saved` smoke) and the event-contract drift gate.
- Pin the local-only v0.3.0 `ags-platform`/`contracts` tuple via `.dev/`.
