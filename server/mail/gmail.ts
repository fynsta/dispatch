import { randomUUID } from 'node:crypto'
import type { Account } from '../accounts/accounts.ts'
import { gmail, gmailMessageId, googleRefusal } from '../accounts/apis.ts'
import { idQuery } from '../text/addresses.ts'
import { accessToken } from '../accounts/oauth.ts'
import { fetchFrom, retryAfter, UPLOADING } from '../net/reach.ts'
import { expiring } from '../expiring.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import { MINUTE_MS } from '../text/dates.ts'

const UPLOAD = 'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart'

async function threadOf(account: Account, id: string): Promise<string | null> {
  const q = idQuery(id)
  const { messages } = await gmail(account, `messages?${new URLSearchParams({ q, maxResults: '1', includeSpamTrash: 'true' })}`)
  return messages?.[0]?.threadId ?? null
}

// Gmail replaces the message's Message-ID with one of its own.
export async function sendGmail(account: Account, raw: Buffer, { inReplyTo }: { inReplyTo?: string }): Promise<string | undefined> {
  const threadId = inReplyTo ? await threadOf(account, inReplyTo).catch(() => null) : null
  const boundary = `dispatch-${randomUUID()}`
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(threadId ? { threadId } : {})}\r\n--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`),
    raw,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const response = await fetchFrom('Gmail', UPLOAD, {
    method: 'POST',
    headers: { authorization: `Bearer ${await accessToken(account)}`, 'content-type': `multipart/related; boundary=${boundary}` },
    body,
  }, UPLOADING)
  const answer = await response.json().catch(() => ({}))
  if (response.ok) return answer.id ? ((await gmailMessageId(account, `messages/${encodeURIComponent(answer.id)}`)) ?? undefined) : undefined
  throw googleRefusal('Gmail', response.status, answer, retryAfter(response.headers))
}

export type GmailLabel = { id: string; name: string; type: string; color?: { backgroundColor?: string; textColor?: string } }

const labelCache = expiring<string, GmailLabel[]>(10 * MINUTE_MS)

export const forgetLabels = (accountId: string) => labelCache.delete(accountId)
onForget(forgetLabels)
onSignedInAgain(forgetLabels)

export async function labels(account: Account, { fresh = false } = {}): Promise<GmailLabel[]> {
  const known = labelCache.get(account.id)
  if (!fresh && known) return known
  const list = (await gmail(account, 'labels')).labels ?? []
  labelCache.set(account.id, list)
  return list
}
