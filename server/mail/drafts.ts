import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import * as log from '../log.ts'
import { folderFor, noFolder } from './folders.ts'
import { about, imap, inMailbox, opened, type MailAccount } from './imap.ts'
import { labelsAreFolders } from './providers.ts'
import { summaries } from './messages.ts'
import { readMessage } from './reading.ts'
import { formatPerson, peopleIn } from '../text/addresses.ts'
import { isTime } from '../text/dates.ts'
import type { Draft, Saved } from '../api/compose.js'
import { expunge, toldOf, uidOf } from './changes.ts'
import { SUMMARY } from './finding.ts'
import { parseHtmlFragment } from '../text/html.ts'
import { htmlToMarkdown } from '../text/htmlToMarkdown.ts'
import { messageIdIn } from '../text/mime.ts'
import { QUOTE_START, WRITTEN_START } from './markdown.ts'
import { cutFrom, quoteBeginning, quoteIn } from './quoting.ts'
import * as cachePages from './cachePages.ts'

export async function draftCount(account: MailAccount) {
  const path = await folderFor(account, 'drafts')
  if (!path) return 0
  if (cached.isCopied(account.id, path)) return cache.count(account.id, path)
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
  if (sent) await (await imap(account)).append(sent, raw, ['\\Seen'])
}

export async function saveDraft(account: MailAccount, raw: Buffer, previous?: { folder: string; uid: number | null; uidvalidity?: number | string } | null): Promise<Omit<Saved, 'accountId'>> {
  const folder = await folderFor(account, 'drafts')
  if (!folder) throw noFolder(account, 'drafts')
  let { uid, uidValidity }: { uid?: number; uidValidity?: bigint } =(await (await imap(account)).append(folder, raw, ['\\Draft', '\\Seen'])) || {}
  // A host without UIDPLUS doesn't report the UID it assigned; the draft is the newest message with its Message-ID.
  if (!uid) {
    const messageId = messageIdIn(raw)
    if (messageId) ({ uid, uidValidity } = await inMailbox(account, folder, async (client) => ({ uid: await uidOf(account, client, messageId), uidValidity: opened(client).uidValidity })))
  }
  if (uid) await keepDraft(account, folder, uid, uidValidity).catch((error) => log.warn('drafts: could not keep the saved draft in the copy', { ...about(account), error }))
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

async function keepDraft(account: MailAccount, folder: string, uid: number, uidValidity: bigint | undefined) {
  const kept = cached.folder(account.id, folder)
  if (!kept?.complete || (uidValidity && kept.uidvalidity !== String(uidValidity))) return
  const fetched = await inMailbox(account, folder, (client) => client.fetchAll(String(uid), SUMMARY, { uid: true }))
  cache.put(account.id, folder, await summaries(account, folder, fetched, { full: true }))
}

export async function discardDraft(account: MailAccount, { folder, uid, uidvalidity }: { folder: string; uid: number | null; uidvalidity?: number | string }) {
  if (!uid) return
  const anew = await inMailbox(account, folder, async (client) => {
    if (uidvalidity && String(opened(client).uidValidity) !== String(uidvalidity)) return true
    await toldOf(account, client, folder, [uid])
    await expunge(client, [Number(uid)])
    return false
  })
  if (anew) return log.warn('drafts: the folder was made anew, so the draft is no longer there to delete', { ...about(account), folder })
  cache.remove(account.id, folder, [Number(uid)])
}

export async function draftAt(account: MailAccount, { folder, uid }: { folder: string; uid: number | string }): Promise<Draft> {
  const parsed = await readMessage(account, folder, uid)
  const uidvalidity = cached.folder(account.id, folder)?.uidvalidity
  const list = (field: Parameters<typeof peopleIn>[0]) => peopleIn(field).filter((entry) => entry.address).map(formatPerson).join(', ')
  const from = parsed.from?.value[0]?.address?.toLowerCase()
  const elsewhere = draftOfHtml(parsed.html)
  const header = (name: string) => parsed.headers?.get(name)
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
    ...(header('x-forwarded-message-id') && { forwarding: String(header('x-forwarded-message-id')) }),
    ...(header('disposition-notification-to') && { receipt: true }),
    ...(isTime(String(header('x-dispatch-remind') ?? '')) && { remind: String(header('x-dispatch-remind')) }),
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
    ...(quoteOf(parsed.html) && { quote: quoteOf(parsed.html) }),
    ...(elsewhere?.quote && { quote: elsewhere.quote }),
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
