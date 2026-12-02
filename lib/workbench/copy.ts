// User-facing workbench copy (BUG-005).
//
// Kept in one pure module so the GTK view does not own prose and the
// conformance guard can scan exactly the strings the bench renders. Plain,
// action-oriented language only: no phase/deferred/descriptive-only jargon.

/** The always-available help affordance label (toolbar button). */
export const HELP_BUTTON_LABEL = "What can I do?";

/** The compact help panel heading. */
export const HELP_TITLE = "What you can do";

/** The four things the bench can do, in the order the user meets them. */
export const HELP_ACTIONS: readonly string[] = [
  "Browse the icon library and edit an icon's colors or art (Library).",
  "See where an icon is used (Consumers).",
  "Change which icon an existing spot uses: open a spot in Consumers, then Assign. The app applies it on its next update.",
  "Add a spot or a panel where the app draws them from its icon file: open Consumers, then Add a spot or New panel. The app applies that edit on its next build.",
];

/** The label on the panel action. */
export const ADD_SPOT_LABEL = "Add a spot...";
/** The label on the new-panel action. */
export const ADD_PANEL_LABEL = "New panel...";

/**
 * The one boundary sentence, shown where assignment and creation happen (not a
 * banner). It stays honest: only a panel the app renders from its icon file
 * can gain a spot from the bench.
 */
export const STRUCTURE_BOUNDARY =
  "You can change the icon inside spots that already exist. Where the app draws its panels from its icon file, you can also add a spot or a new panel; the app applies that edit on its next build. Other panels are drawn by the app, so changing them is an app change.";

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

/** The empty state when the icon corpus itself did not load. */
export const EMPTY_LIBRARY = "No icons found. Run provisioning, then reopen.";

/** The Manifest tab intro, replacing contract/derivation jargon. */
export const MANIFEST_INTRO =
  "The selected app's icon file. Spots are the icons it uses; panels own their buttons and rows.";

/** The footer tagline, replacing the corpus/structure jargon. */
export const FOOTER_META = "icon edits only - app layout stays with the app";

/** The drawer note after save, replacing the corpus/git/pin jargon. */
export const SAVE_PROMOTION_NOTE =
  "Saving updates your icon files. Publishing them to the system stays a separate step.";
