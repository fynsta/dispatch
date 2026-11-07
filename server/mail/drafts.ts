import * as cache from './cache.ts'
import * as log from '../log.ts'
import { folderFor, noFolder } from './folders.ts'
import { about, imap, inMailbox, opened, type MailAccount } from './imap.ts'
import { providerOf } from './providers.ts'
import { summaries } from './messages.ts'
import type { Saved } from '../api/compose.js'
import { expunge, moveOn, toldOf, uidOf } from './changes.ts'
import { SUMMARY } from './finding.ts'
import { documentOf, htmlToMarkdown } from '../text/html.ts'
import { QUOTE_START, WRITTEN_START } from './markdown.ts'
import { isAttribution, quoteIn, runsToEnd } from './quoting.ts'
import * as cachePages from './cachePages.ts'

/** How many messages the account's Drafts holds: from the cache once it has all of them, else the server's count; 0 with no Drafts folder. */
export async function draftCount(account: MailAccount) {
  const path = await folderFor(account, 'drafts')
  if (!path) return 0
  if (cache.folder(account.id, path)?.complete) return cache.count(account.id, path)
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
    const messageId = messageIdOf(raw)
    if (messageId) ({ uid, uidValidity } = await inMailbox(account, folder, async (client) => ({ uid: await uidOf(client, messageId), uidValidity: opened(client).uidValidity })))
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
  const messageId = messageIdOf(raw)
  if (!messageId) return
  const strays = await inMailbox(account, folder, async (client) => ((await client.search({ header: { 'message-id': messageId } }, { uid: true })) || []).filter((other) => other !== uid))
  for (const stray of strays) await discardDraft(account, { folder, uid: stray })
}

/**
 * Adds a just-saved draft to the cached Drafts (when the cache holds the whole folder), so it is counted and listed
 * immediately instead of after Drafts syncs, which may queue behind other folders; the sync then fetches its text like any other.
 */
async function keepDraft(account: MailAccount, folder: string, uid: number, uidValidity: bigint | undefined) {
  const kept = cache.folder(account.id, folder)
  if (!kept?.complete || (uidValidity && kept.uidvalidity !== String(uidValidity))) return
  const fetched = await inMailbox(account, folder, (client) => client.fetchAll(String(uid), SUMMARY, { uid: true }))
  cache.put(account.id, folder, await summaries(account, folder, fetched, { full: true }))
}

/** The Message-ID in a message's headers, if any. */
function messageIdOf(raw: Buffer) {
  const text = Buffer.from(raw).toString('latin1')
  const end = text.search(/\r?\n\r?\n/)
  return (end < 0 ? text : text.slice(0, end)).match(/^message-id:\s*(<[^>\s]+>)/im)?.[1]
}

/**
 * Deletes a saved draft. Gmail keeps a message deleted from Drafts in All Mail, so there it goes through Trash. With
 * `uidvalidity`, only while the folder is still the one the UID came from: in a recreated folder the UID is another message.
 */
export async function discardDraft(account: MailAccount, { folder, uid, uidvalidity }: { folder: string; uid: number | null; uidvalidity?: number | string }) {
  if (!uid) return
  const trash = providerOf(account).labels ? await folderFor(account, 'trash') : null
  let anew = false
  const moved = await inMailbox(account, folder, async (client) => {
    if ((anew = Boolean(uidvalidity) && String(opened(client).uidValidity) !== String(uidvalidity))) return
    await toldOf(account, client, folder, [uid])
    return trash ? moveOn(client, String(uid), trash) : expunge(client, [Number(uid)])
  })
  if (anew) return log.warn('drafts: the folder was made anew, so the draft is no longer there to delete', { ...about(account), folder })
  cache.remove(account.id, folder, [Number(uid)])
  // Out of Drafts it is discarded; a message left in Gmail's Trash is deleted from there after 30 days.
  const inTrash = trash ? (moved as { uidMap?: Map<number, number> }).uidMap?.get(Number(uid)) : undefined
  if (trash && inTrash) {
    await inMailbox(account, trash, async (client) => {
      await toldOf(account, client, trash, [inTrash])
      await expunge(client, [inTrash])
    }).catch((error) => log.warn('drafts: could not delete a discarded draft from Trash', { ...about(account), error }))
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
export function draftOfHtml(html: string | false | null | undefined) {
  if (typeof html !== 'string' || html.includes(QUOTE_START) || html.trimStart().startsWith(WRITTEN_START)) return null
  const document = documentOf(html)
  const quote = quoteIn(document)
  let start: ChildNode | null = quote
  // The attribution ("On Monday, Anna <anna@example.com> wrote:") belongs to the quote; for Outlook it is the rule drawn above its header.
  const before = quote?.previousElementSibling
  if (before && (runsToEnd(quote) ? before.matches('hr') : isAttribution(before)))
    start = before
  // Everything from the quote's start to the end of the message is the quote.
  const quoted: ChildNode[] = []
  for (
    let from = start, parent = start?.parentNode;
    parent;
    from = parent.nextSibling, parent = parent === document.body ? null : parent.parentNode
  ) {
    for (let next = from; next;) {
      const after = next.nextSibling
      if (next.nodeType === 1 || (next.textContent as string).trim()) quoted.push(next)
      next.remove()
      next = after
    }
  }
  return {
    text: htmlToMarkdown(document.body.innerHTML).trim(),
    quote: quoted.map((n) => (n as Element).outerHTML ?? n.textContent).join('\n') || undefined,
  }
}
