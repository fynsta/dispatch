// The machine-readable part of a report a mail server or app sends about a message: a delivery report (bounce.ts) or a
// read receipt (receipts.ts), both blocks of `Field: value` lines.

/** Parses a report part into groups of lower-cased { field: value }: the message's first, then one per address. */
export function groups(text: string): Record<string, string>[] {
  return String(text)
    .replace(/\r\n/g, '\n')
    .replace(/\n[ \t]+/g, ' ')
    .split(/\n\s*\n/)
    .map((block) => Object.fromEntries(block.split('\n').map((line) => line.match(/^([\w-]+):\s*(.*)$/)).filter((m) => m !== null).map(([, k, v]) => [k.toLowerCase(), v.trim()])))
    .filter((g) => Object.keys(g).length)
}

/** The value of a `type; value` field such as `rfc822; anna@example.com` or `smtp; 550 5.1.1 …`. */
export const valueOf = (field: string | undefined) => String(field ?? '').replace(/^[\w-]+\s*;\s*/, '').trim()
