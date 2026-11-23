import express from 'express'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { findAccount, listAccounts } from './accounts/accounts.ts'
import { windowsShown } from './onScreen.ts'
import { settings } from './settings.ts'
import * as cache from './mail/cache.ts'
import { bookingPages as servePages } from './calendar/bookingapp.ts'
import * as link from './link.ts'
import { eventStream } from './eventStream.ts'
import * as log from './log.ts'
import { setPlatform, type Platform } from './platform.ts'
import { pictureOf } from './contacts/pictures.ts'
import * as reach from './net/reach.ts'
import { isLoopback } from './net/public-only.ts'
import { reputation } from './trust/reputation.ts'
import { startRunning, type Running } from './running.ts'
import * as schedule from './mail/schedule.ts'
import { answerTaskReminder } from './system/reminding.ts'
import * as scheduler from './scheduler.ts'
import * as stalls from './stalls.ts'
import * as sync from './mail/sync.ts'
import { setLanguage, t } from './text/words.ts'
import { accountsRoutes } from './routes/accounts.ts'
import { trustRoutes } from './routes/trust.ts'
import { composeRoutes } from './routes/compose.ts'
import { mailRoutes } from './routes/mail.ts'
import { filesRoutes } from './routes/files.ts'
import { isHanded } from './mail/mailfiles.ts'
import { calendarRoutes } from './routes/calendar.ts'
import { desktopRoutes } from './routes/desktop.ts'
import { laterRoutes } from './routes/later.ts'
import { linkRoutes } from './routes/link.ts'
import { feedsRoutes } from './routes/feeds.ts'
import { tasksRoutes } from './routes/tasks.ts'
import { peopleRoutes } from './routes/people.ts'
import { settingsRoutes } from './routes/settings.ts'
import { aiRoutes } from './routes/ai.ts'
import { extensionsRoutes } from './routes/extensions.ts'
import { voiceRoutes } from './routes/voice.ts'
import { servers } from './accounts/adding.ts'
import type { Context } from './routes/shared.ts'
import type { MailAccount } from './mail/imap.ts'
import type { NextFunction as Next, Request as Req, Response as Res } from 'express'
import type { Abilities } from './api/desktop.js'
import type { Settings } from './api/settings.js'
import type { App } from './api/session.js'
import type { AddressInfo } from 'node:net'
import * as connections from './mail/connections.ts'

/** The options of startServer, documented above it. */
type Options = Omit<Running, 'broadcast' | 'tell' | 'bookingPages'> & {
  platform?: Platform
  host?: string
  anyHost?: boolean
  booking?: boolean
  trustProxy?: unknown
  port?: number
  token?: string
  staticDir?: string
  openExternal?: (url: string) => unknown
  desktop?: Abilities
  keepLog?: boolean
}

