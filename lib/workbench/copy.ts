// User-facing workbench copy (BUG-005).
//
// Kept in one pure module so the GTK view does not own prose and the
// conformance guard can scan exactly the strings the bench renders. Plain,
// action-oriented language only: no phase/deferred/descriptive-only jargon.

import type { EditTarget } from "../targets.ts";

/** The always-available help affordance label (toolbar button). */
export const HELP_BUTTON_LABEL = "What can I do?";

/** The compact help panel heading. */
export const HELP_TITLE = "What you can do";

/** The things the bench can do, in the order the user meets them. */
export const HELP_ACTIONS: readonly string[] = [
  "Browse the icon library and edit an icon's colors or art (Library).",
  "Make a surface draw a different style: open an icon, pick a style, then use it on that surface.",
  "See where an icon is used (Consumers).",
  "Change an existing spot's icon, style or art: open the spot in Consumers, then assign a group or use the style and Edit this icon actions there.",
  "Prepare writes the app's icon file. Apply to desktop (temporary) shows the edit now; the bar restarts to read it.",
  "Add a spot or a panel where the app draws them from its icon file: open Consumers, then Add a spot or New panel.",
  "A new button needs a label and an action the app registers.",
];

/** The action that makes a surface draw the selected style (REQ-023). */
export function surfaceStyleActionLabel(style: string, surface: string): string {
  return `Use ${style} on ${surface}`;
}

/** What a surface draws now and the group's fallback, in plain copy. */
export function surfaceStyleSummary(current: string, defaultStyle: string): string {
  return `This surface currently draws ${current}. The default is ${defaultStyle}.`;
}

/**
 * The acknowledgement after any staging action. Staging is the only mutation;
 * the write happens on Save, so say that plainly instead of leaving the click
 * looking inert (BUG-006).
 */
export const STAGED_TOAST = "Staged — Save & regenerate to apply";

/** The use-style acknowledgement names the exact surface and style. */
export function stagedStyleToast(surface: string, style: string): string {
  return `Staged: ${surface} now draws ${style} — Save & regenerate`;
}

/** The review-changes affordance carries the pending count. */
export function reviewChangesLabel(count: number): string {
  return count > 0 ? `review changes (${count})` : "review changes";
}

// ---------------------------------------------------------------------------
// Immediate-apply transitions + revert status (REQ-031)
// ---------------------------------------------------------------------------

/** Drawing-scope color transition: `Shape 2: inverse_primary → accent`. */
export function colorChangeStatus(subject: string, before: string, after: string): string {
  return `${subject}: ${before} → ${after}`;
}

/** Drawing-scope opacity transition: `Shape 2: fill-opacity 0.5 → 0.25`. */
export function opacityChangeStatus(
  subject: string,
  attr: string,
  before: string,
  after: string,
): string {
  return `${subject}: ${attr} ${before} → ${after}`;
}

/** Style-scope color transition naming the style, count and human part. */
export function styleColorChangeStatus(
  style: string,
  count: number,
  part: string,
  before: string,
  after: string,
): string {
  const drawings = `${count} drawing${count === 1 ? "" : "s"}`;
  return (
    `${style} style (${drawings}) · ${part}: ${before} → ${after}` +
    ` · new drawings in this style follow automatically.`
  );
}

/** Style-scope opacity transition (human attr, no hidden token names). */
export function styleOpacityChangeStatus(
  style: string,
  count: number,
  attr: string,
  before: string,
  after: string,
): string {
  const drawings = `${count} drawing${count === 1 ? "" : "s"}`;
  return (
    `${style} style (${drawings}) · ${attr}: ${before} → ${after}` +
    ` · new drawings in this style follow automatically.`
  );
}

/** After an inline Revert: `Reverted: Shape 2 back to inverse_primary`. */
export function revertedStatus(subject: string, before: string): string {
  return `Reverted: ${subject} back to ${before}`;
}

/** Inline error when a saved style rule cannot be removed safely (BUG-011). */
export const STYLE_RULE_NO_FALLBACK =
  "Cannot remove this style color because the drawing has no fallback color.";

/** Status after removing a style color rule (BUG-011). */
export function styleRuleRemovedStatus(
  style: string,
  summary: string,
  restored: boolean,
): string {
  return restored
    ? `Removed ${summary} from the ${style} style — the drawing is back to its previous color.`
    : `Removed ${summary} from the ${style} style.`;
}

/** The label on the panel action. */
export const ADD_SPOT_LABEL = "Add a spot...";
/** The label on the new-panel action. */
export const ADD_PANEL_LABEL = "New panel...";

/** The spot inspector's route into the drawing manager (REQ-024). */
export const SPOT_EDIT_LABEL = "Edit this icon";

/** The drawing manager's route back to the spot it was opened from. */
export const SPOT_BACK_LABEL = "Back to spot";

/** The spot style axis' add-a-style action (the existing new-style flow). */
export const SPOT_ADD_STYLE_LABEL = "+ style";

/** Load one SVG per state into the selected style (the existing art flow). */
export function spotLoadArtLabel(style: string): string {
  return `Load art into ${style}`;
}

/**
 * A known state key the candidate group cannot draw. The spot's state keys are
 * the app's, so a guaranteed blank is refused here rather than written.
 */
export const SPOT_STATE_OWNED_WARNING =
  "This spot's state keys are app-owned; this group does not draw them.";

