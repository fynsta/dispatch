import { getAccount, listAccounts } from '../accounts/accounts.ts'
import { saveReceipt } from '../mail/receipts.ts'
import { settings } from '../settings.ts'
import * as cache from '../mail/cache.ts'
import * as identities from '../accounts/identities.ts'
import * as log from '../log.ts'
import * as mail from '../mail/mail.ts'
import * as mailbox from '../mail/mailbox.ts'
import * as mute from '../mail/mute.ts'
import * as outbox from '../mail/outbox.ts'
import * as schedule from '../mail/schedule.ts'
import * as smtp from '../mail/send.ts'
import { all as allSources, BOOKED, FEEDS, ownAddresses, restOf, sourceOf } from '../mail/sources.ts'
import { askedBy, receiptFor } from '../mail/receipts.ts'
import { inboxOf } from '../mail/splits.ts'
import * as sync from '../mail/sync.ts'
import { unsubscribe } from '../mail/unsubscribe.ts'
import { t } from '../words.ts'
import { perAccount } from '../accounts/peraccount.ts'
import { byFolder, misfit, withRest, writtenTo } from './shared.ts'

export type Source = ReturnType<typeof sourceOf>
export type Summary = import('../api/mail.js').Summary

/**
 * Mail: folders, the mailbox’s own settings, lists, reading, and what is done to messages (flags, moves, labels, mute).
 */
