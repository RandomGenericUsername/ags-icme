# ags-icme

Standalone AGS icon color mapping editor (ICME). Authoring-time GUI for
recoloring icon templates by editing `color_mappings`. Click a shape → pick a
palette swatch → save. The repo root **is** the app package.

| Field | Value |
| --- | --- |
| Repo | `ags-icme` |
| App id | `icme` |
| AGS instance | `icon-color-mapping-editor` |
| Config dir | `ags-icme` |
| Window | `icon-color-mapping-editor-window` |
| Launcher | `icon-color-mapping-editor` |
| Keybind description | Open icon color mapping editor (SUPER+I) |
| Manifest mode | `live` (`holdsUnsavedState: true`) |

`app.manifest.json` is the single identity source. The runtime discovers the
deployed config link, requires `manifest.instance == app.tsx instanceName ==
ags list`, and requires `manifest.configDir == the deployed link basename`.
`holdsUnsavedState: true` means a restart would discard staged edits; this app
must stay `live` and preserve pending work across palette refresh.

The canonical specification lives in
`dotfiles-v3/openspec/changes/add-icon-color-mapping-editor/`; the family-typed
token contract is `dotfiles-v3/openspec/changes/add-icon-workbench/` §6;
`tests/fixtures/substitution.json` is the preview-fidelity contract.

## Thin platform consumer

This app depends on `ags-platform`, `contracts` (generated binding) and
`dotfiles` (the manifest it edits), never on another app (AD-1):

- **Events (consumer)** — `wallpaper.state` is consumed through the one shared
  event client (`ags-platform/adapters/event-bus`, AD-5) when needed; palette
  application is runtime-driven (see below).
- **Events (publisher)** — a successful save publishes `icme.saved { path }`.
  The topic and payload type come from the VENDORED generated binding
  (`lib/generated/contract.ts`, pinned to the `contracts` artifact) and the
  `Emit` method name from the shared client (`lib/icme-saved.ts` is the pure
  shape; `lib/icme-saved-gio.ts` is the Gio seam).
- **Theming** — the `palette.v1` role/hex map comes from the `Theme` provider
  (`ags-platform/adapters/theme`, AD-13): `theme.palette()` for the token list
  and previews, `theme.subscribe()` for live change notification. ICME never
  reads `colors.yaml` directly.
- **Appearance** — palette, skin and mode are applied as one composed
  generation through the app-scoped Generations v3 Appearance consumer
  (`ags-platform/adapters/appearance`) with
  `createAppearance({ configDir: "ags-icme" })`. It reads only
  `$XDG_STATE_HOME/dotfiles/current/manifest.json` and
  `current/appearance/ags-icme.css` behind the single repointed `current` hop.
  `app.tsx` calls `appearance.apply()` in `main()`. `style.css` stays the
  bundled glass fallback when the appearance artifacts are absent; the
  adapter's monitor reloads a committed generation, and `app.tsx` registers the
  generation-bound `appearance-refresh <genHash>` handler for the runtime's
  direct trigger. Layout tokens are TSX-owned; the window size reads
  `layout.ags-icme.root-width` / `root-height`.
- **Icons** — this app has no `icon-registry.ts` copy: it renders icon
  templates from disk through `itr`, so the platform `IconProvider` does not
  apply.

## Inputs

The editor resolves two explicit targets:

- **installed** — the seeded spine copy under the user data dir:
  `~/.local/share/dotfiles/icon-templates/` and
  `~/.local/share/dotfiles/icon-mappings/icons.yaml`.
- **repo** — a `dotfiles-assets` checkout: `<root>/icons/templates/` and
  `<root>/icons/mappings/icons.yaml`. The legacy dotfiles-v3 composition root
  is still accepted as a fallback (`<root>/dotfiles/assets/icon-templates/` and
  `<root>/dotfiles/config/icon-template-color-scheme-mappings/icons.yaml`).

### The saved target (durable) — REQ-028 / BUG-009

The bench saves the owner's choice at
`$XDG_STATE_HOME/ags-icme/target.json` (default
`~/.local/state/ags-icme/target.json`):

```json
{ "kind": "repo", "root": "/path/to/dotfiles-assets" }
```

or `{ "kind": "spine" }`. State — not config — is deliberate: the installed
`~/.config/ags-icme` is a symlink to the immutable app tag, so a write there
would land in the tag (or fail) and vanish on the next deploy. The state
directory is created on demand and the write is read back; a failed or
unverified write is an error, and the **Edit target** control shows it as a
toast.

A legacy `$XDG_CONFIG_HOME/ags-icme/target.json` is migrated once, and only
when it is a real file inside a real, user-writable directory (not a symlink to
the unit). The legacy file is never written. Resolution order is **saved choice
→ detection → spine**; the saved choice wins even when a different checkout is
detectable. A saved repo whose root no longer has `icons/mappings/icons.yaml`
and `icons/templates` is ignored and resolution falls through to detection.

