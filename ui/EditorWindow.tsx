import { Astal, Gdk, Gtk } from "ags/gtk4";
import GLib from "gi://GLib?version=2.0";
import { createEffect, createState } from "ags";
import { theme } from "ags-platform/adapters/theme";
import type { Appearance } from "ags-platform/ports/appearance";
import type { AppearanceRefreshWorkResult } from "ags-platform/ports/appearance-refresh";
import {
  manifestRegister,
  mappingSet,
  mappingSetDefault,
  mappingShow,
  templateSetPlaceholder,
  type MappingShow,
} from "../lib/itr";
import {
  defaultsPathFor,
  mtimeOf,
  resolveInputs,
  resolveTargets,
  type EditTarget,
  type EditorInputs,
} from "../lib/inputs";
import { MemoryShowCache, showCacheKey } from "../lib/workbench/show-cache";
import { readCachedShow, writeCachedShow } from "./workbench/show-cache-gio";
import {
  paletteFingerprint,
  resolveTokenHex,
  type RoleMap,
} from "../lib/palette";
// The ONE shared event client (spine AD-5): the app-local `lib/event-bus*.ts`
// copies are gone. The editor publishes `icme.saved` through the generated
// binding; appearance changes arrive through the runtime
// `appearance-refresh <genHash>` command, not `wallpaper.state` (AD-27).
import { publishIcmeSaved } from "../lib/icme-saved-gio";
import type {
  PendingEdit,
  Scope,
  ShapeSelection,
  VocabularyPendingEdit,
} from "../lib/model";
import { resolveToken, upsertPending } from "../lib/model";
import { templatePendingKey, type ManifestPending, type TemplatePendingEdit } from "../lib/templates";
import { extractShapes } from "../lib/svg";
import { DiffPane } from "./DiffPane";
import { GroupTree } from "./GroupTree";
import { InputsPanel } from "./InputsPanel";
import { Preview } from "./Preview";
import { WorkbenchView } from "./workbench/Workbench";
import { ScopeSwitch } from "./ScopeSwitch";
import { SelectionPanel, type CurrentToken } from "./SelectionPanel";
import { TokenPicker } from "./TokenPicker";

/**
 * The manifest-instance convention: the window is `<instance>-window`, the
 * same spelling the provisioned launcher probes first. The source, CSS and
 * conformance gate all use this one constant so a lookup can never drift from
 * the registered name again.
 */
export const WINDOW_NAME = "icon-color-mapping-editor-window";

/**
 * The provider's current role map. `theme.palette()` fails closed when the
 * runtime artifact is missing/malformed; an empty map keeps the editor usable
 * (previews show the unresolved hatch) without falling back to a direct read.
 */
function providerRoles(): RoleMap {
  try {
    return theme.palette().roles;
  } catch {
    return {};
  }
}

// Shell window hosting the editor. Owns session state, pending edits, and the
// save pipeline. One centered overlay window on the given monitor (same
// layer-shell pattern as the capture dialog).
/**
 * Editor appearance refresher, registered by the one editor window and called
 * from the app-level `appearance-refresh` handler. It never clears the staging
 * maps, so pending edits and the current selection survive a refresh.
 */
let refreshPalette: (() => Promise<AppearanceRefreshWorkResult>) | null = null;

export function refreshEditorPalette(): Promise<AppearanceRefreshWorkResult> {
  return refreshPalette?.() ?? Promise.resolve({ status: "applied" });
}

