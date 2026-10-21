import express from 'express'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { getAccount, listAccounts, removeAccount, saveAccount, setSecret } from './accounts.js'
import { discover } from './discover.js'
import * as mail from './mail.js'
import { finishSignIn, signInStatus, startSignIn } from './oauth.js'
import * as smtp from './send.js'

/** Serves the UI and its API on 127.0.0.1; every API call carries the token handed to the window that opens the UI. */
export async function startServer({ port, token = randomBytes(24).toString('base64url'), staticDir, openExternal, onUnread }) {
  const app = express()
  let listeningPort

  // Requests must name this machine as host, so a web page elsewhere cannot reach the API through DNS rebinding.
  app.use((req, res, next) => (/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '') ? next() : res.status(403).end()))

  app.get('/oauth/callback', async (req, res) => {
    try {
      await finishSignIn(req.query)
      res.send(notice('You are signed in. Close this tab and go back to Dispatch.'))
    } catch (e) {
      res.status(400).send(notice(e.message))
    }
  })

  app.use('/api', (req, res, next) => ((req.get('x-dispatch-token') ?? req.query.token) === token ? next() : res.status(401).json({ error: 'Not authorised.' })))
  app.use(express.json({ limit: '50mb' }))

  app.get('/api/accounts', (req, res) => res.json(listAccounts().map(({ id, kind, name, email }) => ({ id, kind, name, email }))))

  app.post('/api/discover', async (req, res) => res.json(await discover(req.body.email)))

  app.post('/api/accounts', async (req, res) => {
    const { password, ...fields } = req.body
    const account = { ...fields, kind: 'password', email: fields.email.trim().toLowerCase() }
    await mail.verify(account, password)
    await smtp.verify(account, password)
    const saved = saveAccount(account)
    setSecret(saved.id, password)
    await mail.forget(saved.id)
    res.json(saved)
  })

  app.delete('/api/accounts/:id', async (req, res) => {
    await mail.forget(req.params.id)
    removeAccount(req.params.id)
    res.json({})
  })

  app.post('/api/oauth', (req, res) => {
    const { state, url } = startSignIn(req.body.provider, req.body.email, listeningPort)
    openExternal(url)
    res.json({ state, url })
  })

  app.get('/api/oauth/:state', (req, res) => {
    const { status, error, accountId } = signInStatus(req.params.state)
    res.json({ status, error, accountId })
  })

  app.get('/api/folders', async (req, res) => {
    res.json(await perAccount(listAccounts(), async (account) => ({ accountId: account.id, folders: await mail.folders(account) })))
  })

  // A view is an account's folder, or with no folder the inboxes of one account or of all of them.
  app.get('/api/messages', async (req, res) => {
    const { account, folder, q } = req.query
    const cursor = req.query.cursor ? JSON.parse(req.query.cursor) : null
    const accounts = account ? [getAccount(account)] : listAccounts()
    const sources = accounts.filter((a) => !cursor || cursor[a.id])
    const results = await perAccount(sources, async (a) => {
      const path = folder ?? 'INBOX'
      if (q) return { accountId: a.id, messages: await mail.search(a, path, q), next: null }
      return { accountId: a.id, ...(await mail.page(a, path, cursor?.[a.id])) }
    })
    const next = Object.fromEntries(results.filter((r) => r.next).map((r) => [r.accountId, r.next]))
    res.json({
      messages: results.flatMap((r) => r.messages ?? []).sort((a, b) => b.date.localeCompare(a.date) || b.uid - a.uid),
      cursor: Object.keys(next).length ? next : null,
      errors: results.filter((r) => r.error),
    })
  })

  app.get('/api/message', async (req, res) => {
    const { account, folder, uid } = req.query
    const parsed = await mail.message(getAccount(account), folder, uid)
    const people = (field) => [field].flat().filter(Boolean).flatMap((a) => a.value)
    res.json({
      subject: parsed.subject ?? '',
      from: people(parsed.from)[0] ?? {},
      replyTo: people(parsed.replyTo),
      to: people(parsed.to),
      cc: people(parsed.cc),
      date: parsed.date,
      messageId: parsed.messageId,
      references: [parsed.references].flat().filter(Boolean),
      // mailparser has already turned cid: images into data: URIs.
      html: parsed.html || null,
      text: parsed.text ?? '',
      attachments: parsed.attachments
        .map((a, index) => ({ index, filename: a.filename ?? `attachment-${index + 1}`, contentType: a.contentType, size: a.size, related: a.related }))
        .filter((a) => !a.related),
    })
  })

  app.get('/api/attachment', async (req, res) => {
    const { account, folder, uid, index } = req.query
    const attachment = (await mail.message(getAccount(account), folder, uid)).attachments[Number(index)]
    if (!attachment) return res.status(404).json({ error: 'No such attachment.' })
    res.attachment(attachment.filename ?? 'attachment').type(attachment.contentType).send(attachment.content)
  })

  app.post('/api/flag', async (req, res) => {
    const flag = { seen: '\\Seen', starred: '\\Flagged' }[req.body.flag]
    await byFolder(req.body.items, (account, folder, uids) => mail.setFlag(account, folder, uids, flag, req.body.value))
    res.json({})
  })

  app.post('/api/move', async (req, res) => {
    await byFolder(req.body.items, (account, folder, uids) => mail.move(account, folder, uids, req.body.to))
    res.json({})
  })

  app.post('/api/send', async (req, res) => {
    const { accountId, ...draft } = req.body
    await smtp.send(getAccount(accountId), draft)
    res.json({})
  })

  app.get('/api/unread', async (req, res) => {
    const counts = await perAccount(listAccounts(), async (account) => ({ accountId: account.id, unread: await mail.unread(account) }))
    const total = counts.reduce((sum, c) => sum + (c.unread ?? 0), 0)
    onUnread?.(total)
    res.json({ total, accounts: Object.fromEntries(counts.map((c) => [c.accountId, c.unread ?? 0])) })
  })

  // Only the app's own scripts run; mail, shown in a frame without scripts, may load images and styles from anywhere.
  const policy = "default-src 'self'; script-src 'self'; img-src * data: blob:; style-src * 'unsafe-inline'; font-src * data:; frame-src 'self'; connect-src 'self'"
  app.use((req, res, next) => (res.set('Content-Security-Policy', policy), next()))
  app.use(express.static(staticDir))

  app.use((error, req, res, next) => res.status(500).json({ error: error.message }))

  const listener = app.listen(port, '127.0.0.1')
  await once(listener, 'listening')
  listeningPort = listener.address().port
  return { url: `http://127.0.0.1:${listeningPort}/?token=${token}` }
}

/** Runs `work` for every account at once; an account that fails reports its error and leaves the others' results. */
function perAccount(accounts, work) {
  return Promise.all(accounts.map((account) => work(account).catch((e) => ({ accountId: account.id, email: account.email, error: e.message }))))
}

/** Runs `work` once per account and folder for the messages `items` names. */
async function byFolder(items, work) {
  const groups = Map.groupBy(items, (item) => `${item.accountId}\n${item.folder}`)
  for (const group of groups.values()) {
    await work(getAccount(group[0].accountId), group[0].folder, group.map((item) => item.uid))
  }
}

const notice = (text) =>
  `<!doctype html><meta charset="utf-8"><title>Dispatch</title><body style="font:16px -apple-system,sans-serif;display:grid;place-items:center;height:90vh;color:#000323">${text.replace(/</g, '&lt;')}</body>`
