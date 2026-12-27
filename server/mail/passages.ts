import { has, placesOf } from '../text/fold.ts'
import { soughtIn } from '../query.ts'
import { LONGEST, oneLine, plainOf } from './preview.ts'
import type { Summary } from '../api/mail.ts'

const LEAD = 40

function passageAt(text: string, at: number) {
  const begin = at > LEAD ? text.lastIndexOf(' ', at - LEAD) + 1 : 0
  return `${begin ? '…' : ''}${text.slice(begin, begin + LONGEST)}`
}

function passageAround(text: string, query: string) {
  const [at] = soughtIn(text, query)[0] ?? []
  return at === undefined ? null : passageAt(text, at)
}

export function passageInMessage({ from, subject, snippet }: Pick<Summary, 'from' | 'subject' | 'snippet'>, text: string | null, query: string) {
  if (soughtIn(`${from?.name ?? ''} ${subject ?? ''}`, query).length) return snippet
  return passageAround(snippet, query) ?? (text ? passageAround(oneLine(plainOf(text)), query) : null) ?? snippet
}

const STRETCH = 4000
const OVERLAP = 100

export function passageOfFile(text: string, sought: string) {
  const line = oneLine(text)
  for (let from = 0; from < line.length; from += STRETCH) {
    const stretch = line.slice(from, from + STRETCH + OVERLAP)
    const [at] = has(stretch, sought) ? (placesOf(stretch, [sought], { wordStart: true })[0] ?? []) : []
    if (at !== undefined) return passageAt(line, from + at)
  }
  return line.slice(0, LONGEST)
}
