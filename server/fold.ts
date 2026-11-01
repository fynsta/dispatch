/*
 * The one way text is folded to be matched: in the mail copy's index and search, the palette, Settings' search, find, and
 * the lists of people, tasks and shortcuts. Case and accents go, so does the difference between a letter and what it is
 * written as elsewhere: ß is ss, æ ae, ø o, ł l, ligatures their letters (ﬁ is fi), whatever form of Unicode it came in.
 * No Electron here, so the UI imports it too.
 */

// Letters that have no decomposition to take their accent off: what they come to instead.
const OTHER: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i', ħ: 'h', ŧ: 't' }
const OTHERS = /[ßæœøłđðþıħŧ]/g

/** Text as it is matched: without case, accents or ligatures; SQL's LIKE and lower() fold only ASCII. */
export const fold = (text: string | null | undefined): string => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(OTHERS, (c) => OTHER[c])

/**
 * `fold` and where each letter of it came from, for marking what a search found in the text as it is written: `text` is the
 * folded text and `from(start, end)` the place in the original of what lies at `start` to `end` of it.
 */
export function foldMap(text: string): { text: string; from: (start: number, end: number) => [number, number] } {
  const starts: number[] = []
  const ends: number[] = []
  let folded = ''
  for (let i = 0; i < text.length; ) {
    const letter = String.fromCodePoint(text.codePointAt(i) as number)
    const piece = fold(letter)
    // An accent on its own comes to nothing, and goes with the letter before it.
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

/** German writes ä, ö and ü as ae, oe and ue, and either may be typed: the way to say both the same. */
const together = (folded: string) => folded.replace(/([aou])e/g, '$1')

/**
 * What to look for to find `query`, folded: itself, and for a word long enough to mean it, as typed with ae, oe and ue for
 * ä, ö and ü ("mueller" finds Müller, whose ü is folded to u). Of a text the index holds folded, either finds it.
 */
export function variants(query: string): string[] {
  const folded = fold(query)
  const alike = folded.length > 3 ? together(folded) : folded
  return alike === folded ? [folded] : [folded, alike]
}

/** Whether `text` has `query` in it, as matching sees them, where ä and ae, ö and oe, ü and ue are one in either. */
export function has(text: string | null | undefined, query: string): boolean {
  const haystack = fold(text)
  const needle = fold(query)
  return haystack.includes(needle) || (needle.length > 3 && together(haystack).includes(together(needle)))
}