export function EditorWindow(gdkmonitor: Gdk.Monitor, appearance: Appearance) {
  // Layout metrics are TSX-owned v2 tokens. The fallbacks keep the pre-v2
  // `1280x800` default so a missing appearance generation behaves as before;
  // the corrected assets manifest carries the same size. `peek()` supplies the
  // plain numbers the window props need.
  const rootWidth = appearance.value("layout.ags-icme.root-width", 1280);
  const rootHeight = appearance.value("layout.ags-icme.root-height", 800);

  const targets = resolveTargets();

  const [show, setShow] = createState<MappingShow | null>(null);
  const [loadError, setLoadError] = createState<string | null>(null);
  const [target, setTarget] = createState<EditTarget>(targets.defaultTarget);
  const [inputs, setInputs] = createState<EditorInputs>(
    resolveInputs(targets.defaultTarget, targets),
  );
  // The typed role map is the provider's, not a snapshot parsed from the
  // show. The platform adapter owns which artifact is current.
  const [palette, setPalette] = createState<RoleMap>(providerRoles());
  const [groupName, setGroupName] = createState("");
  const [activeVariant, setActiveVariant] = createState("");
  const [selection, setSelection] = createState<ShapeSelection | null>(null);
  const [scope, setScope] = createState<Scope>("group");
  const [pending, setPending] = createState<ReadonlyMap<string, PendingEdit>>(new Map());
  const [vocabPending, setVocabPending] = createState<
    ReadonlyMap<string, VocabularyPendingEdit>
  >(new Map());
  const [showGroup, setShowGroup] = createState(true);
  const [barBackground, setBarBackground] = createState(false);
  const [currentToken, setCurrentToken] = createState<CurrentToken | null>(null);
  const [saving, setSaving] = createState(false);
  const [saveError, setSaveError] = createState<string | null>(null);
  const [stale, setStale] = createState(false);
  const [inspectorMode, setInspectorMode] = createState<"mapping" | "template">("mapping");
  const [templatePending, setTemplatePending] = createState<
    ReadonlyMap<string, TemplatePendingEdit>
  >(new Map());
  const [newPlaceholders, setNewPlaceholders] = createState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const [manifestPendings, setManifestPendings] = createState<ReadonlyArray<ManifestPending>>(
    [],
  );
  const templateMtimes = new Map<string, number | null>();
  const showCache = new MemoryShowCache<MappingShow>();
  const showInflight = new Map<string, Promise<MappingShow>>();
  let loadedMtimes: { icons: number | null; defaults: number | null } = {
    icons: null,
    defaults: null,
  };

  function showKey(next: EditorInputs): string {
    return showCacheKey({
      iconsYaml: next.iconsYaml,
      templateRoot: next.templateRoot,
      iconsMtime: mtimeOf(next.iconsYaml),
      defaultsMtime: mtimeOf(defaultsPathFor(next.iconsYaml)),
    });
  }

  function snapshotMtimes(next: EditorInputs): void {
    loadedMtimes = {
      icons: mtimeOf(next.iconsYaml),
      defaults: mtimeOf(defaultsPathFor(next.iconsYaml)),
    };
  }

  async function refreshShow(force = false): Promise<void> {
    const next = inputs();
    const key = showKey(next);
    if (!force) {
      // A warm show is the same bytes: reuse it instead of spawning itr.
      const cached = showCache.get(key, Date.now()) ?? readCachedShow(key);
      if (cached !== null) {
        applyShow(cached, next);
        return;
      }
    }
    let pending = showInflight.get(key);
    if (pending === undefined) {
      pending = mappingShow({
        iconsYaml: next.iconsYaml,
        templateDir: next.templateRoot,
      }).finally(() => showInflight.delete(key));
      showInflight.set(key, pending);
    }
    const loaded = await pending;
    showCache.set(key, loaded, Date.now());
    writeCachedShow(key, loaded);
    applyShow(loaded, next);
  }

  function applyShow(loaded: MappingShow, next: EditorInputs): void {
    setShow(loaded);
    setLoadError(null);
    snapshotMtimes(next);
    const group = loaded.groups.find((g) => g.group === groupName()) ?? loaded.groups[0];
    if (group) {
      setGroupName(group.group);
      const view =
        group.variants.find((v) => v.variant === activeVariant()) ?? group.variants[0];
      if (view) setActiveVariant(view.variant);
    }
  }

  // Provider-palette baseline: the role/hex fingerprint, not a file path. An
  // unchanged palette is a no-op; an additive role change still counts.
  let paletteFp = paletteFingerprint(palette());
  let schemeRefreshing = false;

  function load(next: EditorInputs): void {
    setInputs(next);
    // Paint from the last good show immediately (disk cache across process
    // starts); the warm refresh below replaces it when the files changed.
    const key = showKey(next);
    const cached = showCache.get(key, Date.now()) ?? readCachedShow(key);
    setShow(cached);
    setLoadError(null);
    setSelection(null);
    setPending(new Map());
    setVocabPending(new Map());
    setTemplatePending(new Map());
    setNewPlaceholders(new Map());
    setManifestPendings([]);
    templateMtimes.clear();
    setSaveError(null);
    setStale(false);
    refreshShow(true).catch((error: unknown) => setLoadError(String(error)));
  }

  function totalPending(): number {
    return (
      pending().size +
      vocabPending().size +
      templatePending().size +
      newPlaceholders().size +
      manifestPendings().length
    );
  }

  function stageTemplate(edit: TemplatePendingEdit): void {
    const next = new Map(templatePending());
    next.set(templatePendingKey(edit.templatePath, edit.shapeId), edit);
    setTemplatePending(next);
    templateMtimes.set(edit.templatePath, mtimeOf(edit.templatePath));
  }

  function stageNewPlaceholder(name: string, token: string): void {
    const next = new Map(newPlaceholders());
    next.set(name, token);
    setNewPlaceholders(next);
  }

  function stageManifest(entry: ManifestPending): void {
    setManifestPendings([...manifestPendings(), entry]);
  }

  load(resolveInputs(targets.defaultTarget, targets));

  // Follow the provider palette on every invocation: the window's `map`
  // handler (below) re-reads the role map (the source of truth), so a
  // wallpaper switch made while the editor was hidden cannot leave stale
  // colors on the next SUPER+I toggle. No background polling. Pending edits
  // are preserved: only the palette accessor changes here.

  // Runtime appearance refresh (AD-27, Generations v3). The editor no longer
  // follows `wallpaper.state` for palette; that event is progress/status only.
  // The provider subscription below is the primary update path; this work keeps
  // the protocol's deferred contract for the runtime's direct trigger. v3 has
  // no `busy` status, so an in-flight show refresh is deferred by reason.
  async function refreshEditorPaletteNow(): Promise<AppearanceRefreshWorkResult> {
    if (saving()) return { status: "deferred", reason: "a save is in progress" };
    if (schemeRefreshing) {
      return { status: "deferred", reason: "a show refresh is in progress" };
    }
    try {
      const roles = providerRoles();
      const fp = paletteFingerprint(roles);
      if (fp === paletteFp) return { status: "applied" };
      paletteFp = fp;
      schemeRefreshing = true;
      setPalette(roles);
      await refreshShow();
      return { status: "applied" };
    } finally {
      schemeRefreshing = false;
    }
  }

  refreshPalette = refreshEditorPaletteNow;

  // Provider change notification: the adapter has already reloaded + applied
  // the composed CSS, so the chrome is current before this runs. Updating the
  // role map repaints every token swatch and preview without a shell-out or a
  // restart. The listener never touches the staging maps or the selection.
  theme.subscribe((next) => {
    paletteFp = paletteFingerprint(next.roles);
    setPalette(next.roles);
  });

  function pick(token: string): void {
    const sel = selection();
    // A bare shape has no placeholder to retarget; picks are inert until one
    // is assigned in the Shape Placeholder pane.
    if (!sel || sel.placeholder === null) return;
    if (scope() === "vocabulary") {
      const next = new Map(vocabPending());
      next.set(sel.placeholder, { placeholder: sel.placeholder, token });
      setVocabPending(next);
    } else {
      setPending(
        upsertPending(pending(), {
          group: groupName(),
          variant: scope() === "variant" ? sel.variantName : null,
          placeholder: sel.placeholder,
          token,
        }),
      );
    }
  }

  async function save(): Promise<void> {
    if (saving() || totalPending() === 0) return;
    setSaving(true);
    setSaveError(null);
    try {
      const next = inputs();
      const fresh = {
        icons: mtimeOf(next.iconsYaml),
        defaults: mtimeOf(defaultsPathFor(next.iconsYaml)),
      };
      if (
        fresh.icons !== loadedMtimes.icons ||
        fresh.defaults !== loadedMtimes.defaults
      ) {
        setStale(true);
        setSaveError(
          "icons.yaml or defaults.yaml changed on disk since load. Reload to continue.",
        );
        return;
      }
      // Stale template files block save (mtime guard, same as icons/defaults).
      for (const path of templateMtimes.keys()) {
        if (mtimeOf(path) !== templateMtimes.get(path)) {
          setStale(true);
          setSaveError(`A template file changed on disk since load: ${path}. Reload to continue.`);
          return;
        }
      }
      // 1. Template writes.
      for (const edit of templatePending().values()) {
        await templateSetPlaceholder(edit.templatePath, edit.shapeId, edit.newPlaceholder);
      }
      // 2. Vocabulary defaults for new placeholders.
      for (const [name, token] of newPlaceholders()) {
        await mappingSetDefault({
          defaultsYaml: defaultsPathFor(next.iconsYaml),
          manifestYaml: next.iconsYaml,
          placeholder: name,
          token,
        });
      }
      // 3. Manifest registration for brand-new files.
      for (const entry of manifestPendings()) {
        await manifestRegister({
          manifestYaml: entry.manifestPath,
          group: entry.group,
          variant: entry.variant,
          template: entry.template,
          output: entry.output,
        });
      }
      // 4. Mapping writes.
      for (const edit of pending().values()) {
        await mappingSet({
          iconsYaml: next.iconsYaml,
          group: edit.group,
          placeholder: edit.placeholder,
          token: edit.token,
          variant: edit.variant ?? undefined,
        });
      }
      for (const edit of vocabPending().values()) {
        await mappingSetDefault({
          defaultsYaml: defaultsPathFor(next.iconsYaml),
          manifestYaml: next.iconsYaml,
          placeholder: edit.placeholder,
          token: edit.token,
        });
      }
      setPending(new Map());
      setVocabPending(new Map());
      setTemplatePending(new Map());
      setNewPlaceholders(new Map());
      setManifestPendings([]);
      templateMtimes.clear();
      // Publish the domain event at the meaningful moment (save), not on
      // exit; the hub forwards it to consumers (Phase 5, 5-4).
      publishIcmeSaved(next.iconsYaml);
      // Never triggers a render: sources only, generated icons refresh on the
      // next wallpaper/theme run.
      await refreshShow();
    } catch (error: unknown) {
      // Pending state is retained so nothing is lost.
      setSaveError(String(error));
    } finally {
      setSaving(false);
    }
  }

  function selectShapeId(shapeId: string): void {
    const loaded = show();
    const group = loaded?.groups.find((g) => g.group === groupName());
    const view = group?.variants.find((v) => v.variant === activeVariant());
    if (!view) return;
    const shape = extractShapes(view.svg_body).find((s) => String(s.id) === shapeId);
    if (!shape) return;
    // Bare shapes (placeholder === null) are selectable — users assign them in
    // the Shape Placeholder sub-pane of the unified SelectionPanel.
    // Staged template edits win over the on-disk placeholder so a re-placed
    // shape immediately shows its new placeholder in the Color Mapping pane.
    const staged = templatePending().get(templatePendingKey(view.template_path, shape.id));
    setSelection({
      variantName: view.variant,
      shapeId,
      placeholder: staged?.newPlaceholder ?? shape.placeholder,
      literal: shape.literal ?? null,
      paintAttr: shape.paintAttr,
    });
  }

  // Current token follows on-disk mappings overlaid with pending edits.
  // Bare shapes (placeholder === null) always yield null.
  // Newly staged placeholders are resolved from newPlaceholders first.
  createEffect(() => {
    const loaded = show();
    const sel = selection();
    pending();
    vocabPending();
    newPlaceholders();
    const group = loaded?.groups.find((g) => g.group === groupName());
    const view = group?.variants.find((v) => v.variant === activeVariant());
    if (!loaded || !sel || !view || sel.variantName !== view.variant) {
      setCurrentToken(null);
      return;
    }
    // Bare shape — no color token can be resolved.
    if (sel.placeholder === null) {
      setCurrentToken(null);
      return;
    }
    // New placeholder staged this session: resolve from vocabulary defaults map.
    const newToken = newPlaceholders().get(sel.placeholder);
    if (newToken !== undefined) {
      setCurrentToken({ token: newToken, hex: resolveTokenHex(newToken, palette()) });
      return;
    }
    const token = resolveToken(
      view.mappings.map((entry) => ({
        placeholder: entry.placeholder,
        token: entry.token,
        origin: entry.origin,
      })),
      groupName(),
      view.variant,
      sel.placeholder,
      pending(),
      vocabPending(),
    );
    if (token === null) {
      setCurrentToken(null);
      return;
    }
    setCurrentToken({
      token,
      hex: resolveTokenHex(token, palette()),
    });
  });

  const status = new Gtk.Label({
    css_classes: ["icme-status"],
    wrap: true,
    max_width_chars: 40,
  });
  createEffect(() => {
    const error = loadError();
    if (error) {
      status.set_label(`Failed to load mappings: ${error}`);
      status.set_visible(true);
    } else if (!show()) {
      status.set_label("Loading mappings…");
      status.set_visible(true);
    } else {
      status.set_visible(false);
    }
  });


  // One screen, two overlays, one footer: the workbench IS the window body.
  // The legacy per-panel assembly above is retired with it; its modules stay
  // as the shell library for the follow-up template-surgery slice.
  let workbenchEscape: (() => boolean) | null = null;
  const workbenchRoot = WorkbenchView({
    palette,
    inputs,
    show,
    notice: () => loadError() ?? (show() ? null : "Loading mappings..."),
    onBusy: (busy: boolean) => setSaving(busy),
    onSaved: () => {
      // The runtime regenerates on icme.saved; the editor reloads the show so
      // the next open reads the written checkout.
      void refreshShow();
    },
    // Esc closes the canvas's open panel stack first (REQ-015); only an empty
    // canvas lets the window hide, so dismissing a popup never hides the tool.
    registerEscape: (handler: () => boolean) => {
      workbenchEscape = handler;
    },
  });

  return (
    <window
      visible
      name={WINDOW_NAME}
      title="Icon Color Mapping Editor"
      gdkmonitor={gdkmonitor}
      anchor={Astal.WindowAnchor.NONE}
      layer={Astal.Layer.OVERLAY}
      keymode={Astal.Keymode.ON_DEMAND}
      default_width={rootWidth.peek()}
      default_height={rootHeight.peek()}
      $={(self) => {
        // ESC hides the window (the toggle-aware launcher brings it back).
        // Works while the window holds keyboard focus; keymode stays
        // ON_DEMAND so the editor never steals keys from other apps.
        const keys = new Gtk.EventControllerKey();
        keys.connect("key-pressed", (_c, keyval) => {
          if (keyval === Gdk.KEY_Escape) {
            if (workbenchEscape?.() === true) return true;
            self.hide();
            return true;
          }
          return false;
        });
        self.add_controller(keys);
        // Every invocation (SUPER+I toggle -> show -> map): re-read the
        // provider role map so a palette switch made while hidden is applied
        // before the first frame. First map after load() is a no-op.
        self.connect("map", () => {
          try {
            const roles = providerRoles();
            const fp = paletteFingerprint(roles);
            if (fp === paletteFp) return;
            paletteFp = fp;
            setPalette(roles);
          } catch {
            // A failed palette read must never break the window show.
          }
        });
      }}
    >
      {workbenchRoot}
    </window>
  );
}
