import { confusables as published } from './data/confusable-data.js'

const confusables: Record<string, string | undefined> = published

/**
 * UTS #39 skeleton: NFD, published mappings, NFD. Only for comparison, never an address to display or trust.
 */
export function skeleton(text: string) {
  return [...text.normalize('NFD')].map((c) => confusables[c] ?? c).join('').normalize('NFD')
}

// Names are case-insensitive and tolerate accents; keep the first skeleton's capital-I/Latin-l distinction.
// This name-search policy is separate from the standard skeleton and from DNS/IDNA normalization.
export const nameKey = (text: string) => skeleton(skeleton(text.replace(/\p{Cf}/gu, '')).toLowerCase()).normalize('NFD').replace(/\p{M}/gu, '')
