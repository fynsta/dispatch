import { readData, writeData } from '../files.ts'
import { onForget } from '../forget.ts'
import * as cached from '../mail/cacheReading.ts'
import { told } from './writing.ts'

/*
 * Messages marked as needing no answer (Done in the person panel): their sender no longer counts as waiting for a reply
 * (person.ts) and the message stays put. Stored only in Dispatch, as { [account id]: [Message-ID] }.
 */

export const noAnswer = (): Record<string, string[]> => readData('no-answer.json', {})
const saveNoAnswer = (marks: Record<string, string[]>) => writeData('no-answer.json', marks)
onForget((id: string) => {
  const { [id]: _, ...others } = noAnswer()
  saveNoAnswer(others)
})

/** A predicate for whether a message (account id, Message-ID) is marked; reads the marks once for many calls. */
export function marked() {
  const marks = noAnswer()
  return (accountId: string, messageId: string | null | undefined) => Boolean(messageId && marks[accountId]?.includes(messageId))
}

export function mark(accountId: string, messageId: string, value: boolean) {
  const marks = noAnswer()
  // Marks of messages that left the inbox are dropped; they no longer wait for an answer anyway.
  const kept = (marks[accountId] ?? []).filter((id) => id !== messageId && cached.inInbox(accountId, id))
  saveNoAnswer({ ...marks, [accountId]: value ? [...kept, messageId] : kept })
  told()
}
