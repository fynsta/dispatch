import { randomUUID } from 'node:crypto'
import { findAccount, listAccounts } from '../accounts/accounts.ts'
import { latestUnread } from '../mail/menubar.ts'
import { loudIn } from '../unread.ts'
import { settings } from '../settings.ts'
import { accountsOf as shortcutsAccountsOf, found as shortcutsFound } from '../system/shortcuts.ts'
import { accountNamed } from '../system/dispatchLinks.ts'
import { sourceOf } from '../mail/sources.ts'
import * as spotlight from '../system/spotlight.ts'
import { activityOf, webpageOf } from '../system/handoff.ts'
import { t } from '../text/words.ts'
import { perAccount } from '../accounts/peraccount.ts'
import { bugReport } from '../system/report.ts'
import { clamp } from '../numbers.ts'
import { refusal } from '../refusal.ts'
import { attachmentAt, needsApp, type Context } from './shared.ts'
import type { App } from '../api/desktop.js'

/** Routes for the desktop app around the server: windows, system integration (Handoff, Spotlight, login item) and the Shortcuts actions. */
export function desktopRoutes(app: App, { broadcast, desktop, lastUnread, tell, unreadCounts, withSplitMail, withTaskMail }: Context) {
  // Draft windows by ID while open: the window reads its draft here and hands what it sends to the main window, which
  // sends it through its own composer, including the undo delay.
  const windows = new Map()
  app.post('/api/windows', (req, res) => {
    const desk = needsApp(desktop, 'windows', t('Drafts open in windows of their own only in the app.'))
    const id = randomUUID()
    // `kept` identifies the local copy of the draft, so closing the window can finish it here.
    windows.set(id, { draft: { ...req.body.draft, kept: req.body.draft?.kept ?? randomUUID() }, error: req.body.error })
    desk.windows.open(id)
    res.json({ id })
  })
  // Opens another main window that goes to the dispatch: link `link` (a conversation, folder, calendar, Tasks or People)
  // and shows only that. Without a link, it shows the whole app.
  app.post('/api/windows/main', (req, res) => {
    if (!desktop?.windows?.view) throw refusal(404, t('New windows open only in the app.'))
    const id = randomUUID()
    const link = req.body.link ? String(req.body.link) : ''
    if (link) tell({ type: 'link', url: link }, id)
    desktop.windows.view(id, link)
    res.json({ id })
  })
  app.get('/api/windows/:id', (req, res) => {
    const opened = windows.get(req.params.id)
    if (!opened) throw refusal(404, t('This draft is no longer open here.'))
    res.json(opened)
  })
  // The window closed: the draft was saved to Drafts (no `draft`), or is to be sent now or at `at`.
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

  // The menu bar popover: the last Dock count and the newest unread conversations it counts.
  app.get('/api/menubar', async (req, res) => {
    const limit = limitOf(req.query.limit, 5, 20)
    const searches = await withSplitMail(settings().searches)
    const [counts, results] = await Promise.all([
      lastUnread(),
      perAccount('search', listAccounts(), async (account) => {
        const loud = await loudIn(account, searches)
        return { account, messages: (await sourceOf(account.id).search('INBOX', 'is:unread in:inbox', false)).messages.filter(loud) }
      }),
    ])
    res.json({ unread: counts.total, mail: latestUnread(results.filter((result) => result.messages), limit, listAccounts().length > 1) })
  })
  // Opens the message in the window, brought forward, or handles a reply like a notification's: the window writes and sends it, with the undo delay.
  app.post('/api/menubar', (req, res) => {
    const { action, mail: item, text } = req.body
    if (action === 'reply') {
      desktop?.windows?.main?.()
      tell({ type: 'reply', item: { accountId: item.accountId, folder: item.folder, uid: item.uid, messageId: item.messageId }, text: String(text ?? '') })
    } else {
      desktop?.windows?.front?.()
      tell({ type: 'open', id: item.id, accountId: item.accountId, messageId: item.messageId })
    }
    res.json({})
  })
  app.post('/api/menubar/height', (req, res) => {
    const height = Number(req.body.height)
    if (height > 0) desktop?.fitPopover?.(height)
    res.json({})
  })

  // Read-only data for the Shortcuts actions (shortcuts.ts): the accounts, the unread count (the Dock's total or one
  // account's) and the newest search results across all accounts or one. An account is named by address, name or label,
  // as in dispatch: links.
  const shortcutsAccount = (name: string | undefined) => {
    if (!name) return null
    const account = accountNamed(listAccounts(), String(name))
    if (!account) throw refusal(404, t('Dispatch has no account named {name}.', { name }))
    return account
  }
  app.get('/api/shortcuts/accounts', (req, res) => res.json({ accounts: shortcutsAccountsOf(listAccounts()) }))
  app.get('/api/shortcuts/unread', async (req, res) => {
    const account = shortcutsAccount(req.query.account)
    const counts = await unreadCounts()
    res.json({ unread: account ? (counts.loud[account.id] ?? 0) : counts.total })
  })
  app.get('/api/shortcuts/find', async (req, res) => {
    const account = shortcutsAccount(req.query.account)
    const q = String(req.query.q ?? '').trim()
    if (!q) throw refusal(400, t('Say what to search for.'))
    const limit = limitOf(req.query.limit, 10, 100)
    const searched = account ? [account] : listAccounts()
    const at = req.query.at ? String(req.query.at) : null
    const results = await perAccount('search', searched, async (candidate) => ({ account: candidate, ...(await sourceOf(candidate.id).search('INBOX', await withTaskMail(q), false, at, limit)) }))
    res.json({ messages: shortcutsFound(results.filter((result) => result.messages), limit), ...(searched.length === 1 && { next: results[0].next ?? null }) })
  })

  // What the app can do beyond a browser: Quick Look; whether it handles mail links ('default' if it does, 'other' if it
  // could, null if it can't); whether it opens at login (null if it can't); printing, PDFs and draft windows; opening
  // pages in the browser behind it; the key for mail dragged out to the Finder; whether a keyring protects the secrets'
  // encryption key (only Linux can lack one); Spotlight indexing; Handoff of the open message; and the default
  // browser's name (null if unknown).
  const mailApp = async () => (desktop?.mailApp ? ((await desktop.mailApp.isDefault()) ? 'default' : 'other') : null)
  app.get('/api/bug-report', (req, res) => res.json(bugReport()))

  app.get('/api/desktop', async (req, res) =>
    res.json({
      quickLook: Boolean(desktop?.quickLook),
      thumbnails: Boolean(desktop?.thumbnail),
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

  // Handoff: offers the message the front window is reading (by account and Message-ID) to the user's other devices,
  // with its webmail page (handoff.ts), or nothing when no message is open. A lookup that finishes after a newer request
  // started is discarded.
  let handingOff = 0
  app.post('/api/reading', async (req, res) => {
    const turn = ++handingOff
    res.json({})
    if (!desktop?.reading) return
    const { accountId, messageId } = req.body
    const account = findAccount(accountId)
    if (!account || !messageId) return desktop.reading(null)
    const webpage = await webpageOf(account, messageId)
    if (turn === handingOff) desktop.reading({ ...activityOf(account, messageId), webpage })
  })

  app.post('/api/desktop/mail-app', async (req, res) => {
    await needsApp(desktop, 'mailApp', t('Only the app can open mail links.')).mailApp.makeDefault()
    res.json({ mailApp: await mailApp() })
  })

  app.post('/api/desktop/login', async (req, res) => {
    const { login } = needsApp(desktop, 'login', t('Only the app can open at login.'))
    await login.set(req.body.on === true)
    res.json({ login: await login.on() })
  })

  // Settings → General and ⌘K: check for an update now ('check'), or restart into the downloaded one ('install').
  app.post('/api/desktop/updates', async (req, res) => {
    const { updates } = needsApp(desktop, 'updates', t('Only the app updates itself.'))
    if (req.body.action === 'install') return res.json({ installing: await updates.install(), updates: await updates.state() })
    res.json({ updates: await updates.check({ manual: true }) })
  })

  // Opens a web page in the browser; with `behind`, without bringing the browser forward (used for feed items).
  app.post('/api/open', (req, res) => {
    const desk = needsApp(desktop, 'open', t('Only the app opens pages behind it.'))
    const url = String(req.body.url ?? '')
    if (!/^https?:\/\//i.test(url)) throw refusal(400, t('Only web pages open in the browser.'))
    desk.open(url, { behind: req.body.behind === true })
    res.json({})
  })

  app.post('/api/quicklook', async (req, res) => {
    const desk = needsApp(desktop, 'quickLook', t('Quick Look is only in the app on a Mac.'))
    const { attachment, name } = await attachmentAt(req.body)
    await desk.quickLook(name, attachment.content)
    res.json({})
  })

  // A picture of an attachment's first page; 404 where the system has none for its kind.
  app.get('/api/thumbnail', async (req, res) => {
    const desk = needsApp(desktop, 'thumbnail', t('Only the app makes pictures of files.'))
    const { attachment, name } = await attachmentAt(req.query)
    const png = await desk.thumbnail(name, attachment.content)
    if (!png) throw refusal(404, t('No picture of this file.'))
    res.type('png').set('cache-control', 'private, max-age=86400').send(png)
  })
}

/** How many a request asks for, from 1 to `most`; `fallback` where it asks for none. */
const limitOf = (asked: unknown, fallback: number, most: number) => clamp(Number(asked) || fallback, 1, most)
