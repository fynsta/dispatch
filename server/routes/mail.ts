import { getAccount } from '../accounts/accounts.ts'
import { withSplitMail, withTaskMail } from '../expandedQueries.ts'
import { byFolder, listedAt } from '../mail/listed.ts'
import { refusal } from '../refusal.ts'
import { t } from '../text/words.ts'
import { answerReceipt } from '../mail/outgoing.ts'
import { deleteFiles, undeleteFiles } from '../mail/deletedfiles.ts'
import * as cached from '../mail/cacheReading.ts'
import * as mailbox from '../mail/mailbox.ts'
import { autoReply, setAutoReply } from '../mail/autoreply.ts'
import * as mute from '../mail/mute.ts'
import * as outbox from '../mail/outbox.ts'
import { restOf, shownSources, sourceOf } from '../mail/sources.ts'
import { downloadingAccounts } from '../mail/downloading.ts'
import { copyMail, labelMail, moveMail, moveToNamed, PartlyMoved } from '../mail/moving.ts'
import { bookedIn } from '../bookings/kinds.ts'
import { conversationSizes, every, pageOf } from '../mail/views.ts'
import { unsubscribe } from '../mail/unsubscribe.ts'
import { perAccount } from '../accounts/peraccount.ts'
import { misfit, withRest, type Context } from './shared.ts'
import * as folderEdits from '../mail/folderedits.ts'
import * as categories from '../mail/categories.ts'
import * as finding from '../mail/finding.ts'
import { routes, type Conversation, type Item, type Moved, type Moves } from '../api/mail.ts'
import { serving } from './serving.ts'
import type { Express } from 'express'

