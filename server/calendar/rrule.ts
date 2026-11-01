// An RRULE's value read into its parts and written back: by the server, for events and tasks, and by the window's
// calendar. No Electron here, so the UI imports it too.

/**
 * A rule's parts by name, in the order it has them, names and values in capitals, `RRULE:` before it left out. A part
 * without `=` has an empty value, for a check to refuse.
 */
export function ruleParts(value: string | null | undefined): Record<string, string> {
  const parts: Record<string, string> = {}
  for (const part of String(value ?? '').replace(/^RRULE:/i, '').split(';')) {
    if (!part.trim()) continue
    const at = part.includes('=') ? part.indexOf('=') : part.length
    parts[part.slice(0, at).trim().toUpperCase()] = part.slice(at + 1).trim().toUpperCase()
  }
  return parts
}

/** A rule's parts written as its value, in their order. */
export const ruleOfParts = (parts: Record<string, string | number>): string =>
  Object.entries(parts)
    .map(([name, value]) => `${name}=${value}`)
    .join(';')
