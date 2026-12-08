import { IGNORABLE } from '../text/patterns.ts'
import { confusables as published } from './data/confusable-data.js'

const confusables: Record<string, string | undefined> = published

export function skeleton(text: string) {
  return [...text.normalize('NFD')].map((c) => confusables[c] ?? c).join('').normalize('NFD')
}

export const nameKey = (text: string) => skeleton(skeleton(text.replace(IGNORABLE, '')).toLowerCase()).normalize('NFD').replace(/\p{M}/gu, '')
