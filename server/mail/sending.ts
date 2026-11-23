
import * as outbox from './outbox.ts'
import { providerOf } from './providers.ts'
import * as reach from '../net/reach.ts'
import * as sync from './sync.ts'
import { t } from '../text/words.ts'
import type { Account } from '../accounts/accounts.ts'
import type { Draft } from '../api/compose.js'
import type { Refused } from './send.ts'
import * as folders from './folders.ts'

/*
 * What every way of sending shares, whether the window sends now or the schedule sends later: what a failed send means,
 * what the notice of a sent one says, and what follows once it went.
 */

export type Failure = { message?: string; name?: string; errors?: Failure[]; code?: string; cause?: Failure; responseCode?: number; originalCode?: string; timeoutType?: string }

/** Why something failed, in a few words; a connection refused on every address of a host is an AggregateError without a message. */
export const reason = (e: unknown) => {
  const { message, errors, code } = e as Failure
  return message || errors?.[0]?.message || code || 'unknown error'
}

/**
 * Whether a failed send may nevertheless have reached the server: the connection broke or timed out after being
 * established, possibly after the server had the whole message but before it acknowledged. Nodemailer reports any such
 * break as 'CONN'; failures before connecting and explicit server rejections are distinguished from it. fetch (used
 * for the Gmail and Microsoft APIs) only reports 'fetch failed', with the cause (socket closed, or no answer in time
 * once the request was sent) telling which.
 */
export function mayHaveGone(error: Failure | null | undefined): boolean {
  if (!error || error.responseCode) return false
  if (error.errors?.length) return error.errors.some(mayHaveGone)
  if (error.cause && error.cause !== error) return mayHaveGone(error.cause)
  // fetchFrom gave up waiting; long after it connected, so the message was on its way.
  if (error.name === 'TimeoutError') return true
  const code = error.originalCode ?? error.code
  if (code && ['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code)) return true
  if (code === 'ETIMEDOUT' || error.code === 'ETIMEDOUT') return error.timeoutType === 'SOCKET_TIMEOUT'
  return error.code === 'ECONNECTION' && !/^Cannot connect/.test(error.message ?? '')
}

/**
 * What a failed send means: it `mayHaveGone` (the connection broke while it went, so it must not go again), it goes
 * `later` (its server couldn't be reached, or couldn't take it just now), or the server `refused` it.
 */
export const failureOf = (error: unknown) => (mayHaveGone(error as Failure) ? 'mayHaveGone' : reach.unreachable(error) || reach.passing(error) ? 'later' : 'refused')

/** How a notice names a message: its subject in quotes, or generic wording when it has none. */
export const draftName = (draft: Pick<Draft, 'subject'>) => (draft.subject ? t('“{subject}”', { subject: draft.subject }) : t('A message without a subject'))

/** What to say of a message that went: that it did, or to whom it didn't, or that its copy is missing from Sent. */
export function sentNotice(draft: Pick<Draft, 'subject'>, unsaved: Refused | void) {
  const name = draftName(draft)
  if (unsaved?.refused) return t('Sent {name}, but not to {addresses}: the server refused them ({error}).', { name, addresses: unsaved.refused.join(', '), error: reason(unsaved) })
  if (unsaved) return t('Sent {name}, but its copy could not be saved to Sent ({error}).', { name, error: reason(unsaved) })
  return t('Sent {name}', { name })
}

type Sent = { account: Account; draft: Draft; messageId?: string }
const steps: ((sent: Sent) => void)[] = []

/** Registers what follows a message that went, such as its reminder, by the module it is about. */
export const onSent = (step: (sent: Sent) => void) => void steps.push(step)

/**
 * What follows a message that went under `messageId`: the message it answers is marked answered, the one it forwards
 * forwarded, the registered steps run, and Sent (All Mail on Gmail) syncs soon so the conversation shows it.
 */
export async function afterSent(account: Account, draft: Draft, messageId?: string) {
  for (const step of steps) step({ account, draft, messageId })
  if (draft.inReplyTo) await outbox.markOriginal(account, draft.inReplyTo)
  if (draft.forwarding) await outbox.markOriginal(account, draft.forwarding, '$Forwarded')
  folders.folderFor(account, providerOf(account).keptIn('sent'))
    .then((path) => (path ? sync.soon(account, path) : undefined))
    .catch(() => {})
}