/**
 * Serves the UI and its API on 127.0.0.1, or on `host` for a standalone server (standalone.ts). Every API call carries
 * the token handed to the window that opens the UI.
 *
 * Callbacks:
 * - `onNewMail(account, messages, { sound })`: new mail, each message with its notification `preview` and whether it is
 *   from a `vip`; `sound` follows Settings → Notifications.
 * - `onRead(accountId, uid)`: a notified message was read or left the inbox, so its notification can be withdrawn.
 * - `onBadge(text)`: the Dock badge text for unread mail (Settings → General).
 * - `onAlert(text)`: news to show even with the window in the background, e.g. mail that could not be sent.
 * - `onReminder(occurrence, { sound })`: an event is about to start (see calendars.js `due`).
 * - `onTaskReminder(task, { sound })`: a task's reminder time came; `onTasksDue(tasks, { sound })`: each morning, the
 *   tasks due today (see tasks.js `due` and `morningDue`).
 *
 * Returned: `broadcast` sends an event to every window, `tell` to one main window and holds it until one listens;
 * `mailAction(conversation, action)` does what a mail notification's buttons do; `snoozeReminder(occurrence)` repeats an event's reminder after five minutes.
 *
 * `keepLog` writes the log in the app data folder (log.js); `keepCache` keeps the mail copy that lists, conversations
 * and search read first (CACHE.md). Most tests leave both off.
 *
 * `desktop` is what only the app can do:
 * - `quickLook(filename, content)`: show a file in Quick Look.
 * - `mailApp.isDefault()` / `mailApp.makeDefault()`: whether Dispatch opens mail links, and making it so.
 * - `login.on()` / `login.set(on)`: whether it opens at login.
 * - `updates`: self-updating (updates.js).
 * - `theme(theme)`: light, dark or system (Settings → Appearance).
 * - `keys(changed)`: the menu bar's keys (Settings → Shortcuts).
 * - `language(language)`: the app's language (Settings → General).
 * - `print(html, allowed, title)` / `pdf(html, allowed)`: print dialog or PDF for a page the UI made; only the addresses
 *   in `allowed` load from the web.
 * - `chooseFolder()`: asks for a folder; resolves to its path, or nothing if cancelled.
 * - `windows.open(id)` / `windows.close(id)`: a draft in its own window, which reads it from /api/windows/:id.
 * - `windows.main()`: opens the main window if none is open.
 * - `windows.front()`: brings the main window in front of other apps' windows, opening one if none is open.
 * - `windows.view(id, link)`: opens another main window `id` that the server sends to the dispatch: link; that window
 *   shows only the link, sized to fit.
 *
 * `staticDir` is the UI to serve; without it (the default for a standalone server unless DISPATCH_UI is set) only the API
 * and booking pages answer. `platform` supplies the app data folder and the secrets' key (platform.ts); tests set it once
 * in test/server-setup.ts.
 */
