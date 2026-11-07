import { randomUUID } from 'node:crypto'
import { getAccount, listAccounts } from '../accounts/accounts.ts'
import { jobs } from '../mail/schedule.ts'
import * as cache from '../mail/cache.ts'
import { draftOfHtml, quoteOf } from '../mail/drafts.ts'
import * as kept from '../mail/kept.ts'
import * as log from '../log.ts'
import { readMessage } from '../mail/reading.ts'
import * as outbox from '../mail/outbox.ts'
import { upload } from '../mail/cloudfiles.ts'
import { closedTo, documentName } from '../mail/doclinks.ts'
import * as schedule from '../mail/schedule.ts'
import * as sync from '../mail/sync.ts'
import * as templates from '../mail/templates.ts'
import { t } from '../text/words.ts'
import { newestCopy, saveDraft, sendNow } from '../mail/outgoing.ts'
import { isTime, type Context } from './shared.ts'
import type { App, Saved } from '../api/compose.js'
import type { AddressObject, EmailAddress } from 'mailparser'
import * as drafts from '../mail/drafts.ts'
import * as connections from '../mail/connections.ts'

/** Routes for writing: drafts, kept drafts, templates, sending and the outbox, and the names and access of linked files. */
export function composeRoutes(app: App, { broadcast }: Context) {
  // The name of the shared document a link pasted into the composer points to, looked up through the message's account first, then the others.
  app.get('/api/links/name', async (req, res) => {
    const first = String(req.query.account ?? '')
    const accounts = listAccounts()
    res.json({ name: await documentName(String(req.query.url ?? ''), [...accounts.filter((account) => account.id === first), ...accounts.filter((account) => account.id !== first)]) })
  })

  // Documents linked in a message that some recipients may not be able to open, checked through the message's account first, then the others.
  app.post('/api/links/access', async (req, res) => {
    const first = String(req.body.account ?? '')
    const accounts = listAccounts()
    const links = (req.body.links ?? []).map(String)
    const recipients = (req.body.recipients ?? []).map(String)
    res.json({ closed: await closedTo(links, recipients, [...accounts.filter((account) => account.id === first), ...accounts.filter((account) => account.id !== first)]) })
  })

  // Uploads a file too large to send to the account's Drive or OneDrive, so a link can replace it.
  app.post('/api/cloud/upload', async (req, res) => {
    const { filename, contentType, content } = req.body
    res.json(await upload(getAccount(String(req.body.account)), { filename: String(filename), contentType: String(contentType || 'application/octet-stream'), content: Buffer.from(String(content), 'base64') }))
  })

  // A saved draft, to continue writing it.
  app.get('/api/draft', async (req, res) => {
    const { account, folder, uid } = req.query
    const parsed = await readMessage(getAccount(account), folder, uid)
    // The UID belongs to the copy of the folder at that time; in a recreated folder it is another message's.
    const uidvalidity = cache.folder(account, folder)?.uidvalidity
    // Formats an address as typed: Carla <carla@example.com>, quoting the name only when needed ("Weber, Jonas").
    const person = ({ name, address }: EmailAddress) => (!name ? address : `${/[,;:<>@"()[\]\\]/.test(name) ? `"${name.replace(/(["\\])/g, '\\$1')}"` : name} <${address}>`)
    const list = (field: AddressObject | AddressObject[] | undefined) => [field ?? []].flat().flatMap((addresses) => addresses.value).flatMap((entry) => entry.group ?? [entry]).filter((entry) => entry.address).map(person).join(', ')
    const from = parsed.from?.value[0]?.address?.toLowerCase()
    // A draft written in Gmail or another program is read from its HTML (mail/drafts.ts).
    const elsewhere = draftOfHtml(parsed.html)
    res.json({
      accountId: account,
      // A draft written from another of the account's identities keeps that sender.
      ...(from && from !== getAccount(account).email && { from }),
      to: list(parsed.to),
      cc: list(parsed.cc),
      bcc: list(parsed.bcc),
      subject: parsed.subject ?? '',
      text: elsewhere ? elsewhere.text : (parsed.text ?? '').replace(/\n$/, ''),
      inReplyTo: parsed.inReplyTo,
      references: [parsed.references].flat().filter((id): id is string => Boolean(id)),
      // A forward records which message it forwards (X-Forwarded-Message-ID, as Apple Mail does).
      ...(parsed.headers?.get('x-forwarded-message-id') && { forwarding: String(parsed.headers.get('x-forwarded-message-id')) }),
      // The read receipt request, as written.
      ...(parsed.headers?.get('disposition-notification-to') && { receipt: true }),
      // The chosen reminder-if-no-reply time and whether to sign.
      ...(isTime(String(parsed.headers?.get('x-dispatch-remind') ?? '')) && { remind: String(parsed.headers.get('x-dispatch-remind')) }),
      ...(parsed.headers?.get('x-dispatch-sign') && { sign: parsed.headers.get('x-dispatch-sign') === 'yes' }),
      // Include the images its Markdown shows; images of the quoted original are already in the quote.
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
      saved: { accountId: account, folder, uid: Number(uid), ...(uidvalidity && { uidvalidity }) },
    })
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

  // Deleted drafts are removed permanently, not moved to Trash (as Gmail discards them). Each is held here for a while so
  // Undo can save it to Drafts again: from the local copy, else as read from the server just before deletion. Until the
  // deletion reaches the server, Undo simply cancels it.
  const discarded: Map<string, { accountId: string; raw: Buffer | null; queued: string | null }[]> = new Map() // undo token → [{ accountId, raw, queued }]
  outbox.onDiscarded((id, raw) => {
    for (const list of discarded.values()) for (const one of list) if (one.queued === id) one.raw = raw
  })
  app.post('/api/drafts/delete', async (req, res) => {
    const deleted: { accountId: string; raw: Buffer | null; queued: string | null }[] = []
    for (const item of req.body.items ?? []) {
      const account = getAccount(item.accountId)
      // Keep the raw bytes: a draft from another app may be 8-bit text in its own charset, which a string would alter.
      const raw = cache.keptSource(account.id, item.folder, Number(item.uid))
      const queued = await outbox.discard(account, item, { read: !raw })
      if (raw || queued) deleted.push({ accountId: account.id, raw, queued })
    }
    const undo = deleted.length ? randomUUID() : null
    if (undo) discarded.set(undo, deleted)
    if (discarded.size > 20) discarded.delete((discarded.keys().next().value as string))
    res.json({ undo })
  })
  app.post('/api/drafts/undelete', async (req, res) => {
    const deleted = discarded.get(req.body.undo)
    if (!deleted) return res.status(404).json({ error: t('That can’t be undone.') })
    discarded.delete(req.body.undo)
    const restored = []
    for (const { accountId, raw, queued } of deleted) {
      // A deletion still queued is cancelled, leaving the draft in Drafts as it was; one already executed without a read copy is lost.
      if (queued && outbox.cancel(queued)) continue
      if (!raw) continue
      const account = getAccount(accountId)
      const at = await drafts.saveDraft(account, raw, null)
      sync.soon(account, at.folder)
      restored.push({ accountId, ...at })
    }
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
