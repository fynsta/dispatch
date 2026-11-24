import type { Summary } from '../api/mail.js'

export function answeringMissing<M extends Pick<Summary, 'messageId' | 'parents' | 'draft'>>(list: M[]): M[] {
  const held = new Set(list.flatMap((m) => (m.messageId ? [m.messageId] : [])))
  return list.filter((m) => !m.draft && m.parents.length > 0 && !held.has(m.parents.at(-1)!))
}
