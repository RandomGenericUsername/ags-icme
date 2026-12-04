// The one-stop spot inspector model (REQ-024).
//
// The owner changes a spot's icon from `Consumers -> app -> panel -> spot`
// without a Library trip:
//
//   current group/icon (rendered from the slot)
//   group assignment + the app-owned state guard
//   the group's style axis + "Use <style> on <surface>"
//   "+ style" and "Load art into <style>"
//   "Edit this icon" -> the existing drawing manager, with "Back to spot"
//
// Pure: no GTK, no gi://*, no ags/* imports. The GTK pane only renders this.

import type { Workbench, SurfaceStyleAction } from "./engine.ts";
import type { Corpus } from "./corpus.ts";
import type { Surface } from "./layout.ts";
import {
  groupsServing,
  labelForId,
  spotStateVocabulary,
  stateVocabularyGuard,
  type SpotStateGuard,
  type SpotStateVocabulary,
  type UsageSlot,
} from "./manifests.ts";
import { SPOT_ADD_STYLE_LABEL, SPOT_EDIT_LABEL, spotLoadArtLabel } from "./copy.ts";

/** The style axis the spot inspector renders (current + the surface action). */
export interface SpotStyleAxis {
  group: string;
  surface: Surface;
  styles: string[];
  /** The style selected on the axis (the button shown as current). */
  selected: string;
  /** The style the surface draws right now (staged picks included). */
  current: string;
  defaultStyle: string;
  /** Present when the group exists and the selected style is its own. */
  action?: SurfaceStyleAction;
  /** A style can always be added from the spot (the existing new-style flow). */
  canAddStyle: true;
}

/** One candidate group plus the state-vocabulary verdict for this spot. */
export interface SpotCandidate {
  group: string;
  label: string;
  guard: SpotStateGuard;
}

export interface SpotInspectorModel {
  group: string;
  groupLabel: string;
  surface: Surface;
  state: SpotStateVocabulary;
  style: SpotStyleAxis;
  candidates: SpotCandidate[];
  /** The state the drawing manager opens (live key, else the spot's variant). */
  editState: string;
  editLabel: string;
  addStyleLabel: string;
  loadArtLabel: string;
}

/**
 * Build the spot inspector's rendered anatomy. `style` is the axis selection
 * the owner clicked; an unknown or stale name falls back to the surface's
 * current style. `liveStateKey` is the descriptor's state key when the bar has
 * emitted one.
 */
export function spotInspectorModel(
  engine: Workbench,
  slot: UsageSlot,
  style: string,
  liveStateKey?: string,
): SpotInspectorModel {
  const vocabulary = spotStateVocabulary(slot, liveStateKey);
  const styles = engine.stylesOf(slot.group);
  const current = engine.styleOf(slot.group, slot.surface);
  const selected = styles.includes(style) ? style : current;
  const action = engine.surfaceStyleAction(slot.group, selected, slot.surface);
  const editState = resolveEditState(engine, slot, vocabulary);
  const candidates = spotCandidates(engine.groups, slot, vocabulary);
  return {
    group: slot.group,
    groupLabel: labelForId(slot.group),
    surface: slot.surface,
    state: vocabulary,
    style: {
      group: slot.group,
      surface: slot.surface,
      styles,
      selected,
      current,
      defaultStyle: action?.defaultStyle ?? styles[0] ?? "default",
      ...(action === undefined ? {} : { action }),
      canAddStyle: true,
    },
    candidates,
    editState,
    editLabel: SPOT_EDIT_LABEL,
    addStyleLabel: SPOT_ADD_STYLE_LABEL,
    loadArtLabel: spotLoadArtLabel(selected),
  };
}

/**
 * The drawing manager needs one state. Prefer the live key; fall back to the
 * spot's declared variant, then the group's first state, so the editor always
 * opens on a real row.
 */
export function resolveEditState(
  engine: Workbench,
  slot: UsageSlot,
  vocabulary: SpotStateVocabulary,
): string {
  if (vocabulary.key !== null) return vocabulary.key;
  if (slot.variant !== undefined) return engine.stateOf(slot.group, slot.variant);
  return engine.stateKeys(slot.group)[0] ?? "";
}

/** Exported for the GTK pane and tests that only need the candidates. */
export function spotCandidates(
  corpus: Corpus,
  slot: UsageSlot,
  vocabulary: SpotStateVocabulary,
): SpotCandidate[] {
  return groupsServing(corpus, slot.surface).map((group) => ({
    group,
    label: labelForId(group),
    guard: stateVocabularyGuard(corpus, group, vocabulary),
  }));
}