export async function startServer({
  platform,
  host = '127.0.0.1',
  anyHost = false,
  booking: bookingPages = false,
  trustProxy,
  port,
  token = randomBytes(24).toString('base64url'),
  staticDir,
  openExternal,
  onBadge,
  onNewMail,
  onRead,
  onReminder,
  onTaskReminder,
  onTasksDue,
  onAlert,
  desktop,
  keepLog,
  keepCache,
}: Options) {
  // An empty token would match a request that sends none.
  if (typeof token !== 'string' || !token.trim()) throw new Error(t('The server needs a token that is not empty.'))
  if (platform) setPlatform(platform)
  const app = express()
  // Event-loop stalls are logged with the request that caused them (stalls.js).
  app.use(stalls.requests)
  let listeningPort: number | undefined
  if (keepLog) (log.openLog(), stalls.start())
  if (keepCache) cache.open()
  // Drop the mail copy of accounts removed while Dispatch quit before forgetAccount finished.
  for (const id of cache.keptAccounts()) if (!findAccount(id)) cache.forget(id)
  // Later log lines refer to accounts by ID; log each account's servers once.
  listAccounts().forEach((account: MailAccount) => log.info('account', servers(account)))
  /** Shows the settings in `changes` that the app shows: theme, keys, menu bar icon and language. */
  const shownByApp = (changes: Partial<Settings>) => {
    if ('appearance' in changes) desktop?.theme?.(changes.appearance?.theme)
    if ('keys' in changes) desktop?.keys?.(changes.keys)
    if ('menuBar' in changes) desktop?.menuBar?.(changes.menuBar === true)
    // The language of server messages (sign-in errors, notices). The app resolves 'system' to the system languages and
    // uses it for the menu and notifications too; without `desktop`, the server speaks English.
    if ('language' in changes) (setLanguage(changes.language), desktop?.language?.(changes.language))
  }
  const { appearance, keys, menuBar, language } = settings()
  shownByApp({ appearance, keys, menuBar, language })

  const events = eventStream()
  const { broadcast, tell, toWindow } = events
  const running = startRunning({ broadcast, tell, onAlert, onBadge, onNewMail, onRead, onReminder, onTaskReminder, onTasksDue, bookingPages, keepCache })

  // Requests must name this machine as host, so a web page elsewhere can't reach the API through DNS rebinding.
  // A standalone server (standalone.ts) answers to any host, behind the token.
  app.use((req: Req, res: Res, next: Next) => (anyHost || /^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '') ? next() : res.status(403).end()))
  // Public source-code link, reachable from booking pages without exposing the API or mail.
  app.get('/source', (req: Req, res: Res) => {
    const target = process.env.DISPATCH_SOURCE_URL ?? 'https://github.com/fynsta/dispatch'
    res.redirect(/^https?:\/\//i.test(target) ? target : 'https://github.com/fynsta/dispatch')
  })

  if (bookingPages) servePages(app, { trustProxy })

  // Secrets are compared as digests in constant time so timing leaks nothing about how much of a wrong one matched
  // (a standalone server is reachable over the network).
  const digest = (text: unknown) => createHash('sha256').update(String(text)).digest()
  const matching = (secret: string) => {
    const expected = digest(secret)
    return (given: unknown) => typeof given === 'string' && timingSafeEqual(digest(given), expected)
  }
  const isToken = matching(token)
  const asFile = (req: Req) => req.method === 'GET' && ['/eml', '/mbox'].includes(req.path) && isHanded(String(req.query.selection))
  // The Shortcuts actions use their own read-only key for GETs under /api/shortcuts/ (shortcuts.ts).
  const shortcutsKey = randomBytes(24).toString('base64url')
  const isShortcutsKey = matching(shortcutsKey)
  const fromShortcuts = (req: Req) => req.method === 'GET' && req.path.startsWith('/shortcuts/') && isShortcutsKey(req.get('x-dispatch-shortcuts'))
  // Resources the page loads by URL (pictures, attachments, events) can't carry a header, so they use a cookie the page
  // requests with the token at startup (/api/session); this keeps the token out of URLs that proxies or history record.
  // The name includes the port because cookies are scoped by host only. Only GETs accept it, so another page on the same
  // site can't change anything.
  const cookieName = () => `dispatch-${listeningPort}`
  const fromCookie = (req: Req) => {
    if (req.method !== 'GET') return undefined
    const found = (req.get('cookie') ?? '').split(/;\s*/).find((cookie: string) => cookie.startsWith(`${cookieName()}=`))
    try {
      return found && decodeURIComponent(found.slice(cookieName().length + 1))
    } catch {
      return undefined
    }
  }
  // An IP address with 20 wrong tokens in ten minutes is refused until they age out, so a token can't be brute-forced.
  // Local addresses (the app's window, a proxy beside the server) are never limited.
  const wrong: Map<string, number[]> = new Map()
  const wrongLately = (ip: string, now = Date.now()) => (wrong.get(ip) ?? []).filter((at) => at > now - 10 * 60_000)
  app.use('/api', (req: Req, res: Res, next: Next) => {
    const ip = req.ip ?? ''
    if (!isLoopback(ip) && wrongLately(ip).length >= 20) return res.status(429).json({ error: t('Too many wrong tokens from here. Try again in a few minutes.') })
    if (isToken(req.get('x-dispatch-token') ?? fromCookie(req)) || asFile(req) || fromShortcuts(req)) return next()
    if (!isLoopback(ip)) {
      wrong.set(ip, [...wrongLately(ip), Date.now()])
      if (wrong.size > 10_000) for (const ip of wrong.keys()) if (!wrongLately(ip).length) wrong.delete(ip)
    }
    res.status(401).json({ error: t('Not authorised.') })
  })
  /** The window's session cookie and its event stream. */
  function sessionRoutes(app: App) {
    app.post('/api/session', (req, res) => {
      if (!isToken(req.get('x-dispatch-token'))) return res.status(401).json({ error: t('Not authorised.') })
      res.cookie(cookieName(), token, { httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/api' }).json({})
    })

    app.get('/api/events', (req, res) => {
      res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-store' }).flushHeaders()
      const named = (value: unknown) => (value ? String(value) : undefined)
      events.listen(res, { window: named(req.query.window), main: named(req.query.main) }, (closed) => req.on('close', closed))
    })
  }
  sessionRoutes(app)
  // Drafts carry attachments as base64: 200 MB of JSON holds about 150 MB of files, the most any mail server accepts, so
  // the mail server's own refusal applies rather than this limit. Only routes that carry drafts, templates or task files
  // accept that much.
  const withFiles = /^\/(drafts|send|schedule|kept|templates|cloud\/upload|link\/jobs|tasks\/[^/]+\/files)$/
  const smallJson = express.json({ limit: '1mb' })
  const bigJson = express.json({ limit: '200mb' })
  app.use('/api', (req: Req, res: Res, next: Next) => (withFiles.test(req.path) ? bigJson : smallJson)(req, res, next))
  // When linked to a Dispatch server, any change here may affect what it was handed, so sync after each write. Choosing
  // messages to save as mbox changes nothing.
  app.use('/api', (req: Req, res: Res, next: Next) => {
    if (req.method !== 'GET' && !req.path.startsWith('/link') && !req.path.startsWith('/server') && req.path !== '/mbox') res.on('finish', link.soon)
    next()
  })

  // What the route files (routes/) share from this closure.
  const restart = (changes: Partial<Settings>) => (shownByApp(changes), running.restart(changes))
  const ctx: Context = { ...running, restart, broadcast, desktop, listening: () => listeningPort, openExternal, tell }
  accountsRoutes(app, ctx)
  trustRoutes(app)
  composeRoutes(app, ctx)
  mailRoutes(app, ctx)
  filesRoutes(app, ctx)
  calendarRoutes(app, ctx)
  desktopRoutes(app, ctx)
  laterRoutes(app)
  linkRoutes(app, ctx)
  feedsRoutes(app, ctx)
  tasksRoutes(app, ctx)
  peopleRoutes(app, ctx)
  settingsRoutes(app, ctx)
  aiRoutes(app, ctx)
  extensionsRoutes(app)
  voiceRoutes(app, ctx)

  // Only the app's own scripts run; mail is shown in a frame without scripts and may load images, video and styles from
  // anywhere. The frame's srcdoc inherits this policy, so what it may load is allowed here.
  const policy = "default-src 'self'; script-src 'self'; img-src * data: blob:; media-src * data: blob:; style-src * 'unsafe-inline'; font-src * data:; frame-src 'self'; connect-src 'self'"
  app.use((req: Req, res: Res, next: Next) => (res.set('Content-Security-Policy', policy), next()))
  if (staticDir) app.use(express.static(staticDir))

  app.use((error: any, req: Req, res: Res, next: Next) => {
    // Log the path only; the query contains search terms.
    log.warn(`${req.method} ${req.path} failed`, { error })
    // `access`: the provider hasn't granted `permission` (oauth.js), e.g. for an account added before Dispatch asked for
    // it, or one whose owner or admin left it out; signing in again may grant it. `accountId` says which account asked.
    // A connection refused on every address of a host has no message of its own.
    const message = error.message || (reach.unreachable(error) ? t('The server can’t be reached.') : t('Something went wrong.'))
    // An error with its own `status` (thrown refusals, the body parser's) keeps it.
    const status = error.access ? 403 : Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500
    res.status(status).json({ error: message, ...error.more, ...(error.access && { access: error.access, permission: error.permission, accountId: error.accountId }) })
  })

  const listener = app.listen(port ?? 0, host)
  await once(listener, 'listening')
  listeningPort = (listener.address() as AddressInfo).port
  const taskAction = (id: string, action: string) => answerTaskReminder(id, action).then(() => broadcast({ type: 'tasks' }))

  // On quit, send mail held for undo, then log out of every mail server; a dropped connection would count against the
  // account's connection limit for a while.
  const close = async () => {
    reputation().stop()
    scheduler.stopAll()
    await schedule.leaving().catch((error) => log.error('schedule: could not send what was held, as Dispatch quit', { error }))
    await Promise.all([sync.stopAll(), connections.closeAll()])
  }
  return { url: `http://127.0.0.1:${listeningPort}/?token=${token}`, shortcutsKey, broadcast, tell, toWindow, mailAction: running.mailAction, snoozeReminder: running.snoozeReminder, taskAction, pictureOf, windowsShown, automaticUpdates: () => settings().autoUpdate !== false, close, holding: schedule.holding }
}
