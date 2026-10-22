/*
 * Find and replace in the composer's text: where what is looked for is, and the edit that replaces it. Case is ignored
 * unless asked for; letters with accents are only themselves, so "e" finds no "é".
 */
import type { Edit } from './markdown'

export type Match = [start: number, end: number]

/** Every place `query` is in `text`, from the start, none overlapping another. */
export function matchesIn(text: string, query: string, matchCase = false): Match[] {
  if (!query) return []
  const haystack = matchCase ? text : text.toLowerCase()
  const needle = matchCase ? query : query.toLowerCase()
  // Lowercasing keeps lengths for all but a few letters, such as İ; where it doesn't, it is matched as typed.
  if (haystack.length !== text.length || needle.length !== query.length) return matchesIn(text, query, true)
  const found: Match[] = []
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) found.push([at, at + needle.length])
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

/** Replaces every match in one edit, from the first to the last, so a single ⌘Z takes them all back. */
export function replaceAll(text: string, matches: Match[], replacement: string): Edit | undefined {
  if (!matches.length) return
  const from = matches[0][0]
  const to = matches[matches.length - 1][1]
  let insert = ''
  let last = from
  for (const [start, end] of matches) {
    insert += text.slice(last, start) + replacement
    last = end
  }
  return { from, to, insert, select: [from + insert.length, from + insert.length] }
}
