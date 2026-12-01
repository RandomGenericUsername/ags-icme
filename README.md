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

A fresh session prefers the repo target when one is detectable; otherwise it
uses the installed spine. Detection order is `DOTFILES_DEV_INPUTS_ROOT`,
`ICME_REPO_ROOT` (backward compatibility), a working-directory ancestor walk,
the sibling `dotfiles-assets`, then the sibling legacy `dotfiles-v3`.
`ICME_TEMPLATE_ROOT` and `ICME_ICONS_YAML` override the repo target only —
installed always points at the real spine. The color scheme itself is never a
path input: ITR resolves it from its own settings and the editor reads roles
from the platform Theme provider. The editor never touches `generated/` or runs
`itr render`; rendered icons refresh on the next wallpaper/theme run as usual.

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

The window body is the workbench (REQ-149, `dotfiles-v3` slice 4b): one icon
inventory, one manager pane, one footer. REQ-016 replaced the WYSIWYG desktop
mirror with an inventory/hierarchy - re-drawing the desktop was more effort
than the tool is worth.

- **Inventory** - the left pane is a tree of CONSUMERS -> declaration
  categories -> resolved corpus groups -> live icon slots -> nested panels ->
  their icons, plus an `Unassigned` root. Provisioning writes one
  `<spine>/icon-consumers/<consumer>.yaml` per consumer; `lib/workbench/
  consumers.ts` parses single declarations and list documents through the
  platform's `readIconConsumerDeclaration`/`readIconConsumerList`, names a
  malformed file or duplicate id in a notice, and skips it. `lib/workbench/
  inventory.ts` builds the tree from those declarations and the warm corpus,
  then refines the bar subtree with `ags-bar` v0.7.0's
  `$XDG_STATE_HOME/ags/bar-layout.json`: every panel nests directly under the
  emitted slot id its `trigger.nodeId` names (the trigger ids are the slot ids
  now; there is no alias table), and each live row shows its current
  state/selected art. A declared group the descriptor does not model (the
  media/tray/app-icons/power-mode/brightness rows) stays visible as a
  `declared by bar, not modeled by the live descriptor` row with its corpus
  variants. A declaration that names a group the corpus lacks is a named error
  node; the consumer is never hidden. A missing/unreadable descriptor still
  leaves the declared consumers, the missing notice and `Unassigned`.
- **Unassigned + wiring** - every corpus group no declaration and no descriptor
  slot references is listed once under `Unassigned`, with the count visible.
  Selecting one (or opening a live slot whose group has no consumer) shows the
  read-only "Wire a consumer" panel: the exact declaration YAML entry and the
  `iconByStateKey`/`iconByVariant` call-site pattern. The snippet is copyable
  information; the bench never writes into an app repo and saves only the
  corpus.
- **Slots** - every icon call site is `(group, surface, state-key)`, derived
  from the bar's emitted descriptor (`slotsFromBarLayout`); there is no
  per-slot registry and no declared demo layout.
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
  (swatch + sentence, role name secondary), group-scoped variant tiles (inspection only: the live
  state's variant is ringed and a tile click never re-points a state; the grid
  is filtered to the SELECTED style's state rows, so the style axis selects the
  set and never mixes `default`/`bold`/`rounded`), the fixed read-only state
  map, the style axis (`+ style` is name-only, then one SVG per state; unloaded
  states show a dashed placeholder; there are no parameter knobs), the
  per-variant placeholder editor (`COLOR_*` pins a
  palette role, `OPACITY_*` takes 0..1, preview is the save-truth bytes) plus
  the **add placeholder** action (insert a `COLOR_*` token at one shape or the
  whole art, then pin it; the save plan rewrites the template first and then
  writes the mapping), guarded delete, and the import tile. Picking a style
  stages `surface_styles[<slot surface>] = style`; picking the style the
  surface already renders is a no-op, and `use default` stages `--unset`
  (absent entry = `styles[0]`).
