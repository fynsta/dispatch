import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import * as log from '../log.ts'
import { folderFor, noFolder } from './folders.ts'
import { about, imap, inMailbox, opened, type MailAccount } from './imap.ts'
import { providerOf } from './providers.ts'
import { summaries } from './messages.ts'
import { readMessage } from './reading.ts'
import { formatPerson, peopleIn } from '../text/addresses.ts'
import { isTime } from '../text/dates.ts'
import type { Draft, Saved } from '../api/compose.js'
import { expunge, toldOf, uidOf } from './changes.ts'
import { SUMMARY } from './finding.ts'
import { parseHtmlFragment, htmlToMarkdown } from '../text/html.ts'
import { messageIdIn } from '../text/mime.ts'
import { QUOTE_START, WRITTEN_START } from './markdown.ts'
import { cutFrom, quoteBeginning, quoteIn } from './quoting.ts'
import * as cachePages from './cachePages.ts'

/** How many messages the account's Drafts holds: from the cache once it has all of them, else the server's count; 0 with no Drafts folder. */
export async function draftCount(account: MailAccount) {
  const path = await folderFor(account, 'drafts')
  if (!path) return 0
  if (cached.folder(account.id, path)?.complete) return cache.count(account.id, path)
  const client = await imap(account)
  return ((await client.status(path, { messages: true })) || null)?.messages ?? 0
}

/**
 * The conversations the account's drafts reply to, from the cached Drafts: by the Message-IDs each draft answers and, on
 * Gmail, its thread ID. A draft that answers nothing starts its own conversation and is excluded; on Gmail, which also
 * threads drafts by subject, a draft counts as in a conversation by its thread ID alone.
 */
export async function draftReplies(account: MailAccount) {
  const path = await folderFor(account, 'drafts')
  if (!path) return []
  const { labels } = providerOf(account)
  return cachePages.page(account.id, path, 0, 500)
    .filter((m) => m.parents.length || (labels && m.threadId))
    .map((m) => ({ threadId: m.threadId, ids: m.parents }))
}

export async function saveToSent(account: MailAccount, raw: Buffer) {
  const sent = await folderFor(account, 'sent')
  if (sent) await (await imap(account)).append(sent, raw, ['\\Seen'])
}

/** Saves a draft to Drafts, replacing its earlier version `previous` ({ folder, uid, uidvalidity }); returns where it is now. */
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

/**
 * Deletes other copies in Drafts of the draft saved as `uid`, found by its Message-ID (kept across saves): copies from
 * saves the server accepted though the connection dropped before confirming, so no later save knew to replace them.
 */
async function discardStrays(account: MailAccount, folder: string, raw: Buffer, uid: number) {
  const messageId = messageIdIn(raw)
  if (!messageId) return
  const strays = await inMailbox(account, folder, async (client) => ((await client.search({ header: { 'message-id': messageId } }, { uid: true })) || []).filter((other) => other !== uid))
  for (const stray of strays) await discardDraft(account, { folder, uid: stray })
}

/**
 * Adds a just-saved draft to the cached Drafts (when the cache holds the whole folder), so it is counted and listed
 * immediately instead of after Drafts syncs, which may queue behind other folders; the sync then fetches its text like any other.
 */
async function keepDraft(account: MailAccount, folder: string, uid: number, uidValidity: bigint | undefined) {
  const kept = cached.folder(account.id, folder)
  if (!kept?.complete || (uidValidity && kept.uidvalidity !== String(uidValidity))) return
  const fetched = await inMailbox(account, folder, (client) => client.fetchAll(String(uid), SUMMARY, { uid: true }))
  cache.put(account.id, folder, await summaries(account, folder, fetched, { full: true }))
}

/**
 * Deletes a saved draft; Gmail deletes it from All Mail too. With `uidvalidity`, only while the folder is still the one
 * the UID came from: in a recreated folder the UID is another message.
 */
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

/** The saved draft at `uid` in `folder`, to continue writing it. */
export async function draftAt(account: MailAccount, { folder, uid }: { folder: string; uid: number | string }): Promise<Draft> {
  const parsed = await readMessage(account, folder, uid)
  // The UID belongs to the copy of the folder at that time; in a recreated folder it is another message's.
  const uidvalidity = cached.folder(account.id, folder)?.uidvalidity
  const list = (field: Parameters<typeof peopleIn>[0]) => peopleIn(field).filter((entry) => entry.address).map(formatPerson).join(', ')
  const from = parsed.from?.value[0]?.address?.toLowerCase()
  const elsewhere = draftOfHtml(parsed.html)
  const header = (name: string) => parsed.headers?.get(name)
  return {
    accountId: account.id,
    // A draft written from another of the account's identities keeps that sender.
    ...(from && from !== account.email && { from }),
    to: list(parsed.to),
    cc: list(parsed.cc),
    bcc: list(parsed.bcc),
    subject: parsed.subject ?? '',
    text: elsewhere ? elsewhere.text : (parsed.text ?? '').replace(/\n$/, ''),
    inReplyTo: parsed.inReplyTo,
    references: [parsed.references].flat().filter((id): id is string => Boolean(id)),
    // A forward records which message it forwards (X-Forwarded-Message-ID, as Apple Mail does).
    ...(header('x-forwarded-message-id') && { forwarding: String(header('x-forwarded-message-id')) }),
    ...(header('disposition-notification-to') && { receipt: true }),
    ...(isTime(String(header('x-dispatch-remind') ?? '')) && { remind: String(header('x-dispatch-remind')) }),
    ...(header('x-dispatch-sign') && { sign: header('x-dispatch-sign') === 'yes' }),
    // The images its Markdown shows; those of the quoted original are in the quote.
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
    // A draft saved encrypted stays encrypted.
    ...(parsed.security?.encrypted?.ok && { encrypt: true }),
    saved: { accountId: account.id, folder, uid: Number(uid), ...(uidvalidity && { uidvalidity }) },
  }
}

/** The quoted original in a saved draft's HTML (mailparser gives `false` for a draft without HTML). */
export function quoteOf(html: string | false | null | undefined) {
  if (typeof html !== 'string') return undefined
  const at = html.indexOf(QUOTE_START)
  if (at < 0) return undefined
  return html.slice(at + QUOTE_START.length, html.lastIndexOf('</div>'))
}

/**
 * Converts a draft written (or edited) by another mail program for the composer: the written text as Markdown (from
 * its HTML) and the quoted original at its end. The plain-text part isn't used, since unlike Dispatch's it isn't
 * Markdown (Gmail's is wrapped and runs the quote into the text). Null for drafts Dispatch saved or without HTML.
 */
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
