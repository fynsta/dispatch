import { placesOf } from '../../server/text/fold.ts'
import type { Edit } from './compose/rich'

export type Match = [start: number, end: number]

const straight = (text: string) => text.replace(/[‘’‚‛′]/g, "'").replace(/[“”„‟″]/g, '"').replace(/[‐-―−]/g, '-')

export function matchesIn(text: string, query: string, matchCase = false): Match[] {
  if (!query) return []
  text = straight(text)
  query = straight(query)
  if (matchCase) {
    const found: Match[] = []
    for (let at = text.indexOf(query); at >= 0; at = text.indexOf(query, at + query.length)) found.push([at, at + query.length])
    return found
  }
  return placesOf(text, [query])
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
