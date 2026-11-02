import { randomUUID } from 'node:crypto'
import { getAccount, listAccounts } from '../accounts/accounts.ts'
import * as mail from '../mail/mail.ts'
import { latestUnread } from '../mail/menubar.ts'
import { quietAccounts } from '../mail/unread.ts'
import { accountNamed, accountsOf as shortcutsAccountsOf, found as shortcutsFound } from '../shortcuts.ts'
import { attachmentName, sourceOf } from '../mail/sources.ts'
import * as spotlight from '../spotlight.ts'
import { activityOf, webpageOf } from '../handoff.ts'
import { t } from '../words.ts'
import { perAccount } from '../accounts/peraccount.ts'
import { bugReport } from '../report.ts'

/**
 * The app around the server: its windows, what the system knows of Dispatch, Shortcuts’ actions.
 */
export function desktopRoutes(app: import('../api/desktop.js').App, { broadcast, desktop, lastUnread, tell, unreadCounts, withTaskMail }: import('./shared.ts').Context) {
  // Drafts in windows of their own, by the ID each window has, while it is open: the window reads its draft here, and
  // hands what it sends to the main window, which sends it as its own composer does, with the time to undo it.
  const windows = new Map()
  app.post('/api/windows', (req, res) => {
    if (!desktop?.windows) return res.status(404).json({ error: t('Drafts open in windows of their own only in the app.') })
    const id = randomUUID()
    // With the ID it is kept by, by which what it leaves to do as it closes is done here.
    windows.set(id, { draft: { ...req.body.draft, kept: req.body.draft?.kept ?? randomUUID() }, error: req.body.error })
    desktop.windows.open(id)
    res.json({ id })
  })
  // Another main window, going where the dispatch: link `link` says: a conversation, a folder, the calendar, Tasks, People;
  // there it shows that alone. Without a link, the whole app.
  app.post('/api/windows/main', (req, res) => {
    if (!desktop?.windows?.view) return res.status(404).json({ error: t('New windows open only in the app.') })
    const id = randomUUID()
    const link = req.body.link ? String(req.body.link) : ''
    if (link) tell({ type: 'link', url: link }, id)
    desktop.windows.view(id, link)
    res.json({ id })
  })
  app.get('/api/windows/:id', (req, res) => {
    const opened = windows.get(req.params.id)
    if (!opened) return res.status(404).json({ error: t('This draft is no longer open here.') })
    res.json(opened)
  })
  // Closed, with the draft kept in Drafts, sent, or to be sent at `at`.
  app.post('/api/windows/:id/close', (req, res) => {
    windows.delete(req.params.id)
    desktop?.windows?.close(req.params.id)
    const { draft, at } = req.body
    if (draft) {
      desktop?.windows?.main?.()
      tell({ type: 'send', draft, ...(at && { at }) })
    } else broadcast({ type: 'drafts' })
    res.json({})
  })

  app.get('/api/unread', async (req, res) => res.json(await unreadCounts()))

  // The menu bar's popover: the Dock's count as last made, and the newest unread conversations of the inboxes it counts.
  app.get('/api/menubar', async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 5, 1), 20)
    const quiet = new Set(quietAccounts().map((a) => a.id))
    const accounts = listAccounts().filter((a) => !quiet.has(a.id))
    const [counts, results] = await Promise.all([
      lastUnread(),
      perAccount('search', accounts, async (account) => ({ account, messages: (await sourceOf(account.id).search('INBOX', 'is:unread', false)).messages })),
    ])
    res.json({ unread: counts.total, mail: latestUnread(results.filter((r) => r.messages), limit, listAccounts().length > 1) })
  })
  // Shown in the window, or answered as a notification's reply is: the window writes it and sends it with Undo's seconds.
  app.post('/api/menubar', (req, res) => {
    const { action, mail: item, text } = req.body
    desktop?.windows?.main?.()
    if (action === 'reply') tell({ type: 'reply', item: { accountId: item.accountId, folder: item.folder, uid: item.uid, messageId: item.messageId }, text: String(text ?? '') })
    else tell({ type: 'open', id: item.id, accountId: item.accountId, messageId: item.messageId })
    res.json({})
  })

  // What Shortcuts' actions read (shortcuts.ts): the accounts, how many are unread, as the Dock counts them or of one
  // account, and the newest messages a search finds, in all the accounts or one. An account is named by its address, name
  // or label, as in dispatch: links.
  const shortcutsAccount = (name: string | undefined) => {
    if (!name) return null
    const account = accountNamed(listAccounts(), String(name))
    if (!account) throw Object.assign(new Error(t('Dispatch has no account named {name}.', { name })), { status: 404 })
    return account
  }
  app.get('/api/shortcuts/accounts', (req, res) => res.json({ accounts: shortcutsAccountsOf(listAccounts()) }))
  app.get('/api/shortcuts/unread', async (req, res) => {
    const account = shortcutsAccount(req.query.account)
    const counts = await unreadCounts()
    res.json({ unread: account ? (counts.accounts[account.id] ?? 0) : counts.total })
  })
  app.get('/api/shortcuts/find', async (req, res) => {
    const account = shortcutsAccount(req.query.account)
    const q = String(req.query.q ?? '').trim()
    if (!q) return res.status(400).json({ error: t('Say what to search for.') })
    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 100)
    const results = await perAccount('search', account ? [account] : listAccounts(), async (a) => ({ account: a, messages: (await sourceOf(a.id).search('INBOX', await withTaskMail(q), false)).messages }))
    res.json({ messages: shortcutsFound(results.filter((r) => r.messages), limit) })
  })

  // What the app offers beyond the browser: Quick Look, whether it opens mail links ('default'), could ('other'), or
  // cannot (null), whether it opens at login (null where it cannot), printing, PDFs and drafts in windows of their own,
  // opening pages in the browser behind it, the key mail dragged out to the Finder is fetched with, and whether a
  // keyring keeps the key secrets are encrypted with, which only Linux can be without, whether mail can go into Spotlight,
  // whether what is read is offered to Handoff, and the default browser's name (null where it isn't known).
  const mailApp = async () => (desktop?.mailApp ? ((await desktop.mailApp.isDefault()) ? 'default' : 'other') : null)
  app.get('/api/bug-report', (req, res) => res.json(bugReport()))

  app.get('/api/desktop', async (req, res) =>
    res.json({
      quickLook: Boolean(desktop?.quickLook),
      mailApp: await mailApp(),
      login: desktop?.login ? await desktop.login.on() : null,
      updates: await desktop?.updates?.state(),
      print: Boolean(desktop?.print),
      pdf: Boolean(desktop?.pdf),
      windows: Boolean(desktop?.windows),
      open: Boolean(desktop?.open),
      saveAll: Boolean(desktop?.chooseFolder),
      menuBar: Boolean(desktop?.menuBar),
      keyring: desktop?.keyring !== false,
      spotlight: spotlight.available(),
      handoff: Boolean(desktop?.reading),
      browser: (await desktop?.browser?.()) ?? null,
    }),
  )

  // Handoff: what the window in front reads, by its account and Message-ID, offered to the user's other devices with the
  // page that shows it in the account's webmail (handoff.js); or, reading nothing, nothing. A lookup that comes back after
  // the next was asked for is left.
  let handingOff = 0
  app.post('/api/reading', async (req, res) => {
    const turn = ++handingOff
    res.json({})
    if (!desktop?.reading) return
    const { accountId, messageId } = req.body
    const account = listAccounts().find((a) => a.id === accountId)
    if (!account || !messageId) return desktop.reading(null)
    const webpage = await webpageOf(account, messageId)
    if (turn === handingOff) desktop.reading({ ...activityOf(account, messageId), webpage })
  })

  app.post('/api/desktop/mail-app', async (req, res) => {
    if (!desktop?.mailApp) return res.status(404).json({ error: t('Only the app can open mail links.') })
    await desktop.mailApp.makeDefault()
    res.json({ mailApp: await mailApp() })
  })

  app.post('/api/desktop/login', async (req, res) => {
    if (!desktop?.login) return res.status(404).json({ error: t('Only the app can open at login.') })
    await desktop.login.set(req.body.on === true)
    res.json({ login: await desktop.login.on() })
  })

  // Settings → General and ⌘K: look for an update now ('check'), or restart into the one downloaded ('install').
  app.post('/api/desktop/updates', async (req, res) => {
    if (!desktop?.updates) return res.status(404).json({ error: t('Only the app updates itself.') })
    if (req.body.action === 'install') return res.json({ installing: await desktop.updates.install(), updates: await desktop.updates.state() })
    res.json({ updates: await desktop.updates.check({ manual: true }) })
  })

  // A web page opened in the browser, `behind` Dispatch, without bringing the browser forward, as a feed's item's page can.
  app.post('/api/open', (req, res) => {
    if (!desktop?.open) return res.status(404).json({ error: t('Only the app opens pages behind it.') })
    const url = String(req.body.url ?? '')
    if (!/^https?:\/\//i.test(url)) return res.status(400).json({ error: t('Only web pages open in the browser.') })
    desktop.open(url, { behind: req.body.behind === true })
    res.json({})
  })

  app.post('/api/quicklook', async (req, res) => {
    if (!desktop?.quickLook) return res.status(404).json({ error: t('Quick Look is only in the app on a Mac.') })
    const { account, folder, uid, index } = req.body
    const attachment = (await mail.message(getAccount(account), folder, uid)).attachments[Number(index)]
    if (!attachment) return res.status(404).json({ error: t('No such attachment.') })
    await desktop.quickLook(attachmentName(attachment, Number(index)), attachment.content)
    res.json({})
  })
}