The footer always says which target is live:
`repo: <path>` or `installed spine (temporary - provisioning reverts it)`.
**Edit target** (footer) opens the chooser: **Choose assets repo folder...**
validates the folder (both authored paths must exist; a missing one is refused
with a toast) or **Use installed spine** returns to the temporary target.
Changing the target persists it and reloads the corpus/show.

Detection order (when nothing is saved) is `DOTFILES_DEV_INPUTS_ROOT`,
`ICME_REPO_ROOT` (backward compatibility), a working-directory ancestor walk,
the sibling `dotfiles-assets`, then the sibling legacy `dotfiles-v3`.
`ICME_TEMPLATE_ROOT` and `ICME_ICONS_YAML` override the repo target only —
installed always points at the real spine. The color scheme itself is never a
path input: ITR resolves it from its own settings and the editor reads roles
from the platform Theme provider. The editor never touches `generated/` or runs
`itr render`; rendered icons refresh on the next wallpaper/theme run as usual.

### Durability on Save

With a **repo** target, Save writes the authored checkout first and mirrors the
same bytes to the installed spine so the runtime watcher sees the live change
(the v0.15 repo-first/mirror behavior); the drawer states the promotion step:
“Saved to the repo. Provisioning deploys the pinned tag; tag + bump the pin to
keep it.” The bench never commits or tags. With the **spine** target, Save
writes only the spine and warns that bootstrap rsyncs `delete: true` over it;
it never writes a repo checkout.

## Live appearance refresh

The runtime deliberately never restarts this instance on a wallpaper set (its
config dir `ags-icme` is in `AgsReloader.DEFAULT_SKIP_CONFIG_DIRS`). Instead it
invokes the frozen Generations v3 command:

```sh
ags request appearance-refresh <genHash> -i icon-color-mapping-editor
```

`app.tsx` registers the platform's
`createAppearanceRefreshHandler(appearance, work)` around
`refreshEditorPalette()` from `ui/EditorWindow.tsx`. The helper resolves and
installs the requested generation (palette, skin and mode) before the editor
work, and answers only `{"applied":"<genHash>"}`,
`{"deferred":"reason","genHash":"<genHash>"}` or
`{"failed":"reason","retryable":bool,"genHash":"<genHash>"}`. The editor also
subscribes through `theme.subscribe()` for its role/hex map, so the chrome and
token list follow a palette change without a restart. The direct request path:

1. returns `deferred` while a save is in progress and `deferred` (with a
   reason) while another show refresh is in flight (never a concurrent
   rebuild);
2. compares the provider role/hex fingerprint; an unchanged palette is a no-op
   that still reports `applied`;
3. otherwise reloads the show (`mappingShow`) and swaps it in;
4. installs the requested generation first; the app work only advances the
   applied generation when it returns `applied`.

Pending edits are preserved: `refreshShow()` never clears the staging maps,
the current selection or the loaded inputs. The handler answers with exactly
one JSON-encoded string naming the requested `genHash`, via
`ags-platform/ports/appearance-refresh`. A wallpaper change never restarts the
process.

## The Icon Workbench screen

The window body is the workbench (doc 118 §8, REQ-019): library-first, with
consumers and the prepared manifest edit beside it. The retired
`icon-consumers.yaml` declarations are no longer read.

- **Library** - the left pane starts from `categories.yaml` (the deployed
  library taxonomy) and lists one entry per corpus group: states, styles and
  the manifest slots that draw it ("used by"). Expanding a group shows its
  **style tabs** (bare / badge) with the selected style's states; clicking a
  state opens the drawing manager. The group inspector says which style the
  surface currently draws and offers **Use <style> on <surface>** when a
  different style is selected; that stages the surface's `surface_styles` row
  for Save (no new write path). **Open in library** from a spot keeps that
  spot's surface, so the bar's icons can be targeted from a bar spot. A group
  absent from `categories.yaml` lands under `Uncategorized`; a category naming
  a missing group is a notice. There is no skin/surface picker: the palette is
  the system's and a group uses its primary surface.
