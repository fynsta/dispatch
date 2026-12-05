import { readData, writeData } from '../files.ts'
import { onForget } from '../forget.ts'
import * as cached from '../mail/cacheReading.ts'
import { told } from './writing.ts'
import { meetingOver } from '../calendar/inviteChanges.ts'

export const noAnswer = (): Record<string, string[]> => readData('no-answer.json', {})
const saveNoAnswer = (marks: Record<string, string[]>) => writeData('no-answer.json', marks)
onForget((id: string) => {
  const { [id]: _, ...others } = noAnswer()
  saveNoAnswer(others)
})

export function needsNoAnswer() {
  const marks = noAnswer()
  return (accountId: string, messageId: string | null | undefined) => Boolean(messageId && (marks[accountId]?.includes(messageId) || meetingOver(accountId, messageId)))
}

export function mark(accountId: string, messageId: string, value: boolean) {
  const marks = noAnswer()
  const kept = (marks[accountId] ?? []).filter((id) => id !== messageId && cached.inInbox(accountId, id))
  saveNoAnswer({ ...marks, [accountId]: value ? [...kept, messageId] : kept })
  told()
}
