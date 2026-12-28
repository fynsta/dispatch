import { placesOf } from '../../server/text/fold.ts'
import { escapeRegExp } from '../../server/text/patterns.ts'

export type Match = [start: number, end: number]

const straight = (text: string) => text.replace(/[‘’‚‛′]/g, "'").replace(/[“”„‟″]/g, '"').replace(/[‐-―−]/g, '-')

export function matchesIn(text: string, query: string, matchCase = false): Match[] {
  if (!query) return []
  text = straight(text)
  query = straight(query)
  if (!matchCase) return placesOf(text, [query])
  const phrase = new RegExp(query.split(/\s+/).map(escapeRegExp).join('\\s+'), 'g')
  return Array.from(text.matchAll(phrase), (found) => [found.index, found.index + found[0].length])
}

export function nearest(matches: Match[], at: number): number {
  if (!matches.length) return -1
  const i = matches.findIndex(([start]) => start >= at)
  return i < 0 ? 0 : i
}
