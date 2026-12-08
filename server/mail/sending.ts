import * as outbox from './outbox.ts'
import { providerOf } from './providers.ts'
import * as reach from '../net/reach.ts'
import * as sync from './sync.ts'
import { listed, t } from '../text/words.ts'
import type { Account } from '../accounts/accounts.ts'
import type { Draft } from '../api/compose.js'
import type { Refused } from './send.ts'
import * as folders from './folders.ts'

export type Failure = { message?: string; name?: string; errors?: Failure[]; code?: string; cause?: Failure; responseCode?: number; originalCode?: string; timeoutType?: string }

// A connection refused on every address of a host is an AggregateError without a message.
export const reason = (e: unknown) => {
  const { message, errors, code } = e as Failure
  return message || errors?.[0]?.message || code || 'unknown error'
}

// Nodemailer reports any break after connecting as 'CONN'; fetch (the Gmail and Microsoft APIs) only says 'fetch failed', with the cause telling which.
export function mayHaveGone(error: Failure | null | undefined): boolean {
  if (!error || error.responseCode) return false
  if (error.errors?.length) return error.errors.some(mayHaveGone)
  if (error.cause && error.cause !== error) return mayHaveGone(error.cause)
  if (error.name === 'TimeoutError') return true
  const code = error.originalCode ?? error.code
  if (code && ['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code)) return true
  if (code === 'ETIMEDOUT' || error.code === 'ETIMEDOUT') return error.timeoutType === 'SOCKET_TIMEOUT'
  return error.code === 'ECONNECTION' && !/^Cannot connect/.test(error.message ?? '')
}

export const failureOf = (error: unknown) => (mayHaveGone(error as Failure) ? 'mayHaveGone' : reach.unreachable(error) || reach.refusedForNow(error) ? 'later' : 'refused')

export const draftName = (draft: Pick<Draft, 'subject'>) => (draft.subject ? t('“{subject}”', { subject: draft.subject }) : t('A message without a subject'))

export function sentNotice(draft: Pick<Draft, 'subject'>, unsaved: Refused | void) {
  const name = draftName(draft)
  if (unsaved?.refused) return t('Sent {name}, but not to {addresses}: the server refused them ({error}).', { name, addresses: listed(unsaved.refused), error: reason(unsaved) })
  if (unsaved) return t('Sent {name}, but its copy could not be saved to Sent ({error}).', { name, error: reason(unsaved) })
  return t('Sent {name}', { name })
}

type Sent = { account: Account; draft: Draft; messageId?: string }
const steps: ((sent: Sent) => void)[] = []

export const onSent = (step: (sent: Sent) => void) => void steps.push(step)

export async function afterSent(account: Account, draft: Draft, messageId?: string) {
  for (const step of steps) step({ account, draft, messageId })
  if (draft.inReplyTo) await outbox.markOriginal(account, draft.inReplyTo)
  if (draft.forwarding) await outbox.markOriginal(account, draft.forwarding, '$Forwarded')
  folders.folderFor(account, providerOf(account).keptIn('sent'))
    .then((path) => (path ? sync.soon(account, path) : undefined))
    .catch(() => {})
}
