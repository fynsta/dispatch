import { TIME_WORDS } from './vocabulary.ts'

const names: Map<string, Map<string, number>> = new Map()
export function namesIn(language: string, kind: 'month' | 'weekday', { full = false } = {}): Map<string, number> {
  const key = `${language} ${kind} ${full}`
  if (!names.has(key)) {
    const found = new Map<string, number>()
    const count = kind === 'month' ? 12 : 7
    const dateOf = (i: number) => (kind === 'month' ? new Date(Date.UTC(2000, i, 20)) : new Date(Date.UTC(2023, 0, 1 + i)))
    for (const style of full ? (['long'] as const) : (['long', 'short'] as const))
      for (const withDay of [false, true]) {
        const format = new Intl.DateTimeFormat(language, { [kind]: style, ...(withDay && { day: 'numeric' }), timeZone: 'UTC' })
        for (let i = 0; i < count; i++) {
          const name = format.formatToParts(dateOf(i)).find((p) => p.type === kind)?.value
          if (name) found.set(name.toLowerCase().replace(/\.$/, ''), i)
        }
      }
    const words = TIME_WORDS[language as keyof typeof TIME_WORDS]
    if (!full) for (const [name, i] of Object.entries((kind === 'month' ? words?.months : words?.weekdays) ?? {})) found.set(name, i)
    names.set(key, found)
  }
  return names.get(key)!
}
