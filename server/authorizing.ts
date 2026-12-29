import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import express, { type Express, type NextFunction as Next, type Request as Req, type Response as Res } from 'express'
import * as browsers from './browsers.ts'
import { isLoopback } from './net/public-only.ts'
import { refusal } from './refusal.ts'
import { isHanded } from './routes/files.ts'
import { serving } from './routes/serving.ts'
import { MINUTE_MS } from './text/dates.ts'
import { t } from './text/words.ts'
import { routes } from './api/session.ts'

const SHORTCUTS_READ = ['/shortcuts/accounts', '/shortcuts/unread', '/shortcuts/find']
const WRONG_ALLOWED = 20
const WRONG_FOR = 10 * MINUTE_MS
const TOKEN_HEADER = 'x-dispatch-token'

const digest = (text: unknown) => createHash('sha256').update(String(text)).digest()

function matching(secret: string) {
  const expected = digest(secret)
  return (given: unknown) => typeof given === 'string' && timingSafeEqual(digest(given), expected)
}

function wrongTokens() {
  const wrong: Map<string, number[]> = new Map()
  const lately = (ip: string) => (wrong.get(ip) ?? []).filter((at) => at > Date.now() - WRONG_FOR)
  return {
    tooMany: (ip: string) => !isLoopback(ip) && lately(ip).length >= WRONG_ALLOWED,
    add(ip: string) {
      if (isLoopback(ip)) return
      wrong.set(ip, [...lately(ip), Date.now()])
      if (wrong.size > 10_000) for (const ip of wrong.keys()) if (!lately(ip).length) wrong.delete(ip)
    },
  }
}

const isFileHanded = (req: Req) => req.method === 'GET' && ['/eml', '/mbox'].includes(req.path) && isHanded(String(req.query.selection))

function cookieOf(req: Req, name: string) {
  const found = (req.get('cookie') ?? '').split(/;\s*/).find((cookie) => cookie.startsWith(`${name}=`))
  try {
    return found && decodeURIComponent(found.slice(name.length + 1))
  } catch {
    return undefined
  }
}

// A browser sends a header of the page's own only from that page, never with another site's form or link.
const fromThePage = (req: Req) => req.method === 'GET' || req.get(TOKEN_HEADER) !== undefined

const onThisMachine = (ip: string, host: string) => isLoopback(ip) && isLoopback(host)

export function authorizing(app: Express, { token, listening }: { token: string; listening: () => number | undefined }) {
  const isToken = matching(token)
  const shortcutsKey = randomBytes(24).toString('base64url')
  const isShortcutsKey = matching(shortcutsKey)
  const wrong = wrongTokens()

  const fromShortcuts = (req: Req) => req.method === 'GET' && SHORTCUTS_READ.includes(req.path) && isShortcutsKey(req.get('x-dispatch-shortcuts'))

  // Cookies are scoped by host only, so their names include the port.
  const tokenCookie = () => `dispatch-${listening()}`
  const browserCookie = () => `dispatch-browser-${listening()}`
  const inApi = (secure: boolean) => ({ httpOnly: true, sameSite: 'strict', secure, path: '/api' }) as const
  const signedInFor = (secure: boolean) => ({ ...inApi(secure), maxAge: browsers.SIGNED_IN_UNUSED_FOR })

  const tokenOf = (req: Req) => req.get(TOKEN_HEADER) || (req.method === 'GET' ? cookieOf(req, tokenCookie()) : undefined)

  function browserOf(req: Req, res: Res) {
    const key = cookieOf(req, browserCookie())
    const browser = key && fromThePage(req) ? browsers.signedIn(key) : null
    if (browser?.renewed) res.cookie(browserCookie(), key!, signedInFor(req.secure))
    return browser?.id
  }

  const refusedForNow = () => refusal(429, t('Too many wrong tokens from here. Try again in a few minutes.'))

  function authorize(req: Req, res: Res, next: Next) {
    const ip = req.ip ?? ''
    if (wrong.tooMany(ip)) return next(refusedForNow())
    const given = tokenOf(req)
    if (isToken(given) || isFileHanded(req) || fromShortcuts(req)) return next()
    res.locals.browser = browserOf(req, res)
    if (res.locals.browser) return next()
    if (given) wrong.add(ip)
    res.status(401).json({ error: t('Not authorized.') })
  }

  const api = serving(app, routes)
  app.use('/api/sign-in', express.json({ limit: '1kb' }))
  api.post('/api/sign-in', (req, res) => {
    const ip = req.ip ?? ''
    if (wrong.tooMany(ip)) throw refusedForNow()
    if (!req.secure && !onThisMachine(ip, req.hostname)) throw refusal(400, t('Open this page with https:// to sign in.'))
    if (!isToken(req.body.token)) throw (wrong.add(ip), refusal(401, t('That isn’t this server’s token.')))
    res.cookie(browserCookie(), browsers.signIn(req.get('user-agent')), signedInFor(req.secure)).json({})
  })

  app.use('/api', authorize)
  api.post('/api/session', (req, res) => {
    if (isToken(req.get(TOKEN_HEADER))) res.cookie(tokenCookie(), token, inApi(req.secure))
    res.json({})
  })
  api.post('/api/sign-out', (req, res) => {
    if (res.locals.browser) browsers.signOut(res.locals.browser)
    res.clearCookie(browserCookie(), inApi(req.secure)).json({})
  })
  api.get('/api/browsers', (req, res) => res.json({ browsers: browsers.signedInBrowsers().map((browser) => ({ ...browser, here: browser.id === res.locals.browser })) }))
  api.delete('/api/browsers/:id', (req, res) => {
    browsers.signOut(req.params.id)
    res.json({})
  })

  return { shortcutsKey }
}
