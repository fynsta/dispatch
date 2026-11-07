import { getAccount, listAccounts } from '../accounts/accounts.ts'
import { saveReceipt } from '../mail/receipts.ts'
import { settings } from '../settings.ts'
import * as cache from '../mail/cache.ts'
import * as identities from '../accounts/identities.ts'
import * as log from '../log.ts'
import * as mailbox from '../mail/mailbox.ts'
import * as mute from '../mail/mute.ts'
import * as outbox from '../mail/outbox.ts'
import * as schedule from '../mail/schedule.ts'
import * as smtp from '../mail/send.ts'
import { all as allSources, restOf, roleView, sourceOf, type Source } from '../mail/sources.ts'
import { moveMail } from '../mail/moving.ts'
import { ID as FEEDS } from '../feeds/store.ts'
import { readMessage } from '../mail/reading.ts'
import { BOOKED } from '../bookings/inMail.ts'
import { providerOf } from '../mail/providers.ts'
import { askedBy, receiptFor } from '../mail/receipts.ts'
import { inboxOf } from '../mail/splits.ts'
import * as sync from '../mail/sync.ts'
import { unsubscribe } from '../mail/unsubscribe.ts'
import { t } from '../text/words.ts'
import { perAccount } from '../accounts/peraccount.ts'
import { refusal } from '../refusal.ts'
import { writtenTo } from '../mail/written.ts'
import { byFolder, misfit, withRest, type Context } from './shared.ts'
import type { App, Booked, Summary, View } from '../api/mail.js'
import * as cachePages from '../mail/cachePages.ts'
import * as mailFolders from '../mail/folders.ts'
import * as finding from '../mail/finding.ts'

