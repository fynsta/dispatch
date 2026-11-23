import { getAccount } from '../accounts/accounts.ts'
import { answerReceipt } from '../mail/outgoing.ts'
import * as cached from '../mail/cacheReading.ts'
import * as mailbox from '../mail/mailbox.ts'
import * as folderPaths from '../mail/folderpaths.ts'
import { autoReply, setAutoReply } from '../mail/autoreply.ts'
import * as mute from '../mail/mute.ts'
import * as outbox from '../mail/outbox.ts'
import { all as allSources, restOf, sourceOf } from '../mail/sources.ts'
import { moveMail } from '../mail/moving.ts'
import { BOOKED } from '../bookings/kinds.ts'
import { providerOf } from '../mail/providers.ts'
import * as sync from '../mail/sync.ts'
import { conversationSizes, every, pageOf } from '../mail/views.ts'
import { unsubscribe } from '../mail/unsubscribe.ts'
import { t } from '../text/words.ts'
import { perAccount } from '../accounts/peraccount.ts'
import { refusal } from '../refusal.ts'
import { writtenTo } from '../mail/written.ts'
import { byFolder, misfit, withRest, type Context } from './shared.ts'
import type { App, Booked } from '../api/mail.js'
import * as mailFolders from '../mail/folders.ts'
import * as finding from '../mail/finding.ts'

/** Routes for mail: folders, the mailbox's own settings, lists, reading, and message actions (flags, moves, labels, mute). */
export function mailRoutes(app: App, { broadcast, withSplitMail, withTaskMail, withdrawRead }: Context) {
  // The folders of every source: each account's, with its color (set in Gmail, or pending there, or in Dispatch), and the
  // feeds' once one is followed (sources.ts).
  app.get('/api/folders', async (req, res) => {
    res.json(
      await perAccount('folders', allSources(), async (source) => {
        const [folders, kept] = await Promise.all([source.folders(), source.kind === 'mail' ? folderPaths.folderColors(source.account) : {}])
        const colors: Record<string, string> = { ...kept,...(source.kind === 'mail' && outbox.colors(source.id)) }
        return { accountId: source.id, folders: folders.map((folder) => (colors[folder.path] ? { ...folder, color: colors[folder.path] } : folder)) }
      }),
    )
  })

  // A Gmail label's color is set in Gmail in the background; another folder's color is stored in Dispatch.
  app.post('/api/folders/color', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const color = folderPaths.folderColor(req.body.color ?? null)
    if (providerOf(account).labels) outbox.color(account, req.body.path, color)
    else {
      await folderPaths.setFolderColor(account, req.body.path, color)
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
    folderPaths.pathsChanged(account, moved)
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
    folderPaths.pathsChanged(account, deleted.map((from) => ({ from, to: null })))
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
  app.get('/api/autoreply', async (req, res) => res.json(await autoReply(getAccount(req.query.account))))

  app.put('/api/autoreply', async (req, res) => {
    const { accountId, ...value } = req.body
    res.json(await setAutoReply(getAccount(accountId), value))
  })

  // The account's filters, stored with its mail where the host supports it, else by Dispatch; each change returns them all.
  app.get('/api/filters', async (req, res) => res.json(await mailbox.filters(getAccount(req.query.account))))

  app.post('/api/filters', async (req, res) => res.json(await mailbox.saveFilter(getAccount(req.body.accountId), req.body.rule)))

  app.put('/api/filters/:id', async (req, res) => res.json(await mailbox.saveFilter(getAccount(req.body.accountId), req.body.rule, req.params.id)))

  app.delete('/api/filters/:id', async (req, res) => res.json(await mailbox.deleteFilter(getAccount(req.body.account), req.params.id)))

  // A page of a view (views.ts), or every message of it for acting on all of them.
  const listing = { expand: withTaskMail, withSplitMail }
  app.get('/api/messages', async (req, res) => res.json(await pageOf(req.query, listing)))
  app.get('/api/every', async (req, res) => res.json(await every(req.query, listing)))

  // Leaves the message unread: the reader marks it read with POST /api/flag. With `whole`, a feed item waits for its full
  // article (feeds.message).
  app.get('/api/message', async (req, res) => {
    const { account, folder, uid, whole } = req.query
    // `writtenTo` helps flag mail that may not be from whom it claims (phishing.ts).
    res.json(await sourceOf(account).message(folder, uid, { whole: whole === '1', writtenTo }))
  })

  // The message a link opens: in `account` if given, else in the first account that has it.
  app.get('/api/where', (req, res) => {
    const { messageId, account } = req.query
    res.json((account ? [account] : cached.accountsWith(messageId)).map((accountId) => cached.whereIs(accountId, messageId)).find(Boolean) ?? null)
  })

  // What a message books; requested again once the calendars change, since Gmail adds its bookings after the mail arrives.
  app.get('/api/bookings', async (req, res) => {
    const { account, folder, uid } = req.query
    const message = await sourceOf(account).message(folder, uid, { writtenTo })
    res.json((Object.fromEntries(BOOKED.map((kind) => [kind, message[kind] ?? []])) as Booked))
  })

  // Answers a message's read-receipt request (receipts.ts).
  app.post('/api/receipt', async (req, res) => {
    const { accountId, folder, uid, send, automatically = false } = req.body
    await answerReceipt(getAccount(accountId), { folder, uid }, { send: Boolean(send), automatically })
    res.json({ sent: Boolean(send) })
  })

  app.post('/api/sizes', async (req, res) => res.json({ sizes: await conversationSizes(req.body.conversations ?? []) }))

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
  app.post('/api/move', async (req, res) => res.json({ undo: await moveMail([...req.body.items, ...(await restOf(req.body.conversations ?? []))], req.body.to, req.body.forGood === true) }))

  // Adds and removes Gmail labels (given as folder paths) on conversations ({ threadId, ids, subject } each).
  app.post('/api/labels', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const conversations = (req.body.conversations ?? []).map(({ threadId = null, ids = [] }) => ({ threadId, ids }))
    const change = { add: req.body.add ?? [], remove: req.body.remove ?? [] }
    await outbox.label(account, conversations, change, (req.body.conversations ?? []).map((conversation) => conversation.subject ?? ''))
    // The added labels' folders now contain the conversations; their copies pick that up by syncing.
    for (const path of change.add) if (cached.folder(account.id, path)) sync.soon(account, path)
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
