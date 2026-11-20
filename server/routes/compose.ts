import { firstOf, getAccount, listAccounts } from '../accounts/accounts.ts'
import { jobs } from '../mail/schedule.ts'
import { draftAt } from '../mail/drafts.ts'
import * as kept from '../mail/kept.ts'
import * as log from '../log.ts'
import * as outbox from '../mail/outbox.ts'
import { upload } from '../mail/cloudfiles.ts'
import { closedTo, documentName } from '../mail/doclinks.ts'
import * as schedule from '../mail/schedule.ts'
import * as templates from '../mail/templates.ts'
import { t } from '../text/words.ts'
import { deleteDrafts, newestCopy, saveDraft, sendNow, undeleteDrafts } from '../mail/outgoing.ts'
import { isTime } from '../text/dates.ts'
import type { Context } from './shared.ts'
import type { App, Saved } from '../api/compose.js'
import * as connections from '../mail/connections.ts'

/** Routes for writing: drafts, kept drafts, templates, sending and the outbox, and the names and access of linked files. */
export function composeRoutes(app: App, { broadcast }: Context) {
  // The name of the shared document a link pasted into the composer points to, looked up through the message's account first, then the others.
  app.get('/api/links/name', async (req, res) => {
    res.json({ name: await documentName(String(req.query.url ?? ''), firstOf(listAccounts(), req.query.account)) })
  })

  // Documents linked in a message that some recipients may not be able to open, checked through the message's account first, then the others.
  app.post('/api/links/access', async (req, res) => {
    const links = (req.body.links ?? []).map(String)
    const recipients = (req.body.recipients ?? []).map(String)
    res.json({ closed: await closedTo(links, recipients, firstOf(listAccounts(), req.body.account)) })
  })

  // Uploads a file too large to send to the account's Drive or OneDrive, so a link can replace it.
  app.post('/api/cloud/upload', async (req, res) => {
    const { filename, contentType, content } = req.body
    res.json(await upload(getAccount(String(req.body.account)), { filename: String(filename), contentType: String(contentType || 'application/octet-stream'), content: Buffer.from(String(content), 'base64') }))
  })

  // A saved draft, to continue writing it.
  app.get('/api/draft', async (req, res) => {
    const { account, folder, uid } = req.query
    res.json(await draftAt(getAccount(account), { folder, uid }))
  })

  // Saves a draft in its account's Drafts folder, replacing the previously saved version, and returns where it is now.
  // Every window updates its Drafts count at once and marks the conversation the draft answers.
  app.post('/api/drafts', async (req, res) => {
    const location = await saveDraft(req.body)
    for (const accountId of new Set(([location.accountId, req.body.saved?.accountId].filter(Boolean) as string[]))) broadcast({ type: 'mail', accountId })
    res.json(location)
  })

  // Drafts kept on this Mac while being written, until Drafts takes them (kept.ts).
  app.get('/api/kept', (req, res) =>
    res.json(
      kept
        .list()
        .filter((entry) => !entry.open)
        .map(({ id, draft, at, error }) => ({ id, accountId: draft.accountId, to: draft.to ?? '', subject: draft.subject ?? '', at, error: error ?? null })),
    ),
  )
  app.post('/api/kept', (req, res) => {
    const { id, draft, open } = req.body
    // If it was already sent, the schedule holds it until the undo delay ends; keeping it here too would put it in Drafts after a quit.
    if (jobs().some((job) => job.kind === 'send' && job.held && job.draft.kept === id)) return res.json({})
    kept.keep(id, { ...draft, kept: id }, { open: open !== false })
    if (open === false) broadcast({ type: 'kept' })
    res.json({})
  })
  // Reopens it in a composer, which saves it from then on.
  app.post('/api/kept/:id/open', (req, res) => {
    const found = kept.list().find((entry) => entry.id === req.params.id)
    if (!found) return res.status(404).json({ error: t('That draft is in Drafts by now.') })
    kept.keep(found.id, found.draft)
    broadcast({ type: 'kept' })
    res.json(found.draft)
  })
  app.delete('/api/kept/:id', (req, res) => {
    kept.forget(req.params.id)
    broadcast({ type: 'kept' })
    res.json({})
  })

  // Called when the composer closes; the copy is deleted after any in-flight save has produced the newest one.
  app.post('/api/drafts/discard', (req, res) => {
    const { kept: id, ...saved } = req.body
    newestCopy(id, saved.accountId ? (saved as Saved) : null)
      .then((copy) => copy && outbox.discard(getAccount(copy.accountId), copy))
      .catch((error) => log.warn('drafts: could not discard a draft', { error }))
    res.json({})
  })

  // Deleting drafts, until Undo (outgoing.ts).
  app.post('/api/drafts/delete', async (req, res) => res.json({ undo: await deleteDrafts(req.body.items ?? []) }))
  app.post('/api/drafts/undelete', async (req, res) => {
    const restored = await undeleteDrafts(req.body.undo)
    if (!restored) return res.status(404).json({ error: t('That can’t be undone.') })
    for (const accountId of new Set(restored.map((draft) => draft.accountId))) broadcast({ type: 'mail', accountId })
    res.json({ restored })
  })

  // Templates (messages to start from), with their files (templates.ts). The list omits the file contents.
  app.get('/api/templates', (req, res) => res.json(templates.list()))
  app.get('/api/templates/:id', (req, res) => {
    const template = templates.get(req.params.id)
    if (!template) return res.status(404).json({ error: t('That template no longer exists.') })
    res.json(template)
  })
  app.post('/api/templates', (req, res) => res.json(templates.save(req.body.name, req.body.draft ?? {})))
  app.patch('/api/templates/:id', (req, res) => (templates.rename(req.params.id, req.body.name), res.json(templates.list())))
  app.delete('/api/templates/:id', (req, res) => (templates.remove(req.params.id), res.json(templates.list())))

  // Sends a message. With `after` (milliseconds) it is held by the schedule under `id` for the undo delay, which
  // /api/unschedule can cancel, and still goes if Dispatch quits meanwhile. Responds once it was sent or is queued for
  // its server.
  app.post('/api/send', async (req, res) => {
    const { id, after, ...draft } = req.body
    if (draft.remind && !isTime(draft.remind)) return res.status(400).json({ error: t('That is not a time.') })
    getAccount(draft.accountId)
    if (after === undefined) return res.json(await sendNow(draft))
    if (!(Number.isFinite(after) && after >= 0 && after <= 60_000) || typeof id !== 'string' || !id) return res.status(400).json({ error: t('That is not a time.') })
    // A demo's page runs DISPATCH_TIME_SCALE times faster than this clock (scripts/demo/run.sh); `after` is in page time.
    const at = new Date(Date.now() + after / (Number(process.env.DISPATCH_TIME_SCALE) || 1)).toISOString()
    // The schedule owns it now; the local kept copy would only end up in Drafts beside it after a quit.
    if (draft.kept) kept.forget(draft.kept)
    const going = schedule.hold(id, draft, at)
    res.on('close', () => res.writableFinished || schedule.release(id))
    res.json(await going)
  })

  // What is queued for unreachable servers, and which accounts are offline (outbox.ts).
  app.get('/api/outbox', (req, res) => res.json(outbox.list()))

  // Cancels a queued action; the copy returns to how it was before.
  app.post('/api/outbox/cancel', (req, res) => {
    if (!outbox.cancel(req.body.id)) return res.status(404).json({ error: t('That is done already.') })
    res.json({})
  })

  // Retries the offline accounts now instead of waiting for the next half-minute retry.
  app.post('/api/outbox/retry', async (req, res) => {
    const accounts = listAccounts().filter((account) => outbox.holding(account.id))
    const results = await Promise.allSettled(accounts.map((account) => (outbox.waits(account.id) ? outbox.flush(account.id) : connections.reconnect(account))))
    res.json({ offline: accounts.filter((account, index) => results[index].status === 'rejected').map((account) => account.id) })
  })
}