- **Consumers** - apps are discovered from their manifests. A consumer has
  panels, a panel has slots, and a slot binds a group on a surface with a
  named state function or a literal variant. Slots that share a manifest
  `spot` are **modes of one visual place**: the bar's `wifi`, `wifi-status`
  and `ethernet` slots render as one **Network** spot with a mode selector.
  A slot without `spot` is its own spot. Selecting a mode opens the one-stop
  spot inspector for that mode: consumer/panel/slot, surface, state/variant,
  the current group, the compatible-group choice (only groups that serve the
  surface), the group's **style axis** with **Use <style> on <surface>**,
  **+ style**, **Load art into <style>**, **Edit this icon**, **Prepare
  manifest edit**, **Apply to desktop (temporary)**, and **Open in library**.
  A spot's icon can be changed entirely here; the Library tab is only for
  browsing. **Edit this icon** opens the existing drawing manager on the
  spot's group/state/style/surface with **Back to spot**, which returns to the
  same consumer/spot without switching tabs. The compatible-group choice
  carries a state-vocabulary guard: when the app's state table or variants do
  not draw the spot's state key (for example state `wifi` vs the `wifi`
  group's full/high/medium/low), Prepare refuses with "This spot's state keys
  are app-owned; this group does not draw them."; an unreadable key warns but
  never blocks. Prepare writes the authored full `icon-consumer.yaml` to the
  app checkout when one is discoverable (uncommitted) and is always copyable;
  the slot id and state never change. Apply validates that same edit and writes
  it to the app's runtime projection (`runtimeConsumerManifestPath(id)`), then
  restarts the bar. It is temporary: provisioning rewrites the projection from
  the authored manifest, and the UI says so.
- **Staged means not saved** - every staging action in the spot/group inspector
  acknowledges itself with `Staged — Save & regenerate to apply`; **Use
  <style> on <surface>** names the result (`Staged: <surface> now draws
  <style> — Save & regenerate`). The footer count updates on every staging
  action, **review changes** carries the count, a staged style tab shows `*`,
  and **Save & regenerate** gains a visible staged outline/dot while ops are
  pending. Staging never writes, never auto-saves and never opens the drawer;
  Save remains the only write.
- **Add a spot / New panel** - a panel the app renders from its manifest
  (a manifest-only panel with no `component` elements) offers **Add a spot**:
  pick an element kind, a static slot (surface-compatible group, literal
  `variant`, optional `style`/`size`), and a position; the prepared edit
  appends the element. When the element is a **button**, the form also offers
  a label and an **action** dropdown filled from the selected app's
  `consumer-registry.json` `actions`; the prepared element carries `text` and
  `action`. An app with no actions says "This app registers no actions" and
  cannot create a button. **New panel** creates a manifest-only standard
  panel: id/label, a trigger from a free bar slot or a new static bar slot
  created in the same edit, and standard elements (including a button with a
  label and action). The panel's open flag is derived (`<panelId>Open`), so
  bar v0.9.0's generic host renders and opens it without app code. A bespoke panel (any `component` element) and an app that draws its
  own panels say the honest line instead of offering a flow that does nothing:
  "This panel is drawn by the app; adding a spot is an app change." The
  prepared edit writes the authored `icon-consumer.yaml` plus the generated
  `icon-consumer.json` (regenerated with the same platform reader) and merges
  the host open flag into `consumer-registry.json` when the app ships those
  files; it never commits or tags. Apply to desktop (temporary) sits next to
  Prepare in all three flows: it re-reads the edited YAML with
  `readConsumerManifest`, refuses with the named `lintConsumerManifest` and
  `lintConsumerNames` issues (including a button action the app did not
  register), writes the validated JSON to the runtime projection, and restarts
  the bar with `systemctl --user restart dotfiles-ags-bar`. A non-bar app
  applies on next launch; a failed restart is reported and the written file
  stays for the next bar start. The button rule in plain language: "Buttons
  need an action registered by the app; the bench offers the app's actions."
- **Manifest** - the selected consumer's authored `icon-consumer.yaml`, exactly
  the shape the app and the engine read. It is not a second declaration.
- **Manifest source** - the engine projection at `<spine>/icon-consumers/
  <id>.yaml` is preferred; when it is absent (or a projection is stale) the
  installed app tag `<spine>/apps/<dir>/<tag>/icon-consumer.yaml` is the
  fallback. `lib/workbench/manifests.ts` reads both through the platform
  contract (`readConsumerManifest` / `readConsumerRegistry`), ignores the
  projection's derived `groups`/`surfaces`, lints the corpus with
  `lintConsumerManifest` and every code name with `lintConsumerNames`, and
  reports malformed files/registries as notices. The live
  `$XDG_STATE_HOME/ags/bar-layout.json` is still read for the current state and
  selection, never for structure.
- **What can I do?** - an always-available toolbar button opens a short panel:
  browse the icon library and edit an icon's colors or art (Library); make a
  surface draw a different style (open an icon, pick a style, then use it on
  that surface); see where an icon is used (Consumers); change an existing
  spot's icon, style or art (open the spot in Consumers, then assign a group
  or use the style and Edit this icon actions there); add a spot or a panel where the app draws
  them from its icon file (Consumers, then Add a spot or New panel), choosing
  one of the app's registered actions for a button. Prepare
  writes the app's icon file; Apply to desktop (temporary) shows the edit now
  and restarts the bar. Provisioning reverts an applied projection; the
  authored manifest is what makes it permanent.
- **The boundary** - you can always change the icon inside an existing spot.
  Where a panel is rendered from the app's icon file, you can also add a spot
  or a new panel; a panel drawn by the app still needs an app change, and the
  honest line is shown where the action would be, not as a banner. When no app
  manifests are found the bench says "No app manifests found. Run provisioning,
  then reopen."
