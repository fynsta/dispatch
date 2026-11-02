// Parses and writes RRULE values. Shared by the server (events, tasks) and the window's calendar, so it imports nothing
// of the server's.

/**
 * Splits a rule into its parts by name, in order, with names and values uppercased and any `RRULE:` prefix dropped.
 * A part without `=` gets an empty value, so a validity check can reject it.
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

export const ruleOfParts = (parts: Record<string, string | number>): string =>
  Object.entries(parts)
    .map(([name, value]) => `${name}=${value}`)
    .join(';')
