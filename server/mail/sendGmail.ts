import { randomUUID } from 'node:crypto'
import type { Account } from '../accounts/accounts.ts'
import { gmail, gmailMessageId, googleRefusal } from '../accounts/apis.ts'
import { idQuery } from '../text/addresses.ts'
import { accessToken } from '../accounts/oauth.ts'
import { fetchFrom, retryAfter, UPLOADING } from '../net/reach.ts'

const UPLOAD = 'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart'

/** Gmail's thread ID for the message with Message-ID `id`; null if the account has no such message. */
async function threadOf(account: Account, id: string): Promise<string | null> {
  const q = idQuery(id)
  const { messages } = await gmail(account, `messages?${new URLSearchParams({ q, maxResults: '1', includeSpamTrash: 'true' })}`)
  return messages?.[0]?.threadId ?? null
}


/**
 * Sends `raw` MIME from the Gmail account over HTTPS, which works on networks that block SMTP ports. Gmail reads the
 * recipients (Bcc included) from the headers, strips the Bcc line from delivered copies and files a copy in Sent. A reply
 * (`inReplyTo`) joins the original's conversation, which requires its thread ID. The message is sent as multipart raw
 * MIME, up to Gmail's 35 MB; a JSON body would need base64. Gmail replaces the message's Message-ID with one of its
 * own, which this resolves to, or to undefined when it can't be read.
 */
export async function sendGmail(account: Account, raw: Buffer, { inReplyTo }: { inReplyTo?: string } = {}): Promise<string | undefined> {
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