- **Drawing manager** - the v0.15 behavior is kept: `COLOR_*` pins a palette
  role, `OPACITY_*` takes 0..1, every row names its origin
  (group default / variant pin / staged), the preview is the save-truth bytes,
  and **add placeholder** inserts a `COLOR_*` token at one shape or the whole
  art, or an `OPACITY_*` token into `fill-opacity`, `stroke-opacity` or
  `opacity` (itr v0.6.0). `COLOR_FOREGROUND` (and `COLOR_JOIN`) is surface-owned
  and read-only - its ink is baked per surface by the skin, so it is never
  offered as a role pin. Import/staging/save are the existing engine paths.
- **Style colors (REQ-029/REQ-030)** - the live Color and Opacity tabs apply
  immediately at an in-window **Apply to** scope: **This drawing** (default) or
  **All drawings in the `<style>` style (N)**. Clicking a palette role or
  **Automatic surface ink** applies it at once through the same engine path (no
  Apply button); clicking the already-current color is a quiet no-op. Valid
  opacity values (0 to 1) apply live as you type or on Enter, and changing the
  opacity attribute applies the current valid value; intermediate or invalid
  text stays inline without applying or toast spam, and the entry keeps focus
  and caret. After an apply the status line shows the before → after
  transition (e.g. `Shape 2: inverse_primary → accent`,
  `Shape 2: fill-opacity 0.5 → 0.25`, or
  `badge style (4 drawings) · Background: surface_container_high → inverse_primary · new drawings in this style follow automatically.`)
  in human labels, with an inline **Revert** button that restores the exact
  pre-apply staging snapshot (no leftover pins or template rewrites) and
  reports `Reverted: Shape 2 back to inverse_primary`; hover is
  geometry-neutral (the palette buttons only change border color, never the
  status text), and the status/error lines keep a fixed height so text changes
  cannot reflow the pane; errors remain inline and via toast. Style apply canonicalizes one hidden token across the style
  (preferring the corresponding shape's shared token), normalizes drawings that
  disagree through the existing placeholder rewrite path (no SVG write for
  drawings already on the token), removes dead variant pins, and writes one
  `style_mappings[<style>]` rule (or drops it when it repeats the inherited
  group/default value). A drawing that cannot be normalized fails loudly with
  nothing staged. Re-applying a different color to a style-mapped part edits
  only the rule (zero SVG writes); variant pins still win as per-state
  exceptions. Drawing-scope edits (**This drawing**, single shape or **Select
  whole drawing**, color or opacity) supersede only that row's pending variant
  pin: staged and on-disk style rules and group pins are separate layers and
  stay intact, so the **Defined for the `<style>` style** card and the
  `stylePin` save step survive, the variant override wins only for that
  drawing, and other drawings keep following the style rule. A **Defined for
  the `<style>` style** section lists the rules as human summaries
  (`Background · surface_container_high`, `opacity 0.5`) with Change/Remove
  actions regardless of the selected drawing or apply scope; **Remove** undoes
  that style apply for the rule (restoring the affected shapes'
  prior paint/placeholder and deleted variant pins, so the drawing returns to
  its previous color instead of turning colorless; later unrelated staged edits
  and a later variant override survive; repeated apply-change keeps the
  original pre-rule record). A style rule loaded from disk/saved earlier has
  no in-session undo record: Remove falls back safely when the token has a lower
  mapping and otherwise refuses with an inline error rather than corrupting the
  drawing. No `{{TOKEN}}` names appear in the UI or toasts.
  Precedence is
  `defaults < group color_mappings < style_mappings[style] < variant`.
- **Corpus** - the groups, styles, state tables and art are the authoring
  checkout's real `icons.yaml`, not a mockup subset. Structure (`surface`,
  `serves`, `styles`, `surface_styles`, `bar_mappings.states`, each row's
  `state`/`style`/`template`/`output`) is read by `lib/workbench/manifest-read.ts`;
  art bodies, merged `color_mappings` and the palette come from the pinned itr
  `mapping show`, so the GUI never parses or renders a template itself. The
  structure is loaded from the manifest before the show answers (a call site
  never says "no group" just because the subprocess is still in flight), and
  the show is cached in memory and under `$XDG_CACHE_HOME/ags-icme` so a
  re-open paints from the last good payload instead of waiting ~0.8 s for
  `itr mapping show`. A style resolves per surface (`surface_styles`, else the
  first declared style), and a call site whose group is missing - or whose
  surface the group does not serve - says so instead of painting a blank.
