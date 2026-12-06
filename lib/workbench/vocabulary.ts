// The corpus's declared color-role vocabulary (`icon-mappings/vocabulary.json`
// -> `roles`).
//
// The skin palette is the source of the role dropdown; this vocabulary is the
// second signal: a role the corpus declares but the current skin does not carry
// stays visible (marked unavailable) instead of disappearing from the list.
// The file is a declaration, never a render input.
//
// Pure: no gi://*, no ags/* imports, so plain node runs it.

/** Read `roles` from a vocabulary.json document; null when it is not one. */
export function parseVocabularyRoles(text: string): string[] | null {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return null;
  }
  if (payload === null || typeof payload !== "object") return null;
  const roles = (payload as { roles?: unknown }).roles;
  if (!Array.isArray(roles)) return null;
  const parsed: string[] = [];
  for (const role of roles) {
    if (typeof role === "string" && role !== "" && !parsed.includes(role)) parsed.push(role);
  }
  return parsed;
}
