// The editor's `ags request` surface: one press opens/focuses the one window.
//
// AGS exposes a single `requestHandler` slot, so `app.tsx` dispatches the
// runtime's `appearance-refresh` command to the platform helper and everything
// else to this tiny module. It is pure (no gi://*, no ags/*) so the mapping can
// be executed by the stock test suite instead of only by a live desktop.
//
// WHY `toggle` IS SHOW: the provisioned launcher probes `request toggle`, then
// `ags toggle <window>`. `ags toggle` hides an already-visible window, so a
// slow cold start + a second press used to close the editor the user was
// trying to open (the owner's "several presses" symptom). Presenting on both
// `toggle` and `show` makes the keybinding idempotent; Escape still hides.

export interface EditorWindowControls {
  /** Make the one window visible and focused (idempotent). */
  show(): void;
  hide(): void;
}

/** Handle one `ags request` call, responding exactly once. */
export function handleEditorRequest(
  argv: string[],
  res: (response: string) => void,
  controls: EditorWindowControls,
): void {
  const name = argv[0] ?? "";
  if (name === "toggle" || name === "show") {
    controls.show();
    res("ok");
    return;
  }
  if (name === "hide" || name === "popup-close") {
    controls.hide();
    res("ok");
    return;
  }
  res(`unknown request: ${argv.join(" ")}`);
}
