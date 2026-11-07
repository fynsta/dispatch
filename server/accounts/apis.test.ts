import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { unreachable } from '../net/reach.ts'
import { askGoogle, askGraph, asMailbox, googlePages, graphPages, graphToken, lacksScope } from './apis.ts'

const oauth = vi.hoisted(() => ({ accessToken: vi.fn(), hasScope: vi.fn() }))
vi.mock('./oauth.ts', async (importOriginal) => ({ ...(await importOriginal()), ...oauth }))

const account = { id: 'a1', kind: 'microsoft' as const, via: undefined }
const answer = (status: number, body?: unknown) => vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: status < 400, status, json: async () => (body === undefined ? Promise.reject(new SyntaxError('no JSON')) : body) }))
const refused = () => Object.assign(new Error('Sign in again.'), { access: 'microsoft' })
const NOT_CONSENTED = new Error('AADSTS65001: The user or administrator has not consented to use the application.')

beforeEach(() => {
  oauth.accessToken.mockResolvedValue('tok')
  oauth.hasScope.mockResolvedValue(true)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('askGraph', () => {
  it('asks a path under Graph with the token, giving up after 30 seconds, and answers the JSON', async () => {
    const fetch = answer(200, { value: [1] })
    vi.stubGlobal('fetch', fetch)
    expect(await askGraph(account, 'me/people', { params: { $top: 5, $skip: null } })).toEqual({ value: [1] })
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('https://graph.microsoft.com/v1.0/me/people?%24top=5')
    expect(init!.headers).toEqual({ authorization: 'Bearer tok' })
    expect(init!.signal).toBeInstanceOf(AbortSignal)
  })

  it('says Microsoft couldn’t be reached, keeping why', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }))))
    const error = await askGraph(account, 'me').catch((e) => e)
    expect(error.message).toBe('Could not reach Microsoft.')
    expect(unreachable(error)).toBe(true)
  })

  it('says Microsoft took too long', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError'))))
    await expect(askGraph(account, 'me')).rejects.toThrow('Microsoft took too long to answer.')
  })

  it('throws Graph’s message with its status and code, or says what it answered', async () => {
    vi.stubGlobal('fetch', answer(400, { error: { code: 'ErrorInvalidRequest', message: 'Bad filter.' } }))
    await expect(askGraph(account, 'me')).rejects.toMatchObject({ message: 'Bad filter.', status: 400, code: 'ErrorInvalidRequest' })
    vi.stubGlobal('fetch', answer(500))
    await expect(askGraph(account, 'me')).rejects.toMatchObject({ message: 'Microsoft answered 500.', status: 500 })
  })

  it('asks to sign in again while Microsoft refuses the token, and where Graph answers 401 or 403', async () => {
    oauth.accessToken.mockRejectedValueOnce(NOT_CONSENTED)
    await expect(askGraph(account, 'me', { scope: 'Tasks.ReadWrite', refused })).rejects.toMatchObject({ access: 'microsoft' })
    expect(oauth.accessToken).toHaveBeenCalledWith(account, 'Tasks.ReadWrite')
    vi.stubGlobal('fetch', answer(403, { error: { message: 'Access is denied.' } }))
    await expect(askGraph(account, 'me', { refused })).rejects.toMatchObject({ access: 'microsoft' })
    const forbidden = vi.fn((said?: string) => new Error(`No: ${said}`))
    await expect(askGraph(account, 'me', { refused, forbidden })).rejects.toThrow('No: Access is denied.')
  })

  it('takes something a DELETE finds gone as gone, and `absent` statuses as nothing there', async () => {
    vi.stubGlobal('fetch', answer(404, { error: { message: 'Not found.' } }))
    expect(await askGraph(account, 'me/events/1', { method: 'DELETE' })).toEqual({})
    expect(await askGraph(account, 'users/x', { absent: [404] })).toBeUndefined()
    await expect(askGraph(account, 'me/events/1')).rejects.toMatchObject({ status: 404 })
  })
})

describe('graphToken', () => {
  it('passes other refusals of the token on as they are', async () => {
    oauth.accessToken.mockRejectedValueOnce(new Error('Token has been expired or revoked.'))
    await expect(graphToken(account, 'x', refused)).rejects.toThrow('Token has been expired or revoked.')
  })
})

describe('askGoogle', () => {
  it('asks to sign in again before asking, for a scope the account hasn’t allowed', async () => {
    oauth.hasScope.mockResolvedValueOnce(false)
    const fetch = answer(200, {})
    vi.stubGlobal('fetch', fetch)
    await expect(askGoogle(account, 'https://tasks.googleapis.com/tasks/v1/x', { name: 'Google Tasks', scope: 'tasks', refused })).rejects.toMatchObject({ access: 'microsoft' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('asks to sign in again where Google says the token lacks a scope, in either of its ways of saying so', async () => {
    for (const error of [{ details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] }, { errors: [{ reason: 'insufficientPermissions' }] }]) {
      vi.stubGlobal('fetch', answer(403, { error }))
      await expect(askGoogle(account, 'https://x.googleapis.com/', { name: 'Google', refused })).rejects.toMatchObject({ access: 'microsoft' })
      const plain = await askGoogle(account, 'https://x.googleapis.com/', { name: 'Google' }).catch((e) => e)
      expect(lacksScope(plain)).toBe(true)
    }
  })

  it('names the API in what it answered, and Google’s reasons', async () => {
    vi.stubGlobal('fetch', answer(410, { error: { errors: [{ reason: 'fullSyncRequired' }] } }))
    await expect(askGoogle(account, 'https://x.googleapis.com/', { name: 'Google Calendar' })).rejects.toMatchObject({ message: 'Google Calendar answered 410.', status: 410, reasons: ['fullSyncRequired'] })
  })
})

describe('pagers', () => {
  it('reads Google’s pages by their tokens, with the sync token the last gives', async () => {
    const page = vi.fn(async (token?: string) => (token ? { items: [2], nextSyncToken: 's' } : { items: [1], nextPageToken: 'p2' }))
    expect(await googlePages(page)).toEqual({ items: [1, 2], syncToken: 's' })
    expect(page.mock.calls).toEqual([[undefined], ['p2']])
  })

  it('reads Graph’s pages by their links, up to `most`, with the delta link the last gives', async () => {
    const pages: Record<string, unknown> = { first: { value: [1], '@odata.nextLink': 'second' }, second: { value: [2], '@odata.nextLink': 'third' }, third: { value: [3], '@odata.deltaLink': 'delta' } }
    expect(await graphPages(async (url) => pages[url], 'first')).toEqual({ items: [1, 2, 3], deltaLink: 'delta' })
    expect(await graphPages(async (url) => pages[url], 'first', 2)).toEqual({ items: [1, 2], deltaLink: null })
  })
})

describe('asMailbox', () => {
  it('asks a shared mailbox’s own path in place of the member’s', () => {
    expect(asMailbox({ via: 'a1', email: 'team@work.org' }, 'me/calendars')).toBe('users/team@work.org/calendars')
    expect(asMailbox({ via: undefined, email: 'me@work.org' }, 'me/calendars')).toBe('me/calendars')
  })
})