export function mailRoutes(app: import('../api/mail.js').App, { broadcast, move, page, withSplitMail, withTaskMail, withdrawRead }: import('./shared.ts').Context) {
  // The folders of every source: each account's, with the color each has, in Gmail (or waiting to be) or as set in
  // Dispatch, and the feeds' once one is followed (see sources.js).
  app.get('/api/folders', async (req, res) => {
    res.json(
      await perAccount('folders', allSources(), async (source) => {
        const [folders, kept] = await Promise.all([source.folders(), source.kind === 'mail' ? mailbox.folderColors(source.account) : {}])
        const colors: Record<string, string> = { ...kept,...(source.kind === 'mail' && outbox.colors(source.id)) }
        return { accountId: source.id, folders: folders.map((f) => (colors[f.path] ? { ...f, color: colors[f.path] } : f)) }
      }),
    )
  })

  // A Gmail label's color is set in Gmail behind the answer; another folder's is kept in Dispatch.
  app.post('/api/folders/color', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const color = mailbox.folderColor(req.body.color ?? null)
    if (account.kind === 'google') outbox.color(account, req.body.path, color)
    else {
      await mailbox.setFolderColor(account, req.body.path, color)
      broadcast({ type: 'folders', accountId: account.id })
    }
    res.json({})
  })

  // Folders of the user's own: made in a folder or at the top, renamed or moved into another, deleted with those in them,
  // in the folder list at once, at the server behind (see outbox.js). Each answers with the folders' paths; what names folders by
  // path, such as colors and filters, follows.
  app.post('/api/folders', async (req, res) => res.json({ path: await outbox.makeFolder(getAccount(req.body.accountId), req.body.name, req.body.parent) }))

  app.post('/api/folders/rename', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const { path, moved } = await outbox.renameFolder(account, req.body.path, { name: req.body.name, parent: req.body.parent })
    await mailbox.foldersChanged(account, moved)
    res.json({ path, moved })
  })

  // How many folders and messages deleting a folder, or clearing Trash, takes with it, which the UI asks before it does.
  app.get('/api/folders/size', async (req, res) => {
    const account = getAccount(req.query.account)
    const trash = await mail.folderFor(account, 'trash')
    res.json(await mail.folderSize(account, req.query.path, { own: req.query.path !== trash }))
  })

  app.post('/api/folders/delete', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const deleted = await outbox.deleteFolder(account, req.body.path)
    await mailbox.foldersChanged(account, deleted.map((from) => ({ from, to: null })))
    res.json({ deleted })
  })

  // Clear Trash: deletes everything in an account's Trash for good, and nothing in any other folder.
  app.post('/api/folders/empty', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const trash = await mail.folderFor(account, 'trash')
    if (!trash || trash !== req.body.path) throw Object.assign(new Error(t('Only Trash can be cleared.')), { status: 400 })
    // At the server after what waits before it, as every action is: a message on its way out of Trash, or brought back
    // by undoing its delete, has left it by then.
    res.json({ deleted: outbox.empty(account, trash) })
  })

  // The account's auto-reply, kept with its mail (see mailbox.js), or null where its host takes none.
  app.get('/api/autoreply', async (req, res) => res.json(await mailbox.autoReply(getAccount(req.query.account))))

  app.put('/api/autoreply', async (req, res) => {
    const { accountId, ...value } = req.body
    res.json(await mailbox.setAutoReply(getAccount(accountId), value))
  })

  // The account's filters, kept with its mail where its host can, else by Dispatch; each change answers with them all.
  app.get('/api/filters', async (req, res) => res.json(await mailbox.filters(getAccount(req.query.account))))

  app.post('/api/filters', async (req, res) => res.json(await mailbox.saveFilter(getAccount(req.body.accountId), req.body.rule)))

  app.put('/api/filters/:id', async (req, res) => res.json(await mailbox.saveFilter(getAccount(req.body.accountId), req.body.rule, req.params.id)))

  app.delete('/api/filters/:id', async (req, res) => res.json(await mailbox.deleteFilter(getAccount(req.body.account), req.params.id)))

  // A view is a source's folder, or with no folder the inbox of one source or of all the accounts. A folder whose copy is
  // complete answers from it, and syncs; its cursor is then `cache:` and how many have loaded. A search answers from the
  // copy too, a page at a time as a folder does, with `deeper` when the server may find more, in mail older than the plain
  // text kept, which `deep` asks it for.
  // Without an account, every account's inbox, or with `role` each account's folder with that role, such as Sent; an
  // account without one is left out. With an account and `role`, that account's folder with the role. Starred, where an
  // account has no folder for it, is its starred mail wherever it is, found as `is:starred` finds it; Snoozed, before the
  // first snooze makes it, is empty.
  app.get('/api/messages', async (req, res) => {
    const { q, deep } = req.query
    // Oldest first, the list starts at a folder's oldest and pages forward in time.
    const oldest = req.query.order === 'oldest'
    const cursor = req.query.cursor ? JSON.parse(req.query.cursor) : null
    const { all, pathOf, splitOf, queryOf } = await viewOf(req.query)
    const sources = all.filter((s) => !cursor || cursor[s.id])
    const results = await perAccount(q ? 'search' : 'messages', sources, async (source) => {
      const asked = queryOf(source)
      if (asked) return { accountId: source.id, next: null, ...(await source.search(pathOf(source), await withTaskMail(asked), Boolean(deep), cursor?.[source.id])) }
      return { accountId: source.id, ...(await source.page(pathOf(source), cursor?.[source.id], splitOf(source), oldest)) }
    })
    const next = Object.fromEntries(results.filter((r) => r.next).map((r) => [r.accountId, r.next]))
    // How many come after this page, where every account could say.
    const lefts = results.map((r) => r.left ?? (r.next ? undefined : 0))
    // What the user snoozed for themselves alone, in mail others read too, stays out until it wakes; a search finds it.
    const snoozedHere = q ? () => false : schedule.snoozedHere()
    res.json({
      messages: results.flatMap((r) => r.messages ?? []).filter((m) => !snoozedHere(m)).sort(oldest ? (a, b) => newest(b, a) : newest),
      cursor: Object.keys(next).length ? next : null,
      ...(lefts.every((n) => typeof n === 'number') && { left: lefts.reduce((a, b) => a + b, 0) }),
      errors: results.filter((r) => r.error),
      ...(results.some((r) => r.deeper) && { deeper: true }),
    })
  })

  // Every message a view or a search has, not a page of it, for acting on all of them: what a search finds in the copy
  // and on the servers both, up to EVERY an account, newest first; `more` where an account has more than that.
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
    // What the user snoozed for themselves alone stays out, as in the list, so that picking all does not take it for everyone.
    const snoozedHere = q ? () => false : schedule.snoozedHere()
    res.json({
      messages: results.flatMap((r) => r.messages ?? []).filter((m) => !snoozedHere(m)).sort(newest),
      ...(results.some((r) => r.more) && { more: true }),
      errors: results.filter((r) => r.error),
    })
  })

  /**
   * The sources a view lists, from `account`, `folder`, `role` and `split` as the UI asks for them, with each one's folder
   * and split. Without an account, every account's inbox, or with `role` each account's folder with that role, such as
   * Sent; an account without one is left out.
   */
  async function viewOf({ account, folder, role, split, q }: import('../api/mail.js').View) {
    // An inbox, one account's or all of them, lists what its splits leave, or with `split` that split's mail (splits.js).
    const inbox = !folder && (!role || role === 'inbox') && !q && account !== FEEDS
    const searches = inbox ? await withSplitMail(settings().searches) : []
    const splitOf = (source: Source) => (inbox ? inboxOf(searches, source.id, split, 'account' in source ? identities.addressesOf(source.account) : []) : null)
    // With an account and `role`, that account's folder with the role.
    const byRole = role && !folder && account !== FEEDS
    const accounts = !account ? listAccounts() : byRole ? [getAccount(account)] : []
    const paths = byRole ? await Promise.all(accounts.map((a) => mail.folderFor(a, role).catch(() => undefined))) : []
    const all = account && !byRole ? [sourceOf(account)] : accounts.map((a) => sourceOf(a.id)).filter((s, i) => !role || paths[i] || role === 'starred')
    const found = (source: Source) => (byRole ? paths[accounts.findIndex((a) => a.id === source.id)] : undefined)
    const pathOf = (source: Source) => folder ?? found(source) ?? 'INBOX'
    // Starred, where an account has no folder for it, is its starred mail wherever it is, found as `is:starred` finds it.
    const queryOf = (source: Source) => (byRole && !found(source) ? [q, 'is:starred'].filter(Boolean).join(' ') : q)
    return { all, pathOf, splitOf, queryOf }
  }

  // With `peek`, the reader fetches a message before it is opened, and marks it read itself when it is; with `whole`, a feed's
  // item waits for its article (see feeds.message).
  app.get('/api/message', async (req, res) => {
    const { account, folder, uid, peek, whole } = req.query
    // Whom the user has written to tells mail that may not be from whom it says; see phishing.js.
    res.json(await sourceOf(account).message(folder, uid, { peek: peek === '1', whole: whole === '1', writtenTo }))
    if (peek !== '1') withdrawRead([{ accountId: account, folder, uid }])
  })

  // The folder a message's link opens it in, in `account` if given, else the first account that has it.
  app.get('/api/where', (req, res) => {
    const { messageId, account } = req.query
    const found = (account ? [account] : cache.accountsWith(messageId)).map((accountId) => ({ accountId, at: cache.whereIs(accountId, messageId) })).find((w) => w.at)
    res.json(found?.at ? { accountId: found.accountId, ...found.at } : null)
  })

  // What a message books, asked again once the calendars have changed, as Gmail puts its bookings there after it comes.
  app.get('/api/bookings', async (req, res) => {
    const { account, folder, uid } = req.query
    const message = await sourceOf(account).message(folder, uid, { peek: true, writtenTo })
    res.json((Object.fromEntries(BOOKED.map((kind) => [kind, message[kind] ?? []])) as import('../api/mail.js').Booked))
  })

  // Answers a message's request for a read receipt: with `send`, the receipt goes to where it asks, from the user's address
  // the message was written to; either way it is marked $MDNSent, and noted here, so it isn't asked again. `automatically`
  // when the setting sent it, not the user.
  app.post('/api/receipt', async (req, res) => {
    const { accountId, folder, uid, send, automatically = false } = req.body
    const account = getAccount(accountId)
    const parsed = await mail.message(account, folder, uid, { peek: true })
    const asked = askedBy(parsed)
    if (!asked) return res.status(400).json({ error: t('This message asks for no read receipt.') })
    if (send) {
      const own = new Set(ownAddresses().map((a) => a.toLowerCase()))
      const to = [parsed.to, parsed.cc].flat().flatMap((a) => a?.value ?? []).find((p) => own.has(p.address?.toLowerCase() ?? ''))?.address?.toLowerCase()
      const from = await identities.sender(account, to).catch(() => ({ name: account.name, address: account.email }))
      const raw = await receiptFor(parsed, from, { automatically })
      // Not kept in Sent, as other mail apps don't; Gmail and Microsoft keep it there themselves.
      await smtp.deliver(account, raw, { from: from.address, recipients: [asked.address], inReplyTo: parsed.messageId, toSent: false })
    }
    if (parsed.messageId) saveReceipt(parsed.messageId, send ? 'sent' : 'refused')
    await outbox.flag(account, folder, [Number(uid)], '$MDNSent', true).catch((error) => log.warn('receipt: not marked $MDNSent', { account: account.id, error }))
    log.info(send ? 'receipt: sent' : 'receipt: refused', { account: account.id, automatically })
    res.json({ sent: Boolean(send) })
  })

  // How many messages each of the list's conversations has, its answers in Sent or All Mail and the like too, drafts aside,
  // by the key each was asked with; where the copy on this Mac doesn't have all of where they are, it isn't said.
  app.post('/api/sizes', async (req, res) => {
    const sizes: Record<string, number> = {}
    const where: Map<string, string[]> = new Map()
    for (const { key, accountId, folder, threadId, ids } of req.body.conversations ?? []) {
      if (accountId === FEEDS || !cache.isOpen() || !listAccounts().some((a) => a.id === accountId)) continue
      const account = getAccount(accountId)
      const at = `${accountId}\n${folder}`
      if (!where.has(at)) where.set(at, await mail.conversationFolders(account, folder).catch(() => []))
      const folders = where.get(at) ?? []
      if (!folders.length || !folders.every((p) => cache.folder(accountId, p)?.complete)) continue
      sizes[key] = cache.conversation(accountId, folders, { threadId, ids: ids ?? [] }).filter((m) => !m.draft).length
    }
    res.json({ sizes })
  })

  // A conversation, from the Message-IDs its loaded messages have and refer to, or its thread ID.
  app.post('/api/conversation', async (req, res) => {
    const { accountId, folder, threadId, ids } = req.body
    res.json(await sourceOf(accountId).conversation(folder, { threadId, ids: ids ?? [] }))
  })

  // Unsubscribes from the list a message came through; see unsubscribe.js for how.
  app.post('/api/unsubscribe', async (req, res) => {
    const { accountId, folder, uid } = req.body
    const account = getAccount(accountId)
    res.json(await unsubscribe(account, await mail.listHeaders(account, folder, uid)))
  })

  app.post('/api/flag', async (req, res) => {
    await byFolder(req.body.items, (source, folder, items) => source.setFlag(folder, items.map((item) => item.uid), req.body.flag, req.body.value))
    if (req.body.flag === 'seen' && req.body.value) withdrawRead(req.body.items)
    res.json({})
  })
  // With `conversations`, { items, ids, threadId } each, the messages of those the list has not loaded go too.
  app.post('/api/move', async (req, res) => res.json({ undo: await move([...req.body.items, ...(await restOf(req.body.conversations ?? []))], req.body.to) }))

  // Adds Gmail labels to conversations, { threadId, ids, subject } each, and takes others off, by their folders' paths.
  app.post('/api/labels', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const conversations = (req.body.conversations ?? []).map(({ threadId = null, ids = [] }) => ({ threadId, ids }))
    const change = { add: req.body.add ?? [], remove: req.body.remove ?? [] }
    await outbox.label(account, conversations, change, (req.body.conversations ?? []).map((c) => c.subject ?? ''))
    // The folders of the labels added have the conversations now, which their copies get by syncing.
    for (const path of change.add) if (cache.folder(account.id, path)) sync.soon(account, path)
    res.json({})
  })

  app.get('/api/muted', (req, res) => res.json(mute.list()))

  // Mutes conversations, { items, ids, threadId, subject } each, which marks them done; answers like /api/move. With
  // `list`, { accountId, id, name }, mutes the list they came through.
  app.post('/api/mute', async (req, res) => {
    if (!Array.isArray(req.body.threads)) throw misfit()
    res.json({ undo: await mute.mute(await withRest(req.body.threads), req.body.list) })
  })

  app.post('/api/unmute', (req, res) => {
    mute.unmute(req.body.threads ?? [], req.body.list)
    res.json({})
  })
}

/** The most messages of an account that acting on everything a view or search has takes (/api/every). */
const EVERY = 10000

/** Newest first, by when a message came or woke from snoozing. */
const newest = (a: Summary, b: Summary) => (b.woke ?? b.date).localeCompare(a.woke ?? a.date) || b.uid - a.uid
