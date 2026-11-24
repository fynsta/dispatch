import { foldMap, variants } from '../../server/text/fold.ts'
import type { Edit } from './compose/rich'

export type Match = [start: number, end: number]

const straight = (text: string) => text.replace(/[‘’‚‛′]/g, "'").replace(/[“”„‟″]/g, '"').replace(/[‐-―−]/g, '-')

export function matchesIn(text: string, query: string, matchCase = false): Match[] {
  if (!query) return []
  text = straight(text)
  query = straight(query)
  const found: Match[] = []
  if (matchCase) {
    for (let at = text.indexOf(query); at >= 0; at = text.indexOf(query, at + query.length)) found.push([at, at + query.length])
    return found
  }
  const { text: haystack, from } = foldMap(text)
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

export function nearest(matches: Match[], at: number): number {
  if (!matches.length) return -1
  const i = matches.findIndex(([start]) => start >= at)
  return i < 0 ? 0 : i
}

export function replaceOne(matches: Match[], i: number, replacement: string): Edit {
  const [from, to] = matches[i]
  const end = from + replacement.length
  return { from, to, insert: replacement, select: [end, end] }
}