- **Import** - reuse-or-create corpus search first (a hit means bind it in
  code), then drop/paste SVG. Art is parsed for real (shapes, literal colors,
  existing tokens), tokens are proposed family-typed, geometry-identical files
  become one template plus `OPACITY_*` params (the volume ladder idiom), a name
  stages the variant. A new category is name + surface + serves -> one staged
  row.
- **Changes drawer** - staged sentences plus the exact `icons.yaml` diff.
  Save writes the authoring checkout, fires `icme.saved` and lets the runtime
  regenerate; Discard reverts. Corpus promotion (commit + tag + pin bump)
  stays a manual git step: the tool never writes a pin or a tag. Browsing
  never mutates the live desktop.
- **Save verbs** (D5: Python owns YAML, itr v0.4.0; surface styles itr v0.5.0) -
  every staged row is one pinned CLI verb: a new style or a newly selected style
  axis entry -> `itr manifest add-style`; a surface style pick ->
  `itr manifest set-surface-style` (`--style`, or `--unset` for the default);
  a style-art or imported row -> the template file plus
  `itr manifest add-variant` (`--state`, `--style`, `--mapping`); a new
  category -> `itr manifest add-group` followed by `add-variant` per loaded
  state; a delete -> `itr manifest delete-variant`; a placeholder pin stays
  `itr mapping set`; inserting a placeholder into existing art ->
  `itr template set-placeholder` per chosen shape, before the pin. OPACITY_*
  insertion is a documented blocking gap: itr v0.5.0 has no verb for
  `fill-opacity`/`stroke-opacity`, so the action refuses and names the gap
  instead of writing a wrong paint value. The plan is ordered groups -> styles
  -> surface styles -> variant rows -> deletes -> template files -> placeholder
  rewrites -> pins: the verbs that can refuse run before any template byte is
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
  save warns that bootstrap rsyncs `delete: true` over it. `bar-layout.json`
  is monitored with a debounce plus a manual Refresh layout action.

