import { firstOf, getAccount, listAccounts } from '../accounts/accounts.ts'
import { draftAt } from '../mail/drafts.ts'
import * as kept from '../mail/kept.ts'
import * as log from '../log.ts'
import * as outbox from '../mail/outbox.ts'
import { upload } from '../mail/cloudfiles.ts'
import { fileType } from '../mail/filekinds.ts'
import { closedTo, documentName } from '../mail/doclinks.ts'
import * as schedule from '../mail/schedule.ts'
import * as templates from '../mail/templates.ts'
import { t } from '../text/words.ts'
import { deleteDrafts, newestCopy, saveDraft, sendNow, undeleteDrafts } from '../mail/outgoing.ts'
import { refusal } from '../refusal.ts'
import { mailCutOff } from '../net/reach.ts'
import { identitiesByAccount, misfit, needsTime, type Context } from './shared.ts'
import { defaultSendingAccountOf } from '../accounts/sending.ts'
import { senderNamed } from '../system/dispatchLinks.ts'
import { settings } from '../settings.ts'
import { routes, type Draft, type Saved, type Sent } from '../api/compose.ts'
import { serving } from './serving.ts'
import type { Res } from '../api/routes.ts'
import type { Express } from 'express'
import { MINUTE_MS } from '../text/dates.ts'

export function composeRoutes(server: Express, { broadcast }: Context) {
  const app = serving(server, routes)
  app.get('/api/links/name', async (req, res) => {
    res.json({ name: await documentName(req.query.url, firstOf(listAccounts(), req.query.account)) })
  })

  app.post('/api/links/access', async (req, res) => {
    const { links, recipients, account } = req.body
    res.json({ closed: await closedTo(links, recipients, firstOf(listAccounts(), account)) })
  })

  app.post('/api/cloud/upload', async (req, res) => {
    const { account, filename, contentType, content } = req.body
    res.json(await upload(getAccount(account), { filename, contentType: fileType(contentType), content: Buffer.from(content, 'base64') }))
  })

  app.get('/api/draft', async (req, res) => {
    const { account, folder, uid } = req.query
    res.json(await draftAt(getAccount(account), { folder, uid }))
  })

  app.post('/api/drafts', async (req, res) => {
    const location = await saveDraft(req.body)
    for (const accountId of new Set(([location.accountId, req.body.saved?.accountId].filter(Boolean) as string[]))) broadcast({ type: 'mail', accountId })
    res.json(location)
  })

  app.get('/api/kept', (req, res) => res.json(kept.closed()))
  app.post('/api/kept', (req, res) => {
    const { id, draft, open } = req.body
    if (schedule.holds(id)) return res.json({})
    kept.keep(id, { ...draft, kept: id }, { open, page: req.get('x-dispatch-page') })
    if (open === false) broadcast({ type: 'kept' })
    res.json({})
  })
  app.post('/api/kept/:id/open', (req, res) => {
    const found = kept.list().find((entry) => entry.id === req.params.id)
    if (!found) throw refusal(404, t('That draft is in Drafts by now.'))
    kept.keep(found.id, found.draft, { page: req.get('x-dispatch-page') })
    broadcast({ type: 'kept' })
    res.json(found.draft)
  })
  app.delete('/api/kept/:id', (req, res) => {
    kept.forget(req.params.id)
    broadcast({ type: 'kept' })
    res.json({})
  })

  app.post('/api/drafts/discard', (req, res) => {
    const { kept: id, ...saved } = req.body
    newestCopy(id, saved.accountId ? (saved as Saved) : null)
      .then((copy) => copy && outbox.discard(getAccount(copy.accountId), copy))
      .catch((error) => log.warn('drafts: could not discard a draft', { error }))
    res.json({})
  })

  app.post('/api/drafts/delete', async (req, res) => res.json({ undo: await deleteDrafts(req.body.items) }))
  app.post('/api/drafts/undelete', async (req, res) => {
    const undone = await undeleteDrafts(req.body.undo)
    if (!undone) throw refusal(404, t('That can’t be undone.'))
    for (const accountId of new Set(undone.restored.map((draft) => draft.accountId))) broadcast({ type: 'mail', accountId })
    if (undone.failure) throw undone.failure
    res.json({ restored: undone.restored })
  })

  app.get('/api/templates', (req, res) => res.json(templates.list()))
  app.get('/api/templates/:id', (req, res) => {
    const template = templates.get(req.params.id)
    if (!template) throw refusal(404, t('That template no longer exists.'))
    res.json(template)
  })
  app.post('/api/templates', (req, res) => res.json(templates.save(req.body.name, req.body.draft)))
  app.patch('/api/templates/:id', (req, res) => (templates.rename(req.params.id, req.body.name), res.json(templates.list())))
  app.delete('/api/templates/:id', (req, res) => (templates.remove(req.params.id), res.json(templates.list())))

  const senderOf = async (name: string | undefined) => {
    const accounts = listAccounts()
    if (!name) {
      const account = defaultSendingAccountOf(accounts, settings().defaultSendingAccount)
      if (!account) throw refusal(404, t('Dispatch has no account to send from.'))
      return { account }
    }
    const sender = senderNamed(accounts, await identitiesByAccount(), name)
    if (!sender) throw refusal(404, t('Dispatch has no account or address {name} to send from.', { name }))
    return sender
  }

  const send = async (draft: Draft, id: string | undefined, after: number | undefined, res: Res<Sent>) => {
    if (draft.remind) needsTime(draft.remind)
    getAccount(draft.accountId)
    if (after === undefined) return res.json(await sendNow(draft))
    if (!(after >= 0 && after <= MINUTE_MS) || !id) throw misfit()
    // A demo's page runs DISPATCH_TIME_SCALE times faster than this clock, and `after` is in page time.
    const at = new Date(Date.now() + after / (Number(process.env.DISPATCH_TIME_SCALE) || 1)).toISOString()
    if (draft.kept) kept.forget(draft.kept)
    const going = schedule.hold(id, draft, at)
    res.on('close', () => res.writableFinished || schedule.release(id))
    res.json(await going)
  }

  app.post('/api/send', async (req, res) => {
    const { id, after, ...draft } = req.body
    await send(draft, id, after, res)
  })

  app.post('/api/cli/send', async (req, res) => {
    const { from, id, after, ...draft } = req.body
    const sender = await senderOf(from)
    await send({ ...draft, accountId: sender.account.id, ...(sender.from && { from: sender.from }) }, id, after, res)
  })

  app.get('/api/outbox', (req, res) => res.json(outbox.list()))

  app.post('/api/outbox/cancel', async (req, res) => {
    if (!(await outbox.callOff(req.body.id))) throw refusal(404, t('That is done already.'))
    res.json({})
  })

  app.post('/api/outbox/retry', async (req, res) => res.json({ offline: await outbox.retryNow(), cutOff: mailCutOff() }))
}