const OTHER: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i', ħ: 'h', ŧ: 't' }
const OTHERS = /[ßæœøłđðþıħŧ]/g

export const fold = (text: string | null | undefined): string => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(OTHERS, (c) => OTHER[c])

export function foldMap(text: string): { text: string; from: (start: number, end: number) => [number, number] } {
  const starts: number[] = []
  const ends: number[] = []
  let folded = ''
  for (let i = 0; i < text.length; ) {
    const letter = String.fromCodePoint(text.codePointAt(i) as number)
    const piece = /\s/.test(letter) ? (folded.endsWith(' ') ? '' : ' ') : fold(letter)
    if (!piece && ends.length) ends[ends.length - 1] = i + letter.length
    for (const c of piece) {
      starts.push(i)
      ends.push(i + letter.length)
      folded += c
    }
    i += letter.length
  }
  return { text: folded, from: (start, end) => [starts[start], ends[end - 1]] }
}

const together = (folded: string) => folded.replace(/([aou])e/g, '$1')

export const spelledOut = (text: string) => fold(text.normalize('NFD').replace(/̈/g, 'e'))

export function variants(query: string): string[] {
  const folded = fold(query)
  const alike = folded.length > 3 ? together(folded) : folded
  return alike === folded ? [folded] : [folded, alike]
}

const WORDLIKE = /[\p{L}\p{N}]/u

export function placesOf(text: string, queries: string[], { wordStart = false } = {}): [number, number][] {
  const { text: haystack, from } = foldMap(text)
  const places: [number, number][] = []
  for (const needle of queries.flatMap((query) => variants(query.replace(/\s+/g, ' ')))) {
    if (!needle) continue
    for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) {
      if (!wordStart || !WORDLIKE.test(haystack[at - 1] ?? '')) places.push([at, at + needle.length])
    }
  }
  places.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  const found: [number, number][] = []
  let end = -1
  for (const [start, stop] of places) {
    if (start < end) continue
    found.push(from(start, stop))
    end = stop
  }
  return found
}

export const sameName = (a: string, b: string) => fold(a.trim()) === fold(b.trim())

export const inNameOrder = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

export function has(text: string | null | undefined, query: string): boolean {
  const haystack = fold(text)
  const needle = fold(query)
  return haystack.includes(needle) || (needle.length > 3 && together(haystack).includes(together(needle)))
}

export const foldedWords = (text: string | null | undefined) => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

export const hasWords = (text: string | null | undefined, query: string) =>
  query
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => has(text, word))
