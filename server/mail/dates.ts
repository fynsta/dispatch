/* Month names come from the runtime's locale data, including the form used beside a day (Russian and Polish inflect it).
 * English abbreviations also appear in international tickets. Numeric date order is never guessed from the language.
 */
const cache: Map<string, Map<string, number>> = new Map()
export const monthKey = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/\p{M}|[.\s]/gu, '')
    .toLowerCase()

export function monthsFor(languages: string[]): Map<string, number> {
  const tags = [...new Set(['en', ...languages])].sort()
  const key = tags.join(',')
  if (!cache.has(key)) {
    const months = new Map()
    for (const tag of tags)
      for (const style of (['long', 'short'] as const))
        for (const withDay of [false, true]) {
          const format = new Intl.DateTimeFormat(tag, {
            month: style,
            ...(withDay && { day: 'numeric' }),
            timeZone: 'UTC',
          })
          for (let m = 0; m < 12; m++) {
            const name = format.formatToParts(new Date(Date.UTC(2000, m, 20))).find((p) => p.type === 'month')?.value
            if (name) months.set(monthKey(name), m + 1)
          }
        }
    // Common ticket abbreviation that Intl's English short form ("Sep") doesn't cover.
    months.set('sept', 9)
    if (cache.size > 128) cache.clear()
    cache.set(key, months)
  }
  return (cache.get(key) as Map<string, number>)
}
