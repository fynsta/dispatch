import { addressIn, entriesEnd, entriesIn, isRecipient } from '../../../server/text/addresses.ts'
import type { Draft } from '../../../server/api/compose.ts'

export const RECIPIENT_FIELDS = ['to', 'cc', 'bcc'] as const
export type RecipientField = (typeof RECIPIENT_FIELDS)[number]

export type RecipientLines = Pick<Draft, RecipientField>

export const eachLine = ({ to, cc, bcc }: RecipientLines, change: (line: string) => string): RecipientLines => ({ to: change(to), cc: change(cc), bcc: change(bcc) })

export const lineOf = (entries: string[]) => [...Map.groupBy(entries, addressIn).values()].map(([first]) => `${first}, `).join('')

export type Stage = 'away' | 'entered' | 'typing'

export function partsOf(line: string, stage: Stage = 'entered') {
  const end = entriesEnd(line)
  const last = line.slice(end).trimStart()
  const finished = stage === 'away' || (stage === 'entered' && isRecipient(last))
  return finished ? { entries: entriesIn(line), typed: '' } : { entries: entriesIn(line.slice(0, end)), typed: last }
}

export function withRecipients(line: string, added: string[]) {
  const { entries, typed } = partsOf(line)
  return lineOf([...entries, ...added]) + typed
}
