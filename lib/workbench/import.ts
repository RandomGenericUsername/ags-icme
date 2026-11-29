// The import proposal: parse real art, propose family-typed tokens, detect
// level ladders. Pure and shared by the UI flow and the fixture harness.
//
// Ladder rule (design §2, import spec): N files whose GEOMETRY is identical
// become ONE template plus `OPACITY_*` params - the volume idiom, same strips
// always, the state dims them. Dimming ladders are the owner-sanctioned level
// language, so they are proposed, never warned about.

import { parseArt, type ParsedArt } from "./serialize.ts";
import { tokenFamily } from "../substitute.ts";

export interface Ladder {
  /** Number of geometry-identical files. */
  count: number;
  /** Proposed OPACITY_* default per step, in file order. */
  steps: Record<string, string>;
}

export interface ArtProposal {
  files: ParsedArt[];
  /** token -> proposed value (role name for COLOR_*, literal for OPACITY_*). */
  tokens: Record<string, string>;
  ladder: Ladder | null;
  /** One-line human echo of what was parsed. */
  echo: string;
  rejected: string[];
}

export const EMPTY_PROPOSAL: ArtProposal = {
  files: [],
  tokens: {},
  ladder: null,
  echo: "",
  rejected: [],
};

/** Analyze dropped/pasted SVG sources into a token proposal. */
export function analyzeFiles(sources: ReadonlyArray<string>): ArtProposal {
  const files: ParsedArt[] = [];
  const rejected: string[] = [];
  for (const source of sources) {
    const parsed = parseArt(source);
    if (parsed === null) rejected.push(source.slice(0, 40));
    else files.push(parsed);
  }
  if (files.length === 0) {
    return { ...EMPTY_PROPOSAL, rejected };
  }

  const tokens: Record<string, string> = {};
  for (const file of files) {
    for (const token of file.tokens) {
      tokens[token] ??= tokenFamily(token) === "opacity" ? "0.5" : token;
    }
  }
  const colors = new Set<string>();
  for (const file of files) for (const color of file.colors) colors.add(color);
  // One to four literal inks collapse to the computed ink token: the surface
  // rule supplies the color, the author names intent.
  if (colors.size > 0 && colors.size <= 4) tokens.COLOR_FOREGROUND = "COLOR_FOREGROUND";

  let ladder: Ladder | null = null;
  const counts = new Map<string, number>();
  for (const file of files) counts.set(file.signature, (counts.get(file.signature) ?? 0) + 1);
  const repeated = [...counts.entries()].filter(([, count]) => count > 1);
  if (files.length > 1 && repeated.length === 1 && repeated[0][1] === files.length) {
    const steps: Record<string, string> = {};
    for (let index = 0; index < files.length; index += 1) {
      const step = 0.3 + (0.7 * index) / (files.length - 1 || 1);
      steps[`OPACITY_STEP_${index + 1}`] = step.toFixed(2);
    }
    ladder = { count: files.length, steps };
    Object.assign(tokens, steps);
  }

  const shapeCount = files.reduce((total, file) => total + file.shapes, 0);
  const tokenCount = new Set(files.flatMap((file) => file.tokens)).size;
  const echo =
    `${files.length} file(s) - ${shapeCount} shape(s) - ${colors.size} literal color(s) - ` +
    `${tokenCount} existing token(s)`;

  return { files, tokens, ladder, echo, rejected };
}