/** The state key could not be read: warn, never block (REQ-024). */
export const SPOT_STATE_UNKNOWN_WARNING =
  "This spot's state is set by the app; check that this group draws it.";

/** The plain-language rule shown wherever a button is composed (REQ-022). */
export const BUTTON_ACTION_HELP =
  "Buttons need an action registered by the app; the bench offers the app's actions.";

/** Shown when the selected app's registry declares no actions. */
export const NO_REGISTERED_ACTIONS = "This app registers no actions";

/** The temporary action next to Prepare (REQ-021). */
export const APPLY_LABEL = "Apply to desktop (temporary)";

/**
 * After a bar apply: the bar restarts and reads the projection on start. The
 * authored manifest is the permanent copy; provisioning rewrites the runtime
 * projection from it.
 */
export const APPLY_NOTE =
  "Applied to the running desktop. Provisioning reverts this; keep the authored manifest to make it permanent.";

/** After a non-bar apply: that app reads the projection when it next launches. */
export const APPLY_NEXT_LAUNCH_NOTE =
  "Applied. This app applies on next launch. Provisioning reverts this; keep the authored manifest to make it permanent.";

/** The bar did not restart; the file stays and applies on the next bar start. */
export const APPLY_RESTART_FAILED_NOTE =
  "The bar did not restart, so this applies on the next bar start.";

/**
 * The one boundary sentence, shown where assignment and creation happen (not a
 * banner). It stays honest: only a panel the app renders from its icon file
 * can gain a spot from the bench.
 */
export const STRUCTURE_BOUNDARY =
  "You can change the icon inside spots that already exist. Where the app draws its panels from its icon file, you can also add a spot or a new panel; Prepare writes it to the app's icon file and Apply to desktop shows it now. Other panels are drawn by the app, so changing them is an app change.";

/** The toast when a group has no compatible existing spot on the surface. */
export const NO_COMPATIBLE_SLOT = "No existing spot uses this icon on that surface.";

/** The empty state when provisioning produced no app manifests. */
export const EMPTY_MANIFESTS = "No app manifests found. Run provisioning, then reopen.";

/** The Consumers tab intro: where spots come from and how to change one. */
export const CONSUMERS_INTRO =
  "Open an app, then a panel, to see its spots. Pick a spot to change the icon it uses, or add a spot or panel where the app draws them from its icon file.";

/** The Library tab intro, replacing the categories.yaml implementation detail. */
export const LIBRARY_INTRO =
  "Each icon family appears once. Open a family to see its styles and states.";

/** The left-pane heading for the Library tab (the view is unchanged). */
export const LIBRARY_HEADING = "ICONS - FAMILIES, STYLES, STATES";

/** The left-pane heading for the Consumers tab: spots, not library families. */
export const CONSUMERS_HEADING = "SPOTS - ICONS IN THIS CONSUMER";

/** The left-pane heading for the Manifest tab. */
export const MANIFEST_HEADING = "MANIFEST - THE SELECTED APP'S ICON FILE";

/** The empty state when the icon corpus itself did not load. */
export const EMPTY_LIBRARY = "No icons found. Run provisioning, then reopen.";

/** The Manifest tab intro, replacing contract/derivation jargon. */
export const MANIFEST_INTRO =
  "The selected app's icon file. Spots are the icons it uses; panels own their buttons and rows.";

/** The footer tagline, replacing the corpus/git/pin jargon. */
export const FOOTER_META = "icon edits only - app layout stays with the app";

/** The drawer note after save, replacing the corpus/git/pin jargon. */
export const SAVE_PROMOTION_NOTE =
  "Keep it: this save writes the repo checkout. Try it: Apply to desktop is live now and the next provision reverts it.";

// ---------------------------------------------------------------------------
// Edit target (REQ-028)
// ---------------------------------------------------------------------------

/** The footer control that changes where edits are saved. */
export const TARGET_EDIT_LABEL = "Edit target";

/** The menu's explanatory line. */
export const TARGET_MENU_HINT =
  "Edits save to the repo checkout when one is chosen; the installed spine is temporary.";

/** The folder-chooser action. */
export const TARGET_CHOOSE_REPO_LABEL = "Choose assets repo folder...";

/** The explicit return to the temporary spine target. */
export const TARGET_USE_SPINE_LABEL = "Use installed spine";

/** The footer's always-visible spine label. */
export const TARGET_SPINE_FOOTER = "installed spine (temporary - provisioning reverts it)";

/** The footer's always-visible repo label. */
export function targetRepoFooter(root: string): string {
  return `repo: ${root}`;
}

/** The one footer sentence that names the current target. */
export function targetFooterLabel(target: EditTarget, repoRoot: string | null): string {
  return target === "repo" && repoRoot !== null
    ? targetRepoFooter(repoRoot)
    : TARGET_SPINE_FOOTER;
}

/** A chosen folder that is not a usable assets checkout is refused. */
export const TARGET_INVALID_REPO =
  "That folder is not a dotfiles-assets checkout: it needs icons/mappings/icons.yaml and icons/templates.";

/** After a repo save the bench states the promotion step plainly. */
export const SAVE_PROMOTION_REPO =
  "Kept in the repo. Package as release (tag + pin) is the step that makes it permanent.";

/** The drawer note for the current target. */
export function savePromotionNote(target: EditTarget): string {
  return target === "repo" ? SAVE_PROMOTION_REPO : SAVE_PROMOTION_NOTE;
}
