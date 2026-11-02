import { confusables as published } from './data/confusable-data.js'

const confusables: Record<string, string | undefined> = published

/** UTS #39 skeleton (NFD, confusable mappings, NFD). For comparison only, never to display or trust. */
export function skeleton(text: string) {
  return [...text.normalize('NFD')].map((c) => confusables[c] ?? c).join('').normalize('NFD')
}

// Key for matching names ignoring case and accents. The first skeleton runs before lowercasing so capital I and Latin l stay distinct.
// This is a name-matching policy, separate from the standard skeleton and from DNS/IDNA normalization.
export const nameKey = (text: string) => skeleton(skeleton(text.replace(/\p{Cf}/gu, '')).toLowerCase()).normalize('NFD').replace(/\p{M}/gu, '')
