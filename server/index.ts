import express from 'express'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { findAccount, getAccount, listAccounts } from './accounts/accounts.ts'
import { windowsShown } from './onScreen.ts'
import { onSettingsChanged, settings } from './settings.ts'
import * as cache from './mail/cache.ts'
import * as mailFolders from './mail/folders.ts'
import * as outbox from './mail/outbox.ts'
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
import { serving } from './routes/serving.ts'
import { routes as session } from './api/session.ts'
import { trustRoutes } from './routes/trust.ts'
import { composeRoutes } from './routes/compose.ts'
import { mailRoutes } from './routes/mail.ts'
import { filesRoutes, isHanded } from './routes/files.ts'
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
import type { Abilities } from './api/desktop.ts'
import type { AddressInfo } from 'node:net'
import * as connections from './mail/connections.ts'
import { MINUTE_MS } from './text/dates.ts'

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
  if (typeof token !== 'string' || !token.trim()) throw new Error(t('The server needs a token that is not empty.'))
  if (platform) setPlatform(platform)
  const app = express()
  app.use(stalls.requests)
  let listeningPort: number | undefined
  if (keepLog) (log.openLog(), stalls.start())
  if (keepCache) cache.open()
  for (const id of cache.keptAccounts()) if (!findAccount(id)) cache.forget(id)
  listAccounts().forEach((account: MailAccount) => log.info('account', servers(account)))
  const shownByApp = (changes: object) => {
    const { appearance, keys, menuBar, language } = settings()
    if ('appearance' in changes) desktop?.theme?.(appearance.theme)
    if ('keys' in changes) desktop?.keys?.(keys)
    if ('menuBar' in changes) desktop?.menuBar?.(menuBar)
    if ('language' in changes) (setLanguage(language), desktop?.language?.(language))
  }
  shownByApp(settings())

  const events = eventStream()
  const { broadcast, tell, toWindow } = events
  const running = startRunning({ broadcast, tell, onAlert, onBadge, onNewMail, onRead, onReminder, onTaskReminder, onTasksDue, bookingPages, keepCache })

  app.use((req: Req, res: Res, next: Next) => (anyHost || /^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '') ? next() : res.status(403).end()))
  app.get('/source', (req: Req, res: Res) => {
    const target = process.env.DISPATCH_SOURCE_URL ?? 'https://github.com/fynsta/dispatch'
    res.redirect(/^https?:\/\//i.test(target) ? target : 'https://github.com/fynsta/dispatch')
  })

  if (bookingPages) servePages(app, { trustProxy })

  const digest = (text: unknown) => createHash('sha256').update(String(text)).digest()
  const matching = (secret: string) => {
    const expected = digest(secret)
    return (given: unknown) => typeof given === 'string' && timingSafeEqual(digest(given), expected)
  }
  const isToken = matching(token)
  const asFile = (req: Req) => req.method === 'GET' && ['/eml', '/mbox'].includes(req.path) && isHanded(String(req.query.selection))
  const shortcutsKey = randomBytes(24).toString('base64url')
  const isShortcutsKey = matching(shortcutsKey)
  const SHORTCUTS_READ = ['/shortcuts/accounts', '/shortcuts/unread', '/shortcuts/find']
  const fromShortcuts = (req: Req) => req.method === 'GET' && SHORTCUTS_READ.includes(req.path) && isShortcutsKey(req.get('x-dispatch-shortcuts'))
  // Cookies are scoped by host only, so the name includes the port.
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
  const wrong: Map<string, number[]> = new Map()
  const wrongLately = (ip: string) => (wrong.get(ip) ?? []).filter((at) => at > Date.now() - 10 * MINUTE_MS)
  app.use('/api', (req: Req, res: Res, next: Next) => {
    const ip = req.ip ?? ''
    if (!isLoopback(ip) && wrongLately(ip).length >= 20) return res.status(429).json({ error: t('Too many wrong tokens from here. Try again in a few minutes.') })
    if (isToken(req.get('x-dispatch-token') ?? fromCookie(req)) || asFile(req) || fromShortcuts(req)) return next()
    if (!isLoopback(ip)) {
      wrong.set(ip, [...wrongLately(ip), Date.now()])
      if (wrong.size > 10_000) for (const ip of wrong.keys()) if (!wrongLately(ip).length) wrong.delete(ip)
    }
    res.status(401).json({ error: t('Not authorized.') })
  })
  const sessionApp = serving(app, session)
  sessionApp.post('/api/session', (req, res) => {
    if (!isToken(req.get('x-dispatch-token'))) return res.status(401).json({ error: t('Not authorized.') })
    res.cookie(cookieName(), token, { httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/api' }).json({})
  })

  sessionApp.get('/api/events', (req, res) => {
    res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-store' }).flushHeaders()
    events.listen(res, { window: req.query.window || undefined, main: req.query.main || undefined }, (closed) => req.on('close', closed))
  })

  const withFiles = /^\/(drafts|send|schedule|kept|templates|cloud\/upload|link\/jobs|tasks\/[^/]+\/files|calendars\/[^/]+\/import|contacts\/import)$/
  const smallJson = express.json({ limit: '1mb' })
  const bigJson = express.json({ limit: '200mb' })
  app.use('/api', (req: Req, res: Res, next: Next) => (withFiles.test(req.path) ? bigJson : smallJson)(req, res, next))
  app.use('/api', (req: Req, res: Res, next: Next) => {
    if (req.method !== 'GET' && !req.path.startsWith('/link') && !req.path.startsWith('/server') && req.path !== '/mbox') res.on('finish', link.soon)
    next()
  })

  onSettingsChanged({ changed: (changes) => (shownByApp(changes), running.restart(changes)) })
  const ctx: Context = { ...running, broadcast, desktop, listening: () => listeningPort, openExternal, tell }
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

  const policy = "default-src 'self'; script-src 'self'; img-src * data: blob:; media-src * data: blob:; style-src * 'unsafe-inline'; font-src * data:; frame-src 'self'; connect-src 'self' blob:"
  app.use((req: Req, res: Res, next: Next) => (res.set('Content-Security-Policy', policy), next()))
  if (staticDir) app.use(express.static(staticDir))

  app.use((error: any, req: Req, res: Res, next: Next) => {
    log.warn(`${req.method} ${req.path} failed`, { error })
    const message = error.message || (reach.unreachable(error) ? t('The server can’t be reached.') : t('Something went wrong.'))
    const status = error.access ? 403 : Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500
    res.status(status).json({ error: message, ...error.more, ...(error.access && { access: error.access, permission: error.permission, accountId: error.accountId }) })
  })

  const listener = app.listen(port ?? 0, host)
  await once(listener, 'listening')
  listeningPort = (listener.address() as AddressInfo).port

  const close = async () => {
    reputation().stop()
    scheduler.stopAll()
    await schedule.leaving().catch((error) => log.error('schedule: could not send what was held, as Dispatch quit', { error }))
    await Promise.all([sync.stopAll(), connections.closeAll()])
  }
  const hasDoneFolder = ({ accountId, folder }: { accountId: string; folder: string }) => mailFolders.hasDoneFolder(getAccount(accountId), folder)
  const makeDoneFolder = (accountId: string) => outbox.doneFolder(getAccount(accountId))
  return { url: `http://127.0.0.1:${listeningPort}/?token=${token}`, shortcutsKey, broadcast, tell, toWindow, mailAction: running.mailAction, hasDoneFolder, makeDoneFolder, snoozeReminder: running.snoozeReminder, taskAction: answerTaskReminder, pictureOf, windowsShown, automaticUpdates: () => settings().autoUpdate, close, holding: schedule.holding }
}
