// Opacity draft parsing for the live color/opacity editor (REQ-030).
//
// A valid value is a complete 0..1 decimal (0, 0.5, .5, 1, 1.0) - partial
// drafts like "0." or "1.5" stay un-applied and show inline guidance.

export const OPACITY_RANGE_MESSAGE = "Enter an opacity value from 0 to 1.";

const OPACITY_DRAFT = /^(?:0(?:\.\d+)?|1(?:\.0+)?|\.\d+)$/;

export function parseOpacityDraft(raw: string): { ok: true; value: string; number: number } | { ok: false; message: string } {
  const value = raw.trim();
  if (!OPACITY_DRAFT.test(value)) return { ok: false, message: OPACITY_RANGE_MESSAGE };
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1) {
    return { ok: false, message: OPACITY_RANGE_MESSAGE };
  }
  return { ok: true, value, number };
}
