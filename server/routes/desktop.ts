import { randomUUID } from 'node:crypto'
import { findAccount, listAccounts } from '../accounts/accounts.ts'
import { withSplitMail, withTaskMail } from '../expandedQueries.ts'
import { menuBarMail } from '../mail/menubar.ts'
import { settings } from '../settings.ts'
import { accountsOf as shortcutsAccountsOf, found as shortcutsFound } from '../system/shortcuts.ts'
import { accountNamed } from '../system/dispatchLinks.ts'
import { sourceOf } from '../mail/sources.ts'
import * as spotlight from '../system/spotlight.ts'
import { activityOf, webpageOf } from '../system/handoff.ts'
import { listShown } from '../onScreen.ts'
import { t } from '../text/words.ts'
import { perAccount } from '../accounts/peraccount.ts'
import { bugReport } from '../system/report.ts'
import { clamp } from '../numbers.ts'
import { refusal } from '../refusal.ts'
import { attachmentAt, needsApp, type Context } from './shared.ts'
import * as log from '../log.ts'
import { routes } from '../api/desktop.ts'
import { serving } from './serving.ts'
import type { Express } from 'express'

const LOGGED_MOST = 4000

export function desktopRoutes(server: Express, { broadcast, desktop, lastUnread, tell, unreadCounts }: Context) {
  const app = serving(server, routes)
  const windows = new Map()
  app.post('/api/windows', (req, res) => {
    const desk = needsApp(desktop, 'windows', t('Drafts open in windows of their own only in the app.'))
    const id = randomUUID()
    windows.set(id, { draft: { ...req.body.draft, kept: req.body.draft?.kept ?? randomUUID() }, error: req.body.error })
    desk.windows.open(id)
    res.json({ id })
  })
  app.post('/api/windows/main', (req, res) => {
    if (!desktop?.windows?.view) throw refusal(404, t('New windows open only in the app.'))
    const id = randomUUID()
    const link = req.body.link ?? ''
    if (link) tell({ type: 'link', url: link }, id)
    desktop.windows.view(id, link)
    res.json({ id })
  })
  app.get('/api/windows/:id', (req, res) => {
    const opened = windows.get(req.params.id)
    if (!opened) throw refusal(404, t('This draft is no longer open here.'))
    res.json(opened)
  })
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

  app.get('/api/menubar', async (req, res) => {
    const limit = limitOf(req.query.limit, 5, 20)
    const searches = await withSplitMail(settings().searches)
    const [counts, mail] = await Promise.all([lastUnread(), menuBarMail(limit, searches)])
    res.json({ unread: counts.total, mail })
  })
  app.post('/api/menubar', (req, res) => {
    const { action, mail: item, text } = req.body
    if (action === 'reply') {
      desktop?.windows?.main?.()
      tell({ type: 'reply', item: { accountId: item.accountId, folder: item.folder, uid: item.uid, messageId: item.messageId }, text: text ?? '' })
    } else {
      desktop?.windows?.front?.()
      tell({ type: 'open', id: item.id, accountId: item.accountId, messageId: item.messageId })
    }
    res.json({})
  })
  app.post('/api/menubar/height', (req, res) => {
    const { height } = req.body
    if (height > 0) desktop?.fitPopover?.(height)
    res.json({})
  })

  const shortcutsAccount = (name: string | undefined) => {
    if (!name) return null
    const account = accountNamed(listAccounts(), name)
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
    const q = (req.query.q ?? '').trim()
    if (!q) throw refusal(400, t('Say what to search for.'))
    const limit = limitOf(req.query.limit, 10, 100)
    const searched = account ? [account] : listAccounts()
    const at = req.query.at || null
    const results = await perAccount('search', searched, async (candidate) => ({ account: candidate, ...(await sourceOf(candidate.id).search('INBOX', await withTaskMail(q), { at, most: limit })) }))
    res.json({ messages: shortcutsFound(results.filter((result) => result.messages), limit), ...(searched.length === 1 && { next: results[0].next ?? null }) })
  })

  const opens = async (app: 'mailApp' | 'calendarApp'): Promise<'default' | 'other' | null> => (desktop?.[app] ? ((await desktop[app].isDefault()) ? 'default' : 'other') : null)
  const defaultApps = async () => ({ mailApp: await opens('mailApp'), calendarApp: await opens('calendarApp') })
  app.get('/api/bug-report', (req, res) => res.json(bugReport()))
  app.post('/api/window-error', (req, res) => {
    log.error('window: uncaught', { message: req.body.message.slice(0, LOGGED_MOST), stack: (req.body.stack ?? '').slice(0, LOGGED_MOST) })
    res.json({})
  })

  app.get('/api/desktop', async (req, res) =>
    res.json({
      quickLook: Boolean(desktop?.quickLook),
      thumbnails: Boolean(desktop?.thumbnail),
      ...(await defaultApps()),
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
      tab: !desktop,
    }),
  )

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

  app.post('/api/zoom', (req, res) => {
    const { by } = req.body
    if (by !== -1 && by !== 0 && by !== 1) throw refusal(400, t('Zoom by -1, 0 or 1.'))
    needsApp(desktop, 'zoomBy', t('Only the app zooms its windows.')).zoomBy(by)
    res.json({})
  })

  app.post('/api/list-shown', (req, res) => {
    listShown(req.body.view)
    res.json({})
  })

  app.post('/api/desktop/default-app', async (req, res) => {
    const { app } = req.body
    await needsApp(desktop, app, t('Only the app can open links.'))[app]!.makeDefault()
    res.json(await defaultApps())
  })

  app.post('/api/desktop/login', async (req, res) => {
    const { login } = needsApp(desktop, 'login', t('Only the app can open at login.'))
    await login.set(req.body.on)
    res.json({ login: await login.on() })
  })

  app.post('/api/desktop/updates', async (req, res) => {
    const { updates } = needsApp(desktop, 'updates', t('Only the app updates itself.'))
    if (req.body.action === 'install') return res.json({ installing: await updates.install(), updates: await updates.state() })
    res.json({ updates: await updates.check({ manual: true }) })
  })

  app.post('/api/open', (req, res) => {
    const desk = needsApp(desktop, 'open', t('Only the app can open web pages.'))
    const { url, behind = false } = req.body
    if (!/^https?:\/\//i.test(url)) throw refusal(400, t('Only web pages open in the browser.'))
    desk.open(url, { behind })
    res.json({})
  })

  app.post('/api/quicklook', async (req, res) => {
    const desk = needsApp(desktop, 'quickLook', t('Quick Look is only in the app on a Mac.'))
    const { attachment, name } = await attachmentAt(req.body)
    await desk.quickLook(name, attachment.content)
    res.json({})
  })

  app.get('/api/thumbnail', async (req, res) => {
    const desk = needsApp(desktop, 'thumbnail', t('Only the app can preview files.'))
    const { attachment, name } = await attachmentAt(req.query)
    const png = await desk.thumbnail(name, attachment.content)
    if (!png) throw refusal(404, t('No preview for this file.'))
    res.type('png').set('cache-control', 'private, max-age=86400').send(png)
  })
}

const limitOf = (asked: string | undefined, fallback: number, most: number) => clamp(Number(asked) || fallback, 1, most)