`lib/workbench/` is pure (node-testable): `layout.ts` (the slot address/types),
`descriptor.ts` (the emitted artifact reader + slot derivation),
`inventory.ts` (the consumer -> icon -> panel tree, counts and honest
unsupported reasons), `manifest-read.ts` (the schema_major 2 row reader: surface, serves,
styles, surface_styles, state table, per-row state/style), `corpus.ts` (the
corpus model built from those rows plus the CLI's art table),
`manifest-verbs.ts` (pure argv builders for `itr manifest ...`), `art.ts`
(surface contract, token-role fallbacks, the dashed empty placeholder),
`serialize.ts` (import normalisation/parsing), `import.ts` (the token/ladder
proposal), `show-cache.ts` (the mtime-keyed show cache key + in-memory TTL
cache) and `engine.ts` (staging, manager models, the typed save plan).
`lib/requests.ts` is the pure `ags request` mapping. `ui/workbench/` is the GTK
view plus the GJS write executor and the XDG disk cache.

The executable acceptance contract is the sixteen-fixture suite adapted from
the validated mockup:

```sh
node tests/workbench-fixtures.mjs   # syntax, paint, scope, swap, surface,
                                    # import, save, byteidentity, corpus,
                                    # placeholder, inventory, inventory-manager,
                                    # inventory-panels, inventory-honest,
                                    # consumers, triggers - 16/16
node tests/workbench.mjs            # engine + corpus-reader unit suite
node tests/consumers.mjs            # declaration loader/lint/wiring-hint suite
```

Both run inside `make test`. The suite runs against byte snapshots of the
authoring checkout (`tests/fixtures/corpus/`: the v1.1.0 row-set plus the
v1.2.0 live corpus `icons-v1.2.0.yaml`, 23 groups / 132 rows, and the template
files for the exercised groups), so it is hermetic and still the real corpus;
`ICME_CORPUS_MANIFEST=<live icons.yaml> node tests/workbench.mjs` parses the
live checkout and asserts it agrees with the v1.2.0 snapshot. The `corpus`
fixture is the regression: `network` must survive the v1.2.0 reader and a
missing art table, and the slot must paint once the show lands. The `inventory`
fixture builds `tests/fixtures/bar-layout-panels.json` (the recorded
v0.6.43 panel shape with the v0.7.0 identity trigger ids): Bar first, every
panel once under the control its trigger names (the Bluetooth bar icon ->
Bluetooth popup -> its icons, Settings -> Wi-Fi page), counts per
consumer/panel/group, and only descriptor-deployed groups. `inventory-manager`
proves a tree icon opens the same group-scoped manager, `inventory-panels` pins
expander order/counts, and `inventory-honest` pins the unsupported
media/tray/recording rows, the unresolved-trigger reason, the missing/invalid
notice and the v1 legacy panel. The `consumers` fixture uses
`tests/fixtures/icon-consumers/` (bar generated shape, notifications, capture,
clipboard solid override, wallpaper-selector, wlogout): six consumers once,
declaration-ordered categories, 17 resolved bar groups, the declared-but-not-
modeled rows, two Unassigned groups (email-client, wallpaper-selector), and a
missing-group error node. `triggers` proves the six bar triggers nest natively
and an unmatched trigger is an honest unsupported node.
`tests/consumers.mjs` pins the loader's absent-directory, malformed-file,
duplicate-id and list-document edges plus the wiring-hint content. The fixture file's header
records the two honest adaptations: the mockup was a browser page (so `syntax`
is module-load + ASCII-chrome audit and compile is `make typecheck`/`make
bundle`), and GTK widget pixels are not measurable from node (so `paint` pins
the icon sizes and every slot's save-truth bytes, while the GTK view renders
them).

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

The program tuple is `ags-platform` `v1.8.1` (Generations v3 Appearance
consumer with the required `surface.window` role, the desktop descriptor types
with the full panel inventory, the media-controls/settings icon-registry
release, and the consumer icon-usage contract:
`readIconConsumerDeclaration`, `readIconConsumerList`, `lintIconConsumers`,
`iconConsumerCategorySurface`) / `contracts`
`v0.14.0` (generation + appearance token vocabulary plus the host-defaults,
format-aware-consumer and window-role vocabulary) / `dotfiles-assets`. Those
tags are local-only in this run; the local gates use a gitignored symlink under
`.dev/`.

```sh
ln -s ../../../ags-platform .dev/ags-platform/v1.8.1   # or use AGS_PLATFORM_DEV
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
lib/targets.ts              pure installed/repo target paths (node-tested)
lib/workbench/layout.ts     slot address/types + icon sizes
lib/workbench/descriptor.ts bar-layout.json reader + slot derivation
lib/workbench/consumers.ts  declaration reader/lint + wiring hint (pure)
lib/workbench/inventory.ts  consumers -> categories -> groups -> live tree
lib/workbench/manifest-read.ts  icons.yaml row reader (surface/styles/states)
lib/workbench/corpus.ts     corpus model: rows + art -> resolved groups
lib/workbench/manifest-verbs.ts pure `itr manifest ...` argv builders
lib/workbench/art.ts        surface contract, token roles, empty placeholder
lib/workbench/serialize.ts  import SVG normalisation/parsing + signatures
lib/workbench/import.ts     family-typed token proposal + ladder detection
lib/workbench/engine.ts     staging, manager models, typed save plan (pure)
lib/inputs.ts               target detection + input resolution (GJS)
lib/itr.ts                  typed `itr mapping`/`manifest` CLI wrapper (GJS)
lib/icme-saved.ts           pure `icme.saved` emit shape (generated binding)
lib/icme-saved-gio.ts       hub `Emit` transport (GJS)
lib/generated/contract.ts   VENDORED generated event contract (pinned)
ui/                         EditorWindow + the workbench view
ui/workbench/               inventory, manager, drawer, save executor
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

