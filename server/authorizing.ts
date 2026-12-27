import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { isLoopback } from './net/public-only.ts'
import { isHanded } from './routes/files.ts'
import { MINUTE_MS } from './text/dates.ts'
import { t } from './text/words.ts'
import type { Handler } from './api/routes.ts'
import type { routes } from './api/session.ts'
import type { NextFunction as Next, Request as Req, Response as Res } from 'express'

const SHORTCUTS_READ = ['/shortcuts/accounts', '/shortcuts/unread', '/shortcuts/find']
const WRONG_ALLOWED = 20
const WRONG_FOR = 10 * MINUTE_MS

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

export function authorizing({ token, listening }: { token: string; listening: () => number | undefined }) {
  const isToken = matching(token)
  const shortcutsKey = randomBytes(24).toString('base64url')
  const isShortcutsKey = matching(shortcutsKey)
  const wrong = wrongTokens()

  const fromShortcuts = (req: Req) => req.method === 'GET' && SHORTCUTS_READ.includes(req.path) && isShortcutsKey(req.get('x-dispatch-shortcuts'))

  // Cookies are scoped by host only, so the name includes the port.
  const cookieName = () => `dispatch-${listening()}`

  function cookieOf(req: Req) {
    if (req.method !== 'GET') return undefined
    const found = (req.get('cookie') ?? '').split(/;\s*/).find((cookie) => cookie.startsWith(`${cookieName()}=`))
    try {
      return found && decodeURIComponent(found.slice(cookieName().length + 1))
    } catch {
      return undefined
    }
  }

  const refuse = (res: { status: (code: number) => { json: (answer: { error: string }) => unknown } }) => res.status(401).json({ error: t('Not authorized.') })

  function authorize(req: Req, res: Res, next: Next) {
    const ip = req.ip ?? ''
    if (wrong.tooMany(ip)) return res.status(429).json({ error: t('Too many wrong tokens from here. Try again in a few minutes.') })
    if (isToken(req.get('x-dispatch-token') ?? cookieOf(req)) || isFileHanded(req) || fromShortcuts(req)) return next()
    wrong.add(ip)
    refuse(res)
  }

  const startSession: Handler<'/api/session', (typeof routes)['POST /api/session']> = (req, res) => {
    if (!isToken(req.get('x-dispatch-token'))) return refuse(res)
    res.cookie(cookieName(), token, { httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/api' }).json({})
  }

  return { shortcutsKey, authorize, startSession }
}