/** Routes for mail: folders, the mailbox's own settings, lists, reading, and message actions (flags, moves, labels, mute). */
export function mailRoutes(app: App, { broadcast, withSplitMail, withTaskMail, withdrawRead }: Context) {
  // The folders of every source: each account's, with its color (set in Gmail, or pending there, or in Dispatch), and the
  // feeds' once one is followed (sources.ts).
  app.get('/api/folders', async (req, res) => {
    res.json(
      await perAccount('folders', allSources(), async (source) => {
        const [folders, kept] = await Promise.all([source.folders(), source.kind === 'mail' ? mailbox.folderColors(source.account) : {}])
        const colors: Record<string, string> = { ...kept,...(source.kind === 'mail' && outbox.colors(source.id)) }
        return { accountId: source.id, folders: folders.map((folder) => (colors[folder.path] ? { ...folder, color: colors[folder.path] } : folder)) }
      }),
    )
  })

  // A Gmail label's color is set in Gmail in the background; another folder's color is stored in Dispatch.
  app.post('/api/folders/color', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const color = mailbox.folderColor(req.body.color ?? null)
    if (providerOf(account).labels) outbox.color(account, req.body.path, color)
    else {
      await mailbox.setFolderColor(account, req.body.path, color)
      broadcast({ type: 'folders', accountId: account.id })
    }
    res.json({})
  })

  // The user's own folders: create (inside a folder or at the top), rename or move, delete with their subfolders. The
  // folder list changes at once and the server follows in the background (outbox.ts). Each responds with the folder paths;
  // whatever refers to folders by path (colors, filters) follows.
  app.post('/api/folders', async (req, res) => res.json({ path: await outbox.makeFolder(getAccount(req.body.accountId), req.body.name, req.body.parent) }))

  app.post('/api/folders/rename', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const { path, moved } = await outbox.renameFolder(account, req.body.path, { name: req.body.name, parent: req.body.parent })
    mailbox.pathsChanged(account, moved)
    res.json({ path, moved })
  })

  // How many folders and messages deleting a folder or clearing Trash would remove; the UI asks before doing it.
  app.get('/api/folders/size', async (req, res) => {
    const account = getAccount(req.query.account)
    const trash = await mailFolders.folderFor(account, 'trash')
    res.json(await mailFolders.folderSize(account, req.query.path, { own: req.query.path !== trash }))
  })

  app.post('/api/folders/delete', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const deleted = await outbox.deleteFolder(account, req.body.path)
    mailbox.pathsChanged(account, deleted.map((from) => ({ from, to: null })))
    res.json({ deleted })
  })

  // Clear Trash: permanently deletes everything in an account's Trash, and nothing in any other folder.
  app.post('/api/folders/empty', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const trash = await mailFolders.folderFor(account, 'trash')
    if (!trash || trash !== req.body.path) throw refusal(400, t('Only Trash can be cleared.'))
    // Like every action it runs at the server after the pending ones, so a message moved out of Trash, or restored by
    // undoing its delete, has already left it.
    res.json({ deleted: outbox.empty(account, trash) })
  })

  // The account's auto-reply, stored with its mail (mailbox.ts), or null when its host supports none.
  app.get('/api/autoreply', async (req, res) => res.json(await mailbox.autoReply(getAccount(req.query.account))))

  app.put('/api/autoreply', async (req, res) => {
    const { accountId, ...value } = req.body
    res.json(await mailbox.setAutoReply(getAccount(accountId), value))
  })

  // The account's filters, stored with its mail where the host supports it, else by Dispatch; each change returns them all.
  app.get('/api/filters', async (req, res) => res.json(await mailbox.filters(getAccount(req.query.account))))

  app.post('/api/filters', async (req, res) => res.json(await mailbox.saveFilter(getAccount(req.body.accountId), req.body.rule)))

  app.put('/api/filters/:id', async (req, res) => res.json(await mailbox.saveFilter(getAccount(req.body.accountId), req.body.rule, req.params.id)))

  app.delete('/api/filters/:id', async (req, res) => res.json(await mailbox.deleteFilter(getAccount(req.body.account), req.params.id)))

  // A view is a source's folder, or, with no folder, the inbox of one source or of all accounts. A folder whose copy is
  // complete is answered from the copy (and synced); its cursor is then `cache:` plus the number loaded. A search is also
  // answered from the copy, a page at a time like a folder, with `deeper` set when the server may find more in mail older
  // than the retained plain text, which `deep` requests.
  // Without an account: every account's inbox, or with `role` each account's folder with that role (e.g. Sent), skipping
  // accounts without one. With an account and `role`: that account's folder with the role. Starred, where an account has
  // no such folder, is its starred mail anywhere (`is:starred`); Gmail's Done is its mail outside the inbox (`in:done`);
  // Snoozed is empty until the first snooze creates it.
  app.get('/api/messages', async (req, res) => {
    const { q, deep } = req.query
    // With order=oldest the list starts at a folder's oldest message and pages forward in time.
    const oldest = req.query.order === 'oldest'
    const cursor = req.query.cursor ? JSON.parse(req.query.cursor) : null
    const { all, pathOf, splitOf, queryOf } = await viewOf(req.query)
    const sources = all.filter((source) => !cursor || cursor[source.id])
    const results = await perAccount(q ? 'search' : 'messages', sources, async (source) => {
      const asked = queryOf(source)
      if (asked) return { accountId: source.id, next: null, ...(await source.search(pathOf(source), await withTaskMail(asked), Boolean(deep), cursor?.[source.id])) }
      return { accountId: source.id, ...(await source.page(pathOf(source), cursor?.[source.id], splitOf(source), oldest)) }
    })
    const next = Object.fromEntries(results.filter((r) => r.next).map((r) => [r.accountId, r.next]))
    // How many come after this page, when every account can say.
    const lefts = results.map((r) => r.left ?? (r.next ? undefined : 0))
    // Mail the user snoozed only for themselves (in mail others read too) stays out until it wakes; a search finds it.
    const snoozedHere = q ? () => false : schedule.snoozedHere()
    res.json({
      messages: results.flatMap((r) => r.messages ?? []).filter((m) => !snoozedHere(m)).sort(oldest ? (a, b) => newest(b, a) : newest),
      cursor: Object.keys(next).length ? next : null,
      ...(lefts.every((n) => typeof n === 'number') && { left: lefts.reduce((a, b) => a + b, 0) }),
      errors: results.filter((r) => r.error),
      ...(results.some((r) => r.deeper) && { deeper: true }),
    })
  })

  // Every message of a view or search, not just a page, for acting on all of them: a search covers the copy and the
  // servers, up to EVERY per account, newest first; `more` is set where an account has more.
  app.get('/api/every', async (req, res) => {
    const { q } = req.query
    const { all, pathOf, splitOf, queryOf } = await viewOf(req.query)
    const results = await perAccount(q ? 'search' : 'messages', all, async (source) => {
      const path = pathOf(source)
      const asked = queryOf(source)
      if (asked) {
        const found = await source.search(path, await withTaskMail(asked), false, null, EVERY)
        const deeper = found.deeper ? (await source.search(path, await withTaskMail(asked), true, null, EVERY)).messages : []
        const messages = [...found.messages, ...deeper.filter((m) => !found.messages.some((f) => f.id === m.id || (m.messageId && f.messageId === m.messageId)))]
        return { messages: messages.slice(0, EVERY), more: messages.length > EVERY || found.messages.length === EVERY }
      }
      const messages = []
      let at: number | string | null | undefined
      do {
        const page = await source.page(path, at, splitOf(source), false, EVERY)
        messages.push(...page.messages)
        at = page.next
      } while (at != null && messages.length < EVERY)
      return { messages: messages.slice(0, EVERY), more: at != null }
    })
    // Locally snoozed mail stays out, as in the list, so selecting all doesn't act on it for everyone.
    const snoozedHere = q ? () => false : schedule.snoozedHere()
    res.json({
      messages: results.flatMap((r) => r.messages ?? []).filter((m) => !snoozedHere(m)).sort(newest),
      ...(results.some((r) => r.more) && { more: true }),
      errors: results.filter((r) => r.error),
    })
  })

  /**
   * The sources a view lists, from the UI's `account`, `folder`, `role` and `split`, with each one's folder and split.
   * Without an account: every account's inbox, or with `role` each account's folder with that role (e.g. Sent), skipping
   * accounts without one.
   */
  async function viewOf({ account, folder, role, split, q }: View) {
    // An inbox (one account's or all) lists what its splits leave, or with `split` that split's mail (splits.ts).
    const inbox = !folder && (!role || role === 'inbox') && !q && account !== FEEDS
    const searches = inbox ? await withSplitMail(settings().searches) : []
    const splitOf = (source: Source) => (inbox ? inboxOf(searches, source.id, split, 'account' in source ? identities.addressesOf(source.account) : []) : null)
    // With `role`: each account's folder with that role, or the search standing in for it (roleView).
    const byRole = role && !folder && account !== FEEDS
    const accounts = !account ? listAccounts() : byRole ? [getAccount(account)] : []
    const views = new Map(byRole ? await Promise.all(accounts.map(async (candidate) => [candidate.id, await roleView(candidate, role)] as const)) : [])
    const all = account && !byRole ? [sourceOf(account)] : accounts.filter((candidate) => !byRole || views.get(candidate.id)).map((candidate) => sourceOf(candidate.id))
    const pathOf = (source: Source) => folder ?? views.get(source.id)?.path ?? 'INBOX'
    const queryOf = (source: Source) => [q, views.get(source.id)?.query].filter(Boolean).join(' ') || undefined
    return { all, pathOf, splitOf, queryOf }
  }

  // With `peek`, the reader prefetches a message without opening it and marks it read itself when it is opened; with
  // `whole`, a feed item waits for its full article (feeds.message).
  app.get('/api/message', async (req, res) => {
    const { account, folder, uid, peek, whole } = req.query
    // `writtenTo` helps flag mail that may not be from whom it claims (phishing.ts).
    res.json(await sourceOf(account).message(folder, uid, { peek: peek === '1', whole: whole === '1', writtenTo }))
    if (peek !== '1') withdrawRead([{ accountId: account, folder, uid }])
  })

  // The folder a message's link opens in: in `account` if given, else the first account that has it.
  app.get('/api/where', (req, res) => {
    const { messageId, account } = req.query
    const found = (account ? [account] : cache.accountsWith(messageId)).map((accountId) => ({ accountId, at: cache.whereIs(accountId, messageId) })).find((w) => w.at)
    res.json(found?.at ? { accountId: found.accountId, ...found.at } : null)
  })

  // What a message books; requested again once the calendars change, since Gmail adds its bookings after the mail arrives.
  app.get('/api/bookings', async (req, res) => {
    const { account, folder, uid } = req.query
    const message = await sourceOf(account).message(folder, uid, { peek: true, writtenTo })
    res.json((Object.fromEntries(BOOKED.map((kind) => [kind, message[kind] ?? []])) as Booked))
  })

  // Answers a message's read-receipt request: with `send`, the receipt goes to the requested address from the user's
  // address the message was sent to; either way the message is flagged $MDNSent and noted here so it isn't asked again.
  // `automatically` means the setting sent it, not the user.
  app.post('/api/receipt', async (req, res) => {
    const { accountId, folder, uid, send, automatically = false } = req.body
    const account = getAccount(accountId)
    const parsed = await readMessage(account, folder, uid, { peek: true })
    const asked = askedBy(parsed)
    if (!asked) return res.status(400).json({ error: t('This message asks for no read receipt.') })
    if (send) {
      const own = new Set(identities.ownAddresses().map((a) => a.toLowerCase()))
      const to = [parsed.to, parsed.cc].flat().flatMap((a) => a?.value ?? []).find((p) => own.has(p.address?.toLowerCase() ?? ''))?.address?.toLowerCase()
      const from = await identities.sender(account, to).catch(() => ({ name: account.name, address: account.email }))
      const raw = await receiptFor(parsed, from, { automatically })
      // Not saved to Sent, like other mail apps; Gmail and Microsoft save it there themselves.
      await smtp.deliver(account, raw, { from: from.address, recipients: [asked.address], inReplyTo: parsed.messageId, toSent: false })
    }
    if (parsed.messageId) saveReceipt(parsed.messageId, send ? 'sent' : 'refused')
    await outbox.flag(account, folder, [Number(uid)], '$MDNSent', true).catch((error) => log.warn('receipt: not marked $MDNSent', { account: account.id, error }))
    log.info(send ? 'receipt: sent' : 'receipt: refused', { account: account.id, automatically })
    res.json({ sent: Boolean(send) })
  })

  // The message count of each listed conversation (including replies in Sent or All Mail, excluding drafts), keyed as asked.
  // Omitted when the local copy doesn't hold every folder the conversation spans.
  app.post('/api/sizes', async (req, res) => {
    const sizes: Record<string, number> = {}
    const where: Map<string, string[]> = new Map()
    for (const { key, accountId, folder, threadId, ids } of req.body.conversations ?? []) {
      if (accountId === FEEDS || !cache.isOpen() || !listAccounts().some((candidate) => candidate.id === accountId)) continue
      const account = getAccount(accountId)
      const at = `${accountId}\n${folder}`
      if (!where.has(at)) where.set(at, await finding.conversationFolders(account, folder).catch(() => []))
      const folders = where.get(at) ?? []
      if (!folders.length || !folders.every((p) => cache.folder(accountId, p)?.complete)) continue
      sizes[key] = cachePages.conversation(accountId, folders, { threadId, ids: ids ?? [] }).filter((m) => !m.draft).length
    }
    res.json({ sizes })
  })

  // A conversation, found from the Message-IDs its loaded messages have and reference, or its thread ID.
  app.post('/api/conversation', async (req, res) => {
    const { accountId, folder, threadId, ids } = req.body
    res.json(await sourceOf(accountId).conversation(folder, { threadId, ids: ids ?? [] }))
  })

  // Unsubscribes from the list a message came through (unsubscribe.ts).
  app.post('/api/unsubscribe', async (req, res) => {
    const { accountId, folder, uid } = req.body
    const account = getAccount(accountId)
    res.json(await unsubscribe(account, await finding.listHeaders(account, folder, uid)))
  })

  app.post('/api/flag', async (req, res) => {
    await byFolder(req.body.items, (source, folder, items) => source.setFlag(folder, items.map((item) => item.uid), req.body.flag, req.body.value))
    if (req.body.flag === 'seen' && req.body.value) withdrawRead(req.body.items)
    res.json({})
  })
  // With `conversations` ({ items, ids, threadId } each), their messages the list hasn't loaded move too.
  app.post('/api/move', async (req, res) => res.json({ undo: await moveMail([...req.body.items, ...(await restOf(req.body.conversations ?? []))], req.body.to) }))

  // Adds and removes Gmail labels (given as folder paths) on conversations ({ threadId, ids, subject } each).
  app.post('/api/labels', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const conversations = (req.body.conversations ?? []).map(({ threadId = null, ids = [] }) => ({ threadId, ids }))
    const change = { add: req.body.add ?? [], remove: req.body.remove ?? [] }
    await outbox.label(account, conversations, change, (req.body.conversations ?? []).map((conversation) => conversation.subject ?? ''))
    // The added labels' folders now contain the conversations; their copies pick that up by syncing.
    for (const path of change.add) if (cache.folder(account.id, path)) sync.soon(account, path)
    res.json({})
  })

  app.get('/api/muted', (req, res) => res.json(mute.list()))

  // Mutes conversations ({ items, ids, threadId, subject } each), which marks them done; the response is like /api/move's.
  // With `list` ({ accountId, id, name }), also mutes the mailing list they came through.
  app.post('/api/mute', async (req, res) => {
    if (!Array.isArray(req.body.threads)) throw misfit()
    res.json({ undo: await mute.mute(await withRest(req.body.threads), req.body.list) })
  })

  app.post('/api/unmute', (req, res) => {
    mute.unmute(req.body.threads ?? [], req.body.list)
    res.json({})
  })
}

/** The most messages per account that /api/every takes. */
const EVERY = 10000

/** Comparator: newest first, by arrival or snooze wake-up time. */
const newest = (a: Summary, b: Summary) => (b.woke ?? b.date).localeCompare(a.woke ?? a.date) || b.uid - a.uid
