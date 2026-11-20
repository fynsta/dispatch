/*
 * The single text-folding rule for matching: mail index and search, palette, Settings search, find, and the people, task
 * and shortcut lists. Removes case and accents and maps letters to their plain equivalents (ß to ss, æ to ae, ø to o,
 * ł to l, ligatures such as ﬁ to fi) whatever Unicode form the text has. No Electron imports, so the UI uses it too.
 */

// Letters with no Unicode decomposition, mapped to their replacements.
const OTHER: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i', ħ: 'h', ŧ: 't' }
const OTHERS = /[ßæœøłđðþıħŧ]/g

/** Text without case, accents or ligatures. SQL's LIKE and lower() only fold ASCII, hence this. */
export const fold = (text: string | null | undefined): string => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(OTHERS, (c) => OTHER[c])

/**
 * `fold` plus a position map, for highlighting matches in the original text: `text` is the folded text and
 * `from(start, end)` converts a range of it to the corresponding range in the original.
 */
export function foldMap(text: string): { text: string; from: (start: number, end: number) => [number, number] } {
  const starts: number[] = []
  const ends: number[] = []
  let folded = ''
  for (let i = 0; i < text.length; ) {
    const letter = String.fromCodePoint(text.codePointAt(i) as number)
    const piece = fold(letter)
    // A lone combining accent folds to nothing; it extends the previous letter's range.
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

/** Collapses ae, oe and ue to a, o and u, so either spelling of ä, ö and ü compares equal. */
const together = (folded: string) => folded.replace(/([aou])e/g, '$1')

/** `fold` with an umlaut written out as an e, as German does without them: Plößer as ploesser, März as maerz. */
export const spelledOut = (text: string) => fold(text.normalize('NFD').replace(/̈/g, 'e'))

/**
 * The folded search terms for `query`: itself plus, for queries longer than three letters, the ae/oe/ue-collapsed form
 * ("mueller" finds Müller, which folds to muller). Either term matches against folded index text.
 */
export function variants(query: string): string[] {
  const folded = fold(query)
  const alike = folded.length > 3 ? together(folded) : folded
  return alike === folded ? [folded] : [folded, alike]
}

/** Whether two names given to something, such as a list or a group, are the same name: a second would be taken for the first. */
export const sameName = (a: string, b: string) => fold(a.trim()) === fold(b.trim())

/** Whether the folded `text` contains the folded `query`, treating ä/ae, ö/oe and ü/ue as equal. */
export function has(text: string | null | undefined, query: string): boolean {
  const haystack = fold(text)
  const needle = fold(query)
  return haystack.includes(needle) || (needle.length > 3 && together(haystack).includes(together(needle)))
}

/** The folded words of `text`, split at anything but letters and digits: "Frankfurt(Main)Hbf" is frankfurt, main, hbf. */
export const foldedWords = (text: string | null | undefined) => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** Whether `text` has every word of `query` (see `has`); true for a query of no words. */
export const hasWords = (text: string | null | undefined, query: string) =>
  query
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => has(text, word))