- **Manager pane** (the selected icon, 300px content) - title, ink line
  (swatch + sentence, role name secondary), group-scoped variant tiles (the
  live state's variant is ringed; the grid is filtered to the SELECTED style's
  state rows, so the style axis selects the set and never mixes
  `default`/`bold`/`rounded`). Clicking a state tile opens that state's drawing
  with the same group, style and surface (and the same spot context when opened
  from **Edit this icon**); it never re-points a state, and the fixed read-only
  state map stays put. The per-variant placeholder editor has a scope selector
  per token: **This drawing** stages the existing variant pin, **All states in
  this style** stages one persisted `style_mappings[<style>]` pin (REQ-029),
  and **Whole group** stages a group-scope `itr mapping set` (no `--variant`)
  so every style and state inherits it. Switching scope keeps the typed value;
  the preview is the save-truth bytes (a whole-group pin sits under a style/row
  pin, exactly as it does on disk) and the origin reads **group pin (staged)**
  or **style pin (staged)**. Choosing **(computed - no pin)** is the unpin: at
  the chosen scope Save runs `itr mapping unset` (one variant, the style rule,
  or the group map), a pin that only existed in staging is cancelled without a
  write, and the preview immediately renders the computed ink. `COLOR_*` pins a
  palette role, `OPACITY_*` takes 0..1, and the **add placeholder** action
  inserts a `COLOR_*` token at one shape or the whole art and pins it, or writes
  an `OPACITY_*` token to the chosen opacity attribute with a 0..1 value; the
  save plan rewrites the template first and then writes the mapping. The pane
  also keeps guarded delete and the import tile. Picking a style stages
  `surface_styles[<slot surface>] = style`; picking the style the surface
  already renders is a no-op, and `use default` stages `--unset` (absent entry =
  `styles[0]`).
- **Import** - reuse-or-create corpus search first (a hit means bind it in
  code), then drop/paste SVG. Art is parsed for real (shapes, literal colors,
  existing tokens), tokens are proposed family-typed, geometry-identical files
  become one template plus `OPACITY_*` params (the volume ladder idiom), a name
  stages the variant. A new category is name + surface + serves -> one staged
  row.
- **Changes drawer** - staged sentences plus the exact `icons.yaml` diff,
  opened by **review changes** as a capped bottom panel (roughly 30% of the
  window) with its own scroll. It is hidden by default, so the workbench body
  keeps the full height; Save opens it with the result. Save writes the
  authoring checkout, fires `icme.saved` and lets the runtime regenerate;
  Discard reverts. Corpus promotion (commit + tag + pin bump) stays a manual
  git step: the tool never writes a pin or a tag. Browsing never mutates the
  live desktop.
- **Fill and scroll** - the top bar, tabs, toolbar/help and footer are fixed.
  The library tree (left) and the inspector/drawing manager (right) each fill
  the body and scroll independently; a long inspector never clips at the top
  of the pane. The right pane keeps its vertical scroll position across
  in-place rebuilds and in-icon navigation (clicking a drawing cell or shape,
  changing state/style, palette color or live opacity, default/category
  overrides, the + Style form, tab/scope switches, style Change/Remove) and
  resets to the top only when switching to a different icon, a place or the
  New icon wizard.
- **Save verbs** (D5: Python owns YAML, itr v0.4.0; surface styles itr v0.5.0;
  opacity placeholders itr v0.6.0; computed unpin itr v0.6.1; style mappings
  itr v0.7.5) - every staged row is one pinned CLI verb:
  a new style or a newly selected style axis entry -> `itr manifest add-style`;
  a surface style pick -> `itr manifest set-surface-style` (`--style`, or
  `--unset` for the default); a style-art or imported row -> the template file
  plus `itr manifest add-variant` (`--state`, `--style`, `--mapping`); a new
  category -> `itr manifest add-group` followed by `add-variant` per loaded
  state; a delete -> `itr manifest delete-variant`; a placeholder pin stays
  `itr mapping set`, and the computed choice (BUG-007) -> `itr mapping unset`
  (with `--variant` for one drawing, `--style` for the style rule, without
  either for the group map); inserting a
  placeholder into existing art -> `itr template set-placeholder` per chosen
  shape, before the pin. A `COLOR_*`
  insertion keeps the inferred `fill`/`stroke` write; an `OPACITY_*` insertion
  passes `--attr fill-opacity|stroke-opacity|opacity` and `--name OPACITY_*`
  (itr v0.6.0), so no paint value is ever written into an opacity attribute.
  The plan is ordered groups -> styles
  -> surface styles -> variant rows -> deletes -> template files -> placeholder
  rewrites -> pins -> pin unsets: the verbs that can refuse run before any template byte is
  overwritten, every intermediate file is a valid manifest (a bare category is
  the documented step before its first row, and a surface never selects a
  style before `add-style` declares it). A refused verb leaves the file
  byte-identical, keeps staging intact, reports which steps already landed and
  its guard text (for example the mapped-variant delete refusal) reaches the
  drawer verbatim.