export function mailRoutes(server: Express, { withdrawRead, broadcast }: Context) {
  const app = serving(server, routes)
  app.get('/api/folders', async (req, res) => {
    res.json(
      await perAccount('folders', shownSources(), async (source) => {
        const [folders, labels] = await Promise.all([source.folders(), source.labels?.()])
        return { accountId: source.id, folders, ...(labels && { labels }) }
      }),
    )
  })

  const categoriesChanged = (accountId: string) => broadcast({ type: 'folders', accountId })

  app.post('/api/categories', async (req, res) => {
    await categories.makeCategory(getAccount(req.body.accountId), req.body.name, req.body.color ?? null)
    categoriesChanged(req.body.accountId)
    res.json({})
  })

  app.patch('/api/categories', async (req, res) => {
    const { accountId, name, ...change } = req.body
    await categories.changeCategory(getAccount(accountId), name, change)
    categoriesChanged(accountId)
    res.json({})
  })

  app.delete('/api/categories', async (req, res) => {
    await categories.deleteCategory(getAccount(req.body.accountId), req.body.name)
    categoriesChanged(req.body.accountId)
    res.json({})
  })

  app.post('/api/folders/color', async (req, res) => {
    await outbox.colorFolder(getAccount(req.body.accountId), req.body.path, req.body.color ?? null)
    res.json({})
  })

  app.post('/api/folders', async (req, res) => res.json({ path: await outbox.makeFolder(getAccount(req.body.accountId), req.body.name, req.body.parent) }))

  app.post('/api/folders/done', async (req, res) => res.json({ path: await outbox.doneFolder(getAccount(req.body.accountId)) }))

  app.post('/api/folders/rename', async (req, res) => {
    res.json(await outbox.renameFolder(getAccount(req.body.accountId), req.body.path, { name: req.body.name, parent: req.body.parent }))
  })

  app.get('/api/folders/size', async (req, res) => {
    res.json(await folderEdits.folderSize(getAccount(req.query.account), req.query.path))
  })

  app.post('/api/folders/delete', async (req, res) => {
    res.json({ deleted: await outbox.deleteFolder(getAccount(req.body.accountId), req.body.path) })
  })

  app.post('/api/folders/empty', async (req, res) => {
    res.json({ deleted: await outbox.emptyTrash(getAccount(req.body.accountId), req.body.path) })
  })

  app.get('/api/autoreply', async (req, res) => res.json(await autoReply(getAccount(req.query.account))))

  app.put('/api/autoreply', async (req, res) => {
    const { accountId, ...value } = req.body
    res.json(await setAutoReply(getAccount(accountId), value))
  })

  app.get('/api/filters', async (req, res) => res.json(await mailbox.filters(getAccount(req.query.account))))

  app.post('/api/filters', async (req, res) => res.json(await mailbox.saveFilter(getAccount(req.body.accountId), req.body.rule)))

  app.put('/api/filters/:id', async (req, res) => res.json(await mailbox.saveFilter(getAccount(req.body.accountId), req.body.rule, req.params.id)))

  app.delete('/api/filters/:id', async (req, res) => res.json(await mailbox.deleteFilter(getAccount(req.body.account), req.params.id)))

  const listing = { expand: withTaskMail, withSplitMail }
  app.get('/api/messages', async (req, res) => res.json(await pageOf(req.query, listing)))
  app.get('/api/every', async (req, res) => res.json(await every(req.query, listing)))

  app.get('/api/message', async (req, res) => {
    const { account, folder, uid, whole } = req.query
    res.json(await sourceOf(account).message(folder, uid, { whole: whole === '1' }))
  })

  const itemOf = (id: string) => {
    const at = listedAt(id)
    if (!at) throw refusal(400, t('That isn’t a message ID.'))
    return at
  }

  app.get('/api/cli/message', async (req, res) => {
    const at = itemOf(req.query.id)
    res.json(await sourceOf(at.accountId).message(at.folder, at.uid))
  })

  app.post('/api/cli/move', async (req, res) => {
    const { ids, to } = req.body
    if (!ids.length || !to) throw misfit()
    await moveToNamed(ids.map(itemOf), to)
    res.json({ moved: ids.length })
  })

  app.get('/api/where', (req, res) => res.json(cached.placeOf(req.query.messageId, req.query.account)))

  app.get('/api/bookings', async (req, res) => {
    const { account, folder, uid } = req.query
    res.json(bookedIn(await sourceOf(account).message(folder, uid)))
  })

  app.post('/api/receipt', async (req, res) => {
    const { accountId, folder, uid, send, automatically = false } = req.body
    await answerReceipt(getAccount(accountId), { folder, uid }, { send, automatically })
    res.json({ sent: send })
  })

  app.post('/api/sizes', async (req, res) => res.json({ sizes: await conversationSizes(req.body.conversations) }))

  app.post('/api/conversation', async (req, res) => {
    const { accountId, folder, threadId, ids } = req.body
    res.json(await sourceOf(accountId).conversation(folder, { threadId, ids: ids ?? [] }))
  })

  app.post('/api/conversation/trashed', async (req, res) => {
    const { accountId, folder, threadId, ids } = req.body
    res.json(await sourceOf(accountId).trashed(folder, { threadId, ids: ids ?? [] }))
  })

  app.post('/api/unsubscribe', async (req, res) => {
    const { accountId, folder, uid } = req.body
    const account = getAccount(accountId)
    res.json(await unsubscribe(account, await finding.listHeaders(account, folder, uid)))
  })

  app.post('/api/flag', async (req, res) => {
    const { items: flagged, flag, value } = req.body
    for (const { accountId, folder, items } of byFolder(flagged)) await sourceOf(accountId).setFlag(folder, items.map((item) => item.uid), flag, value)
    if (flag === 'seen' && value) withdrawRead(flagged)
    res.json({})
  })
  app.post('/api/read-all', async (req, res) => {
    const { accountId, folder = 'INBOX' } = req.body
    const source = sourceOf(accountId)
    const uids = await source.unreadUids(folder)
    await source.setFlag(folder, uids, 'seen', true)
    const items = uids.map((uid) => ({ accountId, folder, uid }))
    withdrawRead(items)
    broadcast({ type: 'mail', accountId })
    res.json({ items })
  })
  app.post('/api/refresh', async (req, res) => {
    const { accountId, folder } = req.body
    await sourceOf(accountId).refresh(folder)
    res.json({})
  })

  const wholeOf = async ({ items, conversations = [] }: { items: Item[]; conversations?: Conversation[] }) => [...items, ...(await restOf(conversations))]

  const movesOf = (moving: Promise<Moved[]>): Promise<Moves> =>
    moving.then(
      (undo) => ({ undo }),
      (error) => {
        if (error instanceof PartlyMoved) return { undo: error.undo, left: { messages: error.left, error: error.message } }
        throw error
      },
    )

  app.post('/api/copy', async (req, res) => res.json(await movesOf(copyMail(await wholeOf(req.body), req.body.to))))

  app.post('/api/move', async (req, res) => res.json(await movesOf(moveMail(await wholeOf(req.body), req.body.to, req.body.forGood))))

  app.post('/api/files/delete', async (req, res) => {
    const { item, files } = req.body
    res.json(await deleteFiles(getAccount(item.accountId), item, files))
  })

  app.post('/api/files/undelete', async (req, res) => {
    await undeleteFiles(getAccount(req.body.copy.accountId), req.body)
    res.json({})
  })

  app.post('/api/labels', async (req, res) => {
    await labelMail(getAccount(req.body.accountId), req.body.conversations, { add: req.body.add, remove: req.body.remove })
    res.json({})
  })

  app.get('/api/downloading', (req, res) => res.json(downloadingAccounts()))

  app.get('/api/muted', (req, res) => res.json(mute.muted()))

  app.post('/api/mute', async (req, res) => {
    res.json({ undo: await mute.mute(await withRest(req.body.threads)) })
  })

  app.post('/api/mute-list', async (req, res) => {
    res.json({ undo: await mute.muteList(req.body.list, await withRest(req.body.threads)) })
  })

  app.post('/api/unmute', (req, res) => {
    mute.unmute(req.body.threads)
    res.json({})
  })

  app.post('/api/unmute-list', (req, res) => {
    mute.unmuteList(req.body.list)
    res.json({})
  })
}
