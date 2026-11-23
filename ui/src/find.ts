/*
 * Find and replace in the composer's text and find in the open conversation: match positions and the edit that replaces
 * one. Matching ignores case and accents ("strasse" finds Straße, "e" finds "é"; see server/text/fold.ts) unless matchCase is set.
 */
import { foldMap, variants } from '../../server/text/fold.ts'
import type { Edit } from './compose/rich'

export type Match = [start: number, end: number]

// Maps typographic quotes and dashes to ' " and -. Each is one character, so offsets are unchanged.
const straight = (text: string) => text.replace(/[‘’‚‛′]/g, "'").replace(/[“”„‟″]/g, '"').replace(/[‐-―−]/g, '-')

/** All non-overlapping matches of `query` in `text`, in order. */
export function matchesIn(text: string, query: string, matchCase = false): Match[] {
  if (!query) return []
  text = straight(text)
  query = straight(query)
  const found: Match[] = []
  if (matchCase) {
    for (let at = text.indexOf(query); at >= 0; at = text.indexOf(query, at + query.length)) found.push([at, at + query.length])
    return found
  }
  // Folding changes lengths (ß becomes ss), so matches in the folded text are mapped back to the original.
  const { text: haystack, from } = foldMap(text)
  // Also matches the query with ae, oe, ue standing for ä, ö, ü, like the mail search.
  const places: [number, number][] = []
  for (const needle of variants(query)) {
    if (!needle) continue
    for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) places.push([at, at + needle.length])
  }
  places.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  let end = -1
  for (const [start, stop] of places) {
    if (start < end) continue
    found.push(from(start, stop))
    end = stop
  }
  return found
}

/** Index of the first match starting at or after `at`, wrapping to 0; -1 when there are none. */
export function nearest(matches: Match[], at: number): number {
  if (!matches.length) return -1
  const i = matches.findIndex(([start]) => start >= at)
  return i < 0 ? 0 : i
}

/** Edit that replaces one match and puts the caret after the replacement, where the next search starts. */
export function replaceOne(matches: Match[], i: number, replacement: string): Edit {
  const [from, to] = matches[i]
  const end = from + replacement.length
  return { from, to, insert: replacement, select: [end, end] }
}
