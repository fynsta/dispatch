import * as v from 'valibot'
import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import * as log from '../log.ts'
import { folderFor, noFolder } from './folders.ts'
import { about, imap, inMailbox, opened, type MailAccount } from './imap.ts'
import { labelsAreFolders } from './providers.ts'
import { saveInto, upload } from './saving.ts'
import { readMessage } from './reading.ts'
import { formatPerson, peopleIn } from '../text/addresses.ts'
import { isTime } from '../text/dates.ts'
import { Draft, type Saved } from '../api/compose.ts'
import { catchUpTo, expunge } from './changes.ts'
import { parseHtmlFragment } from '../text/html.ts'
import { htmlToMarkdown } from '../text/htmlToMarkdown.ts'
import { messageIdIn } from '../text/mime.ts'
import { QUOTE_START, WRITTEN_START } from './messageHtml.ts'
import { cutFrom, quoteBeginning, quoteIn } from './quoting.ts'
import * as cachePages from './cachePages.ts'

export async function draftCount(account: MailAccount) {
  const path = await folderFor(account, 'drafts')
  if (!path) return 0
  if (cached.isCopied(account.id, path)) return cached.count(account.id, path)
  const client = await imap(account)
  return ((await client.status(path, { messages: true })) || null)?.messages ?? 0
}

export async function draftReplies(account: MailAccount) {
  const path = await folderFor(account, 'drafts')
  if (!path) return []
  const threaded = labelsAreFolders(account)
  return cachePages.page(account.id, path, 0, 500)
    .filter((m) => m.parents.length || (threaded && m.threadId))
    .map((m) => ({ threadId: m.threadId, ids: m.parents }))
}

export async function saveToSent(account: MailAccount, raw: Buffer) {
  const sent = await folderFor(account, 'sent')
  if (sent) await upload(account, sent, raw, ['\\Seen'])
}

export async function saveDraft(account: MailAccount, raw: Buffer, previous?: { folder: string; uid: number | null; uidvalidity?: number | string } | null): Promise<Omit<Saved, 'accountId'>> {
  const folder = await folderFor(account, 'drafts')
  if (!folder) throw noFolder(account, 'drafts')
  const { uid, uidValidity } = await saveInto(account, folder, raw, ['\\Draft', '\\Seen'])
  if (previous) await discardDraft(account, previous).catch((error) => log.warn('drafts: could not delete the earlier version', { ...about(account), error }))
  if (uid) await discardStrays(account, folder, raw, uid).catch((error) => log.warn('drafts: could not delete an earlier copy', { ...about(account), error }))
  return { folder, uid: uid ?? null, ...(uid && uidValidity && { uidvalidity: String(uidValidity) }) }
}

async function discardStrays(account: MailAccount, folder: string, raw: Buffer, uid: number) {
  const messageId = messageIdIn(raw)
  if (!messageId) return
  const strays = await inMailbox(account, folder, async (client) => ((await client.search({ header: { 'message-id': messageId } }, { uid: true })) || []).filter((other) => other !== uid))
  for (const stray of strays) await discardDraft(account, { folder, uid: stray })
}

export async function discardDraft(account: MailAccount, { folder, uid, uidvalidity }: { folder: string; uid: number | null; uidvalidity?: number | string }) {
  if (!uid) return
  const anew = await inMailbox(account, folder, async (client) => {
    if (uidvalidity && String(opened(client).uidValidity) !== String(uidvalidity)) return true
    await catchUpTo(client, folder, [uid])
    await expunge(client, [Number(uid)])
    return false
  })
  if (anew) return log.warn('drafts: the folder was made anew, so the draft is no longer there to delete', { ...about(account), folder })
  cache.remove(account.id, folder, [Number(uid)])
}

const AnsweringHeader = v.pipe(v.string(), v.transform((header) => Buffer.from(header, 'base64').toString()), v.parseJson(), Draft.entries.answering)

// Header lines may be no longer than 998 characters, and are folded only at spaces.
export const answeringHeader = (answering: Draft['answering']) => Buffer.from(JSON.stringify(answering)).toString('base64').replace(/.{60}/g, '$& ')

export async function draftAt(account: MailAccount, { folder, uid }: { folder: string; uid: number | string }): Promise<Draft> {
  const parsed = await readMessage(account, folder, uid)
  const uidvalidity = cached.folder(account.id, folder)?.uidvalidity
  const list = (field: Parameters<typeof peopleIn>[0]) => peopleIn(field).filter((entry) => entry.address).map(formatPerson).join(', ')
  const from = parsed.from?.value[0]?.address?.toLowerCase()
  const elsewhere = draftOfHtml(parsed.html)
  const quote = quoteOf(parsed.html) || elsewhere?.quote
  const header = (name: string) => String(parsed.headers?.get(name) ?? '')
  const answering = v.safeParse(AnsweringHeader, header('x-dispatch-answering'))
  return {
    accountId: account.id,
    ...(from && from !== account.email && { from }),
    to: list(parsed.to),
    cc: list(parsed.cc),
    bcc: list(parsed.bcc),
    subject: parsed.subject ?? '',
    text: elsewhere ? elsewhere.text : (parsed.text ?? '').replace(/\n$/, ''),
    inReplyTo: parsed.inReplyTo,
    references: [parsed.references].flat().filter((id): id is string => Boolean(id)),
    ...(answering.success && { answering: answering.output }),
    ...(header('x-forwarded-message-id') && { forwarding: header('x-forwarded-message-id') }),
    ...((header('x-dispatch-forward') || header('x-forwarded-message-id')) && { forward: true }),
    ...(header('disposition-notification-to') && { receipt: true }),
    ...(isTime(header('x-dispatch-remind')) && { remind: header('x-dispatch-remind') }),
    ...(header('x-dispatch-sign') && { sign: header('x-dispatch-sign') === 'yes' }),
    attachments: parsed.attachments
      .filter((attachment) => !attachment.related || (attachment.cid && parsed.text?.includes(`cid:${attachment.cid}`)))
      .map((attachment) => ({
        filename: attachment.filename ?? 'attachment',
        contentType: attachment.contentType,
        size: attachment.size,
        content: attachment.content.toString('base64'),
        ...(attachment.related && { cid: attachment.cid }),
      })),
    ...(quote && { quote }),
    ...(parsed.security?.encrypted?.ok && { encrypt: true }),
    saved: { accountId: account.id, folder, uid: Number(uid), ...(uidvalidity && { uidvalidity }) },
  }
}

export function quoteOf(html: string | false | null | undefined) {
  if (typeof html !== 'string') return undefined
  const at = html.indexOf(QUOTE_START)
  if (at < 0) return undefined
  return html.slice(at + QUOTE_START.length, html.lastIndexOf('</div>'))
}

// The plain-text part is no use: Gmail's is wrapped and runs the quote into the text.
function draftOfHtml(html: string | false | null | undefined) {
  if (typeof html !== 'string' || html.includes(QUOTE_START) || html.trimStart().startsWith(WRITTEN_START)) return null
  const document = parseHtmlFragment(html)
  const quote = quoteIn(document)
  const quoted = (quote ? cutFrom(document, quoteBeginning(quote)) : []).filter((node) => node.nodeType === 1 || node.textContent?.trim())
  return {
    text: htmlToMarkdown(document.body.innerHTML).trim(),
    quote: quoted.map((n) => (n as Element).outerHTML ?? n.textContent).join('\n') || undefined,
  }
}
