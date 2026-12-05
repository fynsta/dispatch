import type { Summary } from '../api/mail.js'
import { replySubject } from './subjects.ts'

export function answeringMissing<M extends Pick<Summary, 'messageId' | 'parents' | 'draft' | 'subject'>>(list: M[]): M[] {
  const held = new Set(list.flatMap((m) => (m.messageId ? [m.messageId] : [])))
  return list.filter((m) => !m.draft && (m.parents.length ? !held.has(m.parents.at(-1)!) : replySubject(m.subject)))
}
