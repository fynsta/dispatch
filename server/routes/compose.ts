import { randomUUID } from 'node:crypto'
import { getAccount, listAccounts } from '../accounts/accounts.ts'
import { jobs } from '../mail/schedule.ts'
import * as cache from '../mail/cache.ts'
import { draftOfHtml, quoteOf } from '../mail/format.ts'
import * as kept from '../mail/kept.ts'
import * as log from '../log.ts'
import * as mail from '../mail/mail.ts'
import * as outbox from '../mail/outbox.ts'
import { upload } from '../mail/cloudfiles.ts'
import { closedTo, documentName } from '../mail/doclinks.ts'
import * as schedule from '../mail/schedule.ts'
import * as sync from '../mail/sync.ts'
import * as templates from '../mail/templates.ts'
import { t } from '../words.ts'
import { isTime, newestCopy, saveDraft } from './shared.ts'

/**
 * Writing: drafts, kept drafts, templates, sending and the outbox, and the names and access of linked files.
 */
export function composeRoutes(app: import('../api/compose.js').App, { broadcast, held, sendNow }: import('./shared.ts').Context) {
  // The name of the shared document a link pasted into the composer is to, as the message's account, or another, sees it.
  app.get('/api/links/name', async (req, res) => {
    const first = String(req.query.account ?? '')
    const accounts = listAccounts()
    res.json({ name: await documentName(String(req.query.url ?? ''), [...accounts.filter((a) => a.id === first), ...accounts.filter((a) => a.id !== first)]) })
  })

  // The documents linked to in a message that some of its recipients may not open, as its account, or another, sees them.
  app.post('/api/links/access', async (req, res) => {
    const first = String(req.body.account ?? '')
    const accounts = listAccounts()
    const links = (req.body.links ?? []).map(String)
    const recipients = (req.body.recipients ?? []).map(String)
    res.json({ closed: await closedTo(links, recipients, [...accounts.filter((a) => a.id === first), ...accounts.filter((a) => a.id !== first)]) })
  })

  // A file too large to send, put in the account's Drive or OneDrive, for a link to it to go in its place.
  app.post('/api/cloud/upload', async (req, res) => {
    const { filename, contentType, content } = req.body
    res.json(await upload(getAccount(String(req.body.account)), { filename: String(filename), contentType: String(contentType || 'application/octet-stream'), content: Buffer.from(String(content), 'base64') }))
  })

  // A saved draft, to carry on writing it.
  app.get('/api/draft', async (req, res) => {
    const { account, folder, uid } = req.query
    const parsed = await mail.message(getAccount(account), folder, uid)
    // The UID is the copy's, of the folder as it was then: in one made anew, it is another message's.
    const uidvalidity = cache.folder(account, folder)?.uidvalidity
    // As people type them: Carla <carla@example.com>, with the name in quotes only where it needs them, as "Weber, Jonas".
    const person = ({ name, address }: import('mailparser').EmailAddress) => (!name ? address : `${/[,;:<>@"()[\]\\]/.test(name) ? `"${name.replace(/(["\\])/g, '\\$1')}"` : name} <${address}>`)
    const list = (field: import('mailparser').AddressObject | import('mailparser').AddressObject[] | undefined) => [field ?? []].flat().flatMap((a) => a.value).flatMap((v) => v.group ?? [v]).filter((v) => v.address).map(person).join(', ')
    const from = parsed.from?.value[0]?.address?.toLowerCase()
    // One Gmail or another program wrote on is read from its HTML; see format.js.
    const elsewhere = draftOfHtml(parsed.html)
    res.json({
      accountId: account,
      // Written from another of the account's identities, it stays from that one.
      ...(from && from !== getAccount(account).email && { from }),
      to: list(parsed.to),
      cc: list(parsed.cc),
      bcc: list(parsed.bcc),
      subject: parsed.subject ?? '',
      text: elsewhere ? elsewhere.text : (parsed.text ?? '').replace(/\n$/, ''),
      inReplyTo: parsed.inReplyTo,
      references: [parsed.references].flat().filter((id): id is string => Boolean(id)),
      // A forward says which message it passes on, as Apple Mail's do.
      ...(parsed.headers?.get('x-forwarded-message-id') && { forwarding: String(parsed.headers.get('x-forwarded-message-id')) }),
      // A read receipt asked for, as it was written.
      ...(parsed.headers?.get('disposition-notification-to') && { receipt: true }),
      // Being reminded if nobody answers, and signed or not, as it was chosen.
      ...(isTime(String(parsed.headers?.get('x-dispatch-remind') ?? '')) && { remind: String(parsed.headers.get('x-dispatch-remind')) }),
      ...(parsed.headers?.get('x-dispatch-sign') && { sign: parsed.headers.get('x-dispatch-sign') === 'yes' }),
      // Its images are the ones its Markdown shows; those of the original it quotes are in the quote already.
      attachments: parsed.attachments
        .filter((a) => !a.related || (a.cid && parsed.text?.includes(`cid:${a.cid}`)))
        .map((a) => ({
          filename: a.filename ?? 'attachment',
          contentType: a.contentType,
          size: a.size,
          content: a.content.toString('base64'),
          ...(a.related && { cid: a.cid }),
        })),
      ...(quoteOf(parsed.html) && { quote: quoteOf(parsed.html) }),
      ...(elsewhere?.quote && { quote: elsewhere.quote }),
      // Encrypted when it was saved, it goes on being so.
      ...(parsed.security?.encrypted?.ok && { encrypt: true }),
      saved: { accountId: account, folder, uid: Number(uid), ...(uidvalidity && { uidvalidity }) },
    })
  })

  // Saves a draft in its account's Drafts folder, replacing the version saved before, and says where it is now. Every
  // window counts it beside Drafts at once, and marks the conversation it answers.
  app.post('/api/drafts', async (req, res) => {
    const location = await saveDraft(req.body)
    for (const accountId of new Set(([location.accountId, req.body.saved?.accountId].filter(Boolean) as string[]))) broadcast({ type: 'mail', accountId })
    res.json(location)
  })

  // Drafts kept on this Mac while they are written, and until Drafts takes them; see kept.js.
  app.get('/api/kept', (req, res) =>
    res.json(
      kept
        .list()
        .filter((k) => !k.open)
        .map(({ id, draft, at, error }) => ({ id, accountId: draft.accountId, to: draft.to ?? '', subject: draft.subject ?? '', at, error: error ?? null })),
    ),
  )
  app.post('/api/kept', (req, res) => {
    const { id, draft, open } = req.body
    // Sent meanwhile, it is the schedule's until Undo's seconds are up: kept here too, it would go to Drafts after a quit.
    if (jobs().some((j) => j.kind === 'send' && j.held && j.draft.kept === id)) return res.json({})
    kept.keep(id, { ...draft, kept: id }, { open: open !== false })
    if (open === false) broadcast({ type: 'kept' })
    res.json({})
  })
  // Opened again in a composer, which saves it from then on.
  app.post('/api/kept/:id/open', (req, res) => {
    const found = kept.list().find((k) => k.id === req.params.id)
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

  // At once, as the composer closes; the copy goes once a save of it under way has made the newest.
  app.post('/api/drafts/discard', (req, res) => {
    const { kept: id, ...saved } = req.body
    newestCopy(id, saved.accountId ? (saved as import('../api/compose.js').Saved) : null)
      .then((copy) => copy && outbox.discard(getAccount(copy.accountId), copy))
      .catch((error) => log.warn('drafts: could not discard a draft', { error }))
    res.json({})
  })

  // Drafts deleted go for good, not to Trash, as Gmail discards them; each as it was is held here a while, for Undo to
  // save to Drafts again: as the copy kept it, else as read at the server just before it goes. Until then, Undo calls
  // its delete off.
  const discarded: Map<string, { accountId: string; raw: Buffer | null; queued: string | null }[]> = new Map() // undo token → [{ accountId, raw, queued }]
  outbox.onDiscarded((id, raw) => {
    for (const list of discarded.values()) for (const one of list) if (one.queued === id) one.raw = raw
  })
  app.post('/api/drafts/delete', async (req, res) => {
    const held: { accountId: string; raw: Buffer | null; queued: string | null }[] = []
    for (const item of req.body.items ?? []) {
      const account = getAccount(item.accountId)
      // As bytes: a draft of another app may be 8-bit text in a charset of its own, which text would change.
      const raw = cache.keptSource(account.id, item.folder, Number(item.uid))
      const queued = await outbox.discard(account, item, { read: !raw })
      if (raw || queued) held.push({ accountId: account.id, raw, queued })
    }
    const undo = held.length ? randomUUID() : null
    if (undo) discarded.set(undo, held)
    if (discarded.size > 20) discarded.delete((discarded.keys().next().value as string))
    res.json({ undo })
  })
  app.post('/api/drafts/undelete', async (req, res) => {
    const held = discarded.get(req.body.undo)
    if (!held) return res.status(404).json({ error: t('That can’t be undone.') })
    discarded.delete(req.body.undo)
    const restored = []
    for (const { accountId, raw, queued } of held) {
      // One still waiting to go is called off, and is back in Drafts as it was; one gone that wasn't read is lost.
      if (queued && outbox.cancel(queued)) continue
      if (!raw) continue
      const account = getAccount(accountId)
      const at = await mail.saveDraft(account, raw, null)
      sync.soon(account, at.folder)
      restored.push({ accountId, ...at })
    }
    for (const accountId of new Set(restored.map((r) => r.accountId))) broadcast({ type: 'mail', accountId })
    res.json({ restored })
  })

  // Messages to start from, with their files; see templates.js. The list leaves out what the files hold.
  app.get('/api/templates', (req, res) => res.json(templates.list()))
  app.get('/api/templates/:id', (req, res) => {
    const template = templates.get(req.params.id)
    if (!template) return res.status(404).json({ error: t('That template no longer exists.') })
    res.json(template)
  })
  app.post('/api/templates', (req, res) => res.json(templates.save(req.body.name, req.body.draft ?? {})))
  app.patch('/api/templates/:id', (req, res) => (templates.rename(req.params.id, req.body.name), res.json(templates.list())))
  app.delete('/api/templates/:id', (req, res) => (templates.remove(req.params.id), res.json(templates.list())))

  // Sends a message; with `after`, once Undo's seconds are up, so many milliseconds on, held by the schedule under `id`,
  // which /api/unschedule takes back, so that it goes though Dispatch quits meanwhile. Answers once it went, or is waiting
  // for its server.
  app.post('/api/send', async (req, res) => {
    const { id, after, ...draft } = req.body
    if (draft.remind && !isTime(draft.remind)) return res.status(400).json({ error: t('That is not a time.') })
    getAccount(draft.accountId)
    if (after === undefined) return res.json(await sendNow(draft))
    if (!(Number.isFinite(after) && after >= 0 && after <= 60_000) || typeof id !== 'string' || !id) return res.status(400).json({ error: t('That is not a time.') })
    // A demo's page runs DISPATCH_TIME_SCALE times as fast as this clock (scripts/demo/run.sh), and its seconds are the page's.
    const at = new Date(Date.now() + after / (Number(process.env.DISPATCH_TIME_SCALE) || 1)).toISOString()
    // The schedule has it now: what this Mac kept of it would only go to Drafts beside it, after a quit.
    if (draft.kept) kept.forget(draft.kept)
    const going = schedule.hold(id, draft, at)
    res.on('close', () => res.writableFinished || schedule.release(id))
    res.json(await going)
  })

  // What waits for servers that cannot be reached, and which accounts are offline; see outbox.js.
  app.get('/api/outbox', (req, res) => res.json(outbox.list()))

  // Calls off something that waits; the copy goes back to how it was before it.
  app.post('/api/outbox/cancel', (req, res) => {
    if (!outbox.cancel(req.body.id)) return res.status(404).json({ error: t('That is done already.') })
    res.json({})
  })

  // Tries the offline accounts again now, rather than within half a minute.
  app.post('/api/outbox/retry', async (req, res) => {
    const accounts = listAccounts().filter((a) => outbox.holding(a.id))
    const results = await Promise.allSettled(accounts.map((a) => (outbox.waits(a.id) ? outbox.flush(a.id) : mail.reconnect(a))))
    res.json({ offline: accounts.filter((a, i) => results[i].status === 'rejected').map((a) => a.id) })
  })
}
