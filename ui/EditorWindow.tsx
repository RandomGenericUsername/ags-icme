import { Astal, Gdk, Gtk } from "ags/gtk4";
import { createState } from "ags";
import { theme } from "ags-platform/adapters/theme";
import type { Appearance } from "ags-platform/ports/appearance";
import type { AppearanceRefreshWorkResult } from "ags-platform/ports/appearance-refresh";
import { mappingShow, type MappingShow } from "../lib/itr";
import {
  defaultsPathFor,
  mtimeOf,
  resolveInputs,
  resolveTargets,
  writeSavedTarget,
  type EditorInputs,
  type SavedTarget,
} from "../lib/inputs";
import { MemoryShowCache, showCacheKey } from "../lib/workbench/show-cache";
import { readCachedShow, writeCachedShow } from "./workbench/show-cache-gio";
import {
  paletteFingerprint,
  type RoleMap,
} from "../lib/palette";
import { BenchView } from "./workbench/Bench";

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

  let targets = resolveTargets();

  const [show, setShow] = createState<MappingShow | null>(null);
  const [loadError, setLoadError] = createState<string | null>(null);
  const [inputs, setInputs] = createState<EditorInputs>(
    resolveInputs(targets.defaultTarget, targets),
  );
  const [repoRoot, setRepoRoot] = createState<string | null>(targets.repoRoot);
  // The typed role map is the provider's, not a snapshot parsed from the
  // show. The platform adapter owns which artifact is current.
  const [palette, setPalette] = createState<RoleMap>(providerRoles());
  const [saving, setSaving] = createState(false);
  const showCache = new MemoryShowCache<MappingShow>();
  const showInflight = new Map<string, Promise<MappingShow>>();

  function showKey(next: EditorInputs): string {
    return showCacheKey({
      iconsYaml: next.iconsYaml,
      templateRoot: next.templateRoot,
      iconsMtime: mtimeOf(next.iconsYaml),
      defaultsMtime: mtimeOf(defaultsPathFor(next.iconsYaml)),
    });
  }

  async function refreshShow(force = false): Promise<void> {
    const next = inputs();
    const key = showKey(next);
    if (!force) {
      // A warm show is the same bytes: reuse it instead of spawning itr.
      const cached = showCache.get(key, Date.now()) ?? readCachedShow(key);
      if (cached !== null) {
        applyShow(cached);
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
    applyShow(loaded);
  }

  function applyShow(loaded: MappingShow): void {
    setShow(loaded);
    setLoadError(null);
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
    refreshShow(true).catch((error: unknown) => setLoadError(String(error)));
  }

  load(resolveInputs(targets.defaultTarget, targets));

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

  // One inventory screen, one manager and one footer: the workbench IS the
  // window body. The legacy per-panel assembly is gone with its modules; the
  // live path is the inventory tree, the group-scoped manager and the one
  // save pipeline (REQ-016/REQ-017).
  const workbenchRoot = BenchView({
    palette,
    inputs,
    repoRoot,
    show,
    notice: () => loadError() ?? (show() ? null : "Loading mappings..."),
    onBusy: (busy: boolean) => setSaving(busy),
    onSaved: () => {
      // The runtime regenerates on icme.saved; the editor reloads the show so
      // the next open reads the written checkout.
      void refreshShow(true);
    },
    onReload: () => {
      void refreshShow(true);
    },
    onChangeTarget: (next: SavedTarget): string | null => {
      try {
        writeSavedTarget(next);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return `could not save the edit target: ${message}`;
      }
      targets = resolveTargets();
      setRepoRoot(targets.repoRoot);
      load(resolveInputs(targets.defaultTarget, targets));
      return null;
    },
  });

  return (
    <window
      visible
      name={WINDOW_NAME}
      title="Icon Color Mapping Editor"
      gdkmonitor={gdkmonitor}
      // REQ-150: the workbench fills the monitor below the bar. Layer-shell
      // edge margins on a stretch anchor stopped mapping the surface on this
      // host, so the surface is anchored all-sides with zero margins (the
      // composition reserves the bar) and the visual inset lives in .wb-root.
      anchor={
        Astal.WindowAnchor.TOP |
        Astal.WindowAnchor.BOTTOM |
        Astal.WindowAnchor.LEFT |
        Astal.WindowAnchor.RIGHT
      }
      margin_top={0}
      margin_bottom={0}
      margin_left={0}
      margin_right={0}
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