- **Save safety** (REQ-017) - the whole plan is preflighted before the first
  write: names must match the corpus grammar `^[a-z0-9][a-z0-9-]*$`, template
  paths must stay under the template root, duplicate variants/cells are
  refused, and a template shared by more than one row is copy-on-written only
  where a repoint is expressible. Template writes are atomic (`replace_contents`
  + a `<file>.bak` of the previous bytes), the save refuses when `icons.yaml`
  or a template changed on disk since load (Reload restarts the session), and
  a repo-checkout save mirrors the changed `icons.yaml`/templates to the
  installed spine after the repo write (best-effort, reported); a spine-only
  save warns that bootstrap rsyncs `delete: true` over it and never writes a
  checkout. The target route is the pure `lib/workbench/save-route.ts`.
  `bar-layout.json` is monitored with a debounce plus a manual Refresh layout
  action.

`lib/workbench/` is pure (node-testable): `layout.ts` (the slot address/types),
`descriptor.ts` (the emitted artifact reader + slot derivation),
`manifests.ts` (the platform manifest/registry loader, lint, categories,
library and consumer/panel/slot views, the prepared slot edit, the static
spot/panel preparation, the add-spot eligibility rule, and JSON/registry
regeneration through the platform reader), `yaml.ts` (the small block/flow
YAML reader+writer), `manifest-read.ts` (the
schema_major 2 row reader: surface, serves, styles, surface_styles, state
table, per-row state/style), `corpus.ts` (the corpus model built from those
rows plus the CLI's art table),
`manifest-verbs.ts` (pure argv builders for `itr manifest ...` and
`itr template set-placeholder`), `apply.ts` (the pure live-apply validation,
projection JSON and restart decision),
`art.ts`
(surface contract, token-role fallbacks, the dashed empty placeholder),
`serialize.ts` (import normalisation/parsing), `import.ts` (the token/ladder
proposal), `show-cache.ts` (the mtime-keyed show cache key + in-memory TTL
cache) and `engine.ts` (staging, manager models, the typed save plan).
`lib/requests.ts` is the pure `ags request` mapping. `ui/workbench/` is the GTK
view plus the GJS save/apply executors and the XDG disk cache.

The executable acceptance contract is the thirty-one-fixture suite adapted from
the validated mockup:

```sh
node tests/workbench-fixtures.mjs   # syntax, paint, scope, swap, surface,
                                    # import, save, byteidentity, corpus,
                                    # placeholder, state-scope, immediate-apply,
                                    # revert-apply, style-remove-undo,
                                    # drawing-scope-style-pins, library,
                                    # library-drawing, consumers, slot-assign,
                                    # manifest-honest, projection-fallback,
                                    # new-panel, add-spot, regenerate-json,
                                    # opacity-placeholder, bespoke-refusal - 31/31
node tests/workbench.mjs            # engine + corpus-reader unit suite
node tests/consumers.mjs            # manifest loader/lint/library/usage/assign
node tests/apply.mjs                # live apply: validation, projection write,
                                    # bar restart, next-launch and notes
```

Both run inside `make test`. The engine fixtures still run against byte
snapshots of the authoring checkout (`tests/fixtures/corpus/`: the v1.1.0
row-set plus the v1.2.0 live corpus `icons-v1.2.0.yaml`, 23 groups / 132 rows,
and the template files for the exercised groups), so they are hermetic and
still the real corpus; `ICME_CORPUS_MANIFEST=<live icons.yaml> node
tests/workbench.mjs` parses the live checkout and asserts it agrees with the
v1.2.0 snapshot. The `corpus` fixture is the regression: `network` must survive
the v1.2.0 reader and a missing art table, and the slot must paint once the
show lands.

The REQ-019 fixtures use the real v1.5.0 family corpus
(`tests/fixtures/library/icons.yaml` + `categories.yaml`), the bar/app
manifests (`tests/fixtures/manifests/`, 17 slots / 10 panels, registries, and
a projection copy with derived `groups`/`surfaces`). `library` pins the eight
categories, one entry per group, wifi bare/badge and the used-by references;
`library-drawing` pins the style tabs, the surface-owned foreground and the
placeholder origin; `consumers` pins consumer -> panels -> slots (bar strip 17,
10 panels, capture scripts as read-only); `slot-assign` proves the prepared
edit changes only the slot's group, refuses a group that does not serve the
surface and never adds slots/panels; `manifest-honest` pins the registry
notice, the absence of an engine creation API and the malformed-projection
fallback; `projection-fallback` proves the projection wins, derived fields are
ignored and the installed tag supplies unprojected apps. `new-panel` proves a
manifest-only panel plus a new static bar slot, its derived `<panelId>Open`
flag, the merged registry and the regenerated JSON; `add-spot` proves a static
spot inserted at a position with no slot/panel added; `regenerate-json` proves
the YAML -> JSON path is deterministic and preserves the literal `Off` (the
PyYAML 1.1 trap); `opacity-placeholder` proves the `OPACITY_*` insertion uses
the itr v0.6.0 `--attr` argv through the fake writer; `bespoke-refusal` proves
bespoke and app-drawn panels show the honest line and no dead flow is offered.
`tests/consumers.mjs` pins the
loader's malformed/duplicate edges, projection precedence, categories,
library and usage models, the registry lint and the assignment rules.
`tests/apply.mjs` drives the live apply with a fake fs/exec: the projection
JSON (no derived fields), the named validation refusal (nothing written), the
one `systemctl --user restart dotfiles-ags-bar` command, the restart-failure
warning that leaves the file, the non-bar next-launch path and the boundary
notes. The
fixture file's header records the two honest adaptations: the mockup was a
browser page (so `syntax` is module-load + ASCII-chrome audit and compile is
`make typecheck`/`make bundle`), and GTK widget pixels are not measurable from
node (so `paint` pins the icon sizes and every slot's save-truth bytes, while
the GTK view renders them).

## Legacy editing flow (shell library)

The three-pane mapping/template editor is no longer the window body; its
modules stay as the shell library for the follow-up template-surgery slice.
Picks never write to disk. They accumulate in a pending set (keyed by group,
variant-or-null, placeholder) with a live YAML diff sourced from
`itr mapping set --dry-run --diff`. **Save mappings** applies each edit
through `itr mapping set` / `set-default`, publishes `icme.saved`, and reloads;
a failed save keeps the pending edits. **Revert** discards them. Saving is
blocked when `icons.yaml` or `defaults.yaml` changed on disk since load — reload
first.

Scopes: *Whole group* writes `<group>.color_mappings` (default),
*This variant only* adds a `variants[].color_mappings` override, *All icons*
retargets `defaults.yaml` and names the groups shadowing the placeholder.

## Token families (preview substitution)

`lib/substitute.ts` is the display-only mirror of itr v0.3.2's
`PlaceholderSubstitutionService`. The family comes from the placeholder name
(schema_major 2):

| Placeholder | Family | Mapping value | Rendered |
| --- | --- | --- | --- |
| `{{COLOR_ACCENT}}` | color | palette role (or `#rrggbb`) | the role's hex |
| `{{OPACITY_BAR_1}}` | opacity | numeric literal `0..1` | the literal, verbatim |
| `{{FG}}` | other | role or `#rrggbb` | the v1 behaviour |

A `COLOR_*` pin's role choices come from the live skin palette the Theme
provider hands the workbench, never a curated subset: every skin role is
listed, sorted, with **Computed - no pin** first. The row's current pin is
always present; when the skin does not resolve it (or a role is declared by the
corpus `vocabulary.json` but missing from the skin) the option stays in the
dropdown marked `not in skin palette`, because selecting it would render
`icme-unresolved`. A literal hex is never offered as a role.

An `OPACITY_*` value must match itr's grammar
(`^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$`) and stay within `0..1`;
the authored spelling is emitted unchanged (`0.50` stays `0.50`). An unquoted
YAML numeric scalar is normalized to its text form by itr's config loader
(`0.50` arrives as `0.5`). A valid opacity never consults the palette.

`substitute(svg, mappings, palette, mode)` has three modes:

- `preview` (default, the UI): an unresolvable or invalid placeholder renders
  `url(#icme-unresolved)`; the preview never raises.
- `safe` (itr's default): missing mapping, missing scheme key and invalid
  opacity raise `MissingMappingError`, `ColorSchemeKeyNotFoundError` and
  `InvalidOpacityValueError` with itr's exact messages.
- `unsafe` (itr's `--unsafe`): every unresolvable or invalid token is left
  verbatim, so an out-of-range opacity is never emitted.

`tests/fixtures/substitution.json` pins both implementations
(`make test` runs `tests/contract.mjs` against it); the Python agreement test
lives in itr's `tests/unit/domain/test_substitution_agreement.py`. Any
substitution change lands in both repos plus the fixture.

## Local development

The program tuple is `ags-platform` `v1.9.2` (Generations v3 Appearance
consumer with the required `surface.window` role, the desktop descriptor types
with the full panel inventory, the consumer-manifest contract:
`readConsumerManifest`, `readConsumerRegistry`, `lintConsumerManifest`,
`lintConsumerNames`, and the optional slot `spot` that groups runtime modes of
one visual place, plus the runtime projection loader:
`runtimeConsumerManifestPath`, `loadRuntimeConsumerManifest`) / `contracts`
`v0.14.0` (generation + appearance token vocabulary plus the host-defaults,
format-aware-consumer and window-role vocabulary) / `dotfiles-assets`. Those
tags are local-only in this run; the local gates use a gitignored symlink under
`.dev/`.

```sh
ln -s ../../../ags-platform .dev/ags-platform/v1.9.2   # or use AGS_PLATFORM_DEV
make test          # pure unit tests (Node only)
make conformance   # manifest + handler + template gate
make drift         # shared event client <-> contracts drift gate
make typecheck     # LOCAL desktop stack: ags + GIR declarations
make bundle        # LOCAL: `ags bundle app.tsx build/ags-icme.js`
make live-window   # LOCAL: live window registration + request smoke
make gates         # all of the above
```

`make test`, `make conformance` and `make drift` are the stock-runner gates.
Typecheck is local and authoritative; CI deliberately has no self-hosted job
(AD-19/AD-23). `make live-window` is the local live-path check: it reuses or
starts the real instance and asserts the window name is registered, `ags
request show` answers `ok` in under 1 s, and the log has no registration,
GLib-source or promise-rejection failures. The fixture gate cannot see a
layer-shell window, so this is the complement to `make gates`.

Run the app from this checkout:

```sh
DOTFILES_DEV_INPUTS_ROOT=/path/to/dotfiles-assets ags run -d .
```

## Repo layout

```text
app.tsx                     AGS entry point (instance icon-color-mapping-editor)
app.manifest.json           identity tuple
style.css                   icme-* classes (token-bound chrome)
lib/model.ts                pure selection/pending model (node-tested)
lib/svg.ts                  template parsing + preview painting (pure)
lib/templates.ts            template edit model (pure)
lib/diff.ts                 YAML diff rendering (pure)
lib/substitute.ts           family-typed {{PLACEHOLDER}} substitution (pure)
lib/targets.ts              pure installed/repo target paths + saved-choice model (node-tested)
lib/workbench/layout.ts     slot address/types + icon sizes
lib/workbench/descriptor.ts bar-layout.json reader + slot derivation
lib/workbench/manifests.ts  manifest/registry loader, library + usage views (pure)
lib/workbench/yaml.ts       small YAML reader/writer for manifests/categories
lib/workbench/manifest-read.ts  icons.yaml row reader (surface/styles/states)
lib/workbench/corpus.ts     corpus model: rows + art -> resolved groups
lib/workbench/manifest-verbs.ts pure `itr manifest ...` argv builders
lib/workbench/save-route.ts pure repo-mirror vs spine-warning save route
lib/workbench/art.ts        surface contract, palette-derived token roles, empty placeholder
lib/workbench/vocabulary.ts declared role vocabulary reader (pure)
lib/workbench/serialize.ts  import SVG normalisation/parsing + signatures
lib/workbench/import.ts     family-typed token proposal + ladder detection
lib/workbench/engine.ts     staging, manager models, typed save plan (pure)
lib/inputs.ts               target detection + input resolution (GJS)
lib/itr.ts                  typed `itr mapping`/`manifest` CLI wrapper (GJS)
lib/icme-saved.ts           pure `icme.saved` emit shape (generated binding)
lib/icme-saved-gio.ts       hub `Emit` transport (GJS)
lib/generated/contract.ts   VENDORED generated event contract (pinned)
ui/                         EditorWindow + the workbench view
ui/workbench/               library/consumers tree, inspectors, drawing manager,
                            drawer, save executor
tests/                      pure library suites, publisher smoke, drift,
                            manifest/handler/template conformance
tickets/                    LIFECYCLE, INDEX, _template, this repo's tickets
scripts/worktree-guard.sh
templates/ags-app/          frozen copyable template for the next app repo
.github/workflows/ci.yml    stock-runner CI (make ci)
```

## Creating the next app repo

Copy `templates/ags-app/` to the new repo root, fill the placeholders declared
in `templates/ags-app/template.json`, then run `make test` and
`make conformance`. No generator is required. Keep the template frozen per
release (AD-33).

## Consumer surfaces

`dotfiles-v3` owns the app list; `dotfiles-provision` installs the tag and
links `config/ags-icme`; `dotfiles-assets` owns the keybind described as
**Open icon color mapping editor** (SUPER+I) and the
`icon-color-mapping-editor` launcher. This repo does not provision or edit
those repos; it proves only the app-side contract.

The app-side half of the one-press toggle is here: `app.tsx` composes the one
`requestHandler` slot, routes `appearance-refresh` to the platform helper and
routes `toggle`/`show` to `lib/requests.ts`, which **presents/focuses** the one
window (never hides it). The launcher probes `ags request toggle` first, so a
second press during a cold start can no longer close the window it just
opened; Escape still hides. A reply is flushed on the next loop turn so a
request that lands while GTK is still mapping the window cannot leave the
caller waiting.

## Known divergence

Python `\w` matches Unicode word characters while the TypeScript `/\w/` is
ASCII-only. Placeholder names are `COLOR_*`/`OPACITY_*` ASCII by vocabulary
convention, so the substitution contract holds for all real inputs.

The preview mode renders the unresolved marker where itr's safe mode raises
(and where itr's unsafe mode leaves the token verbatim). That display-only
difference is pinned by the fixture's `expected` / `python_error` /
`unsafe_expected` fields; `safe` and `unsafe` mode reproduce itr byte for byte.

