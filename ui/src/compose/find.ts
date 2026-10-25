/*
 * Find and replace in the composer's text, as it shows, and find in the conversation read: where what is looked for is, and the
 * edit that replaces it. Case is ignored unless asked for, and so are accents and the like ("strasse" finds Straße, "e" finds
 * "é"; see server/fold.js); asked to match case, a letter is only itself.
 */
import { foldMap, variants } from '../../../server/fold.js'
import type { Edit } from './rich'

export type Match = [start: number, end: number]

// Typographic quotes and dashes, which mail has where a keyboard types ' " and -; each is one letter, so places stay as they are.
const straight = (text: string) => text.replace(/[‘’‚‛′]/g, "'").replace(/[“”„‟″]/g, '"').replace(/[‐-―−]/g, '-')

/** Every place `query` is in `text`, from the start, none overlapping another. */
export function matchesIn(text: string, query: string, matchCase = false): Match[] {
  if (!query) return []
  text = straight(text)
  query = straight(query)
  const found: Match[] = []
  if (matchCase) {
    for (let at = text.indexOf(query); at >= 0; at = text.indexOf(query, at + query.length)) found.push([at, at + query.length])
    return found
  }
  // Folding changes lengths (ß is ss), so what is found in the folded text is placed in the text as written.
  const { text: haystack, from } = foldMap(text)
  // As typed, and as typed with ae, oe and ue for ä, ö and ü, as the mail search reads it.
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

/** The match a search from `at` goes to: the first starting there or after, else the first of all, round again. */
export function nearest(matches: Match[], at: number): number {
  if (!matches.length) return -1
  const i = matches.findIndex(([start]) => start >= at)
  return i < 0 ? 0 : i
}

/** Replaces one match, with the caret after what took its place, where the next search starts. */
export function replaceOne(matches: Match[], i: number, replacement: string): Edit {
  const [from, to] = matches[i]
  const end = from + replacement.length
  return { from, to, insert: replacement, select: [end, end] }
}
