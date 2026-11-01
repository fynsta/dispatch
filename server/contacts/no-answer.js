import { readData, writeData } from '../files.js'
import { onForget } from '../forget.js'
import * as cache from '../mail/cache.js'
import { told } from './writing.js'

/*
 * Messages marked as needing no answer, with Done in the person panel: their sender no longer waits for your answer
 * (person.js), and the message stays where it is. Kept in Dispatch alone, as no other app has such a mark:
 * { [account id]: [Message-ID] }.
 */

export const noAnswer = () => readData('no-answer.json', {})
const saveNoAnswer = (marks) => writeData('no-answer.json', marks)
onForget((id) => {
  const { [id]: _, ...others } = noAnswer()
  saveNoAnswer(others)
})

/** Whether a message is marked, by its account and Message-ID; read once for many. */
export function marked() {
  const marks = noAnswer()
  return (accountId, messageId) => Boolean(messageId && marks[accountId]?.includes(messageId))
}

/** Marks a message as needing no answer, or takes the mark away. */
export function mark(accountId, messageId, value) {
  const marks = noAnswer()
  // A message that has left the inbox waits for no answer anyway: its mark goes.
  const kept = (marks[accountId] ?? []).filter((id) => id !== messageId && cache.inInbox(accountId, id))
  saveNoAnswer({ ...marks, [accountId]: value ? [...kept, messageId] : kept })
  told()
}
