import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Summary } from './api'
import { recipients } from './compose/drafts'

type Api = typeof import('./api')

/** The module as a window opened with `address` loads it. */
async function load(address: string): Promise<Api> {
  history.replaceState(null, '', address)
  vi.resetModules()
  return import('./api')
}

const respond = (status: number, body: unknown, statusText = '') =>
  vi.fn(async (..._args: unknown[]) => ({
    ok: status < 400,
    status,
    statusText,
    json: async () => (body instanceof Error ? Promise.reject(body) : body),
  }))

const summary: Summary = {
  id: 'a:INBOX:7',
  accountId: 'a',
  folder: 'INBOX',
  uid: 7,
  messageId: '<7@x>',
  parents: [],
  threadId: null,
  from: { name: 'Anna', address: 'anna@example.com' },
  to: [],
  subject: 'Hi',
  date: '2026-10-21T10:00:00.000Z',
  woke: null,
  seen: false,
  starred: false,
  draft: false,
  snippet: '',
}

beforeEach(() => {
  sessionStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the token', () => {
  it('is taken from the address, kept for the session and dropped from the address', async () => {
    await load('/inbox?token=abc')
    expect(sessionStorage.getItem('token')).toBe('abc')
    expect(location.search).toBe('')
    expect(location.pathname).toBe('/inbox')
  })

  it('is kept across reloads without it in the address', async () => {
    await load('/?token=abc')
    await load('/')
    expect(sessionStorage.getItem('token')).toBe('abc')
  })
})

describe('call', () => {
  let api: Api

  beforeEach(async () => {
    api = await load('/?token=abc')
  })

  it('asks with the token and reads JSON', async () => {
    const fetch = respond(200, [{ id: '1' }])
    vi.stubGlobal('fetch', fetch)
    await expect(api.call('GET /api/accounts')).resolves.toEqual([{ id: '1' }])
    expect(fetch).toHaveBeenCalledWith('/api/accounts', {
      method: 'GET',
      headers: { 'x-dispatch-token': 'abc', 'content-type': 'application/json' },
      body: undefined,
    })
  })

  it('posts a body as JSON', async () => {
    const fetch = respond(200, {})
    vi.stubGlobal('fetch', fetch)
    await api.call('POST /api/tasks/order', { ids: ['1', '2'] })
    expect(fetch).toHaveBeenCalledWith('/api/tasks/order', expect.objectContaining({ method: 'POST', body: '{"ids":["1","2"]}' }))
  })

  it('fills in the path’s parts, and takes the route’s method', async () => {
    const fetch = respond(200, {})
    vi.stubGlobal('fetch', fetch)
    await api.call('DELETE /api/tasks/:id/files/:file', { id: 'a/b', file: 'c d' })
    expect(fetch).toHaveBeenCalledWith('/api/tasks/a%2Fb/files/c%20d', expect.objectContaining({ method: 'DELETE', body: '{}' }))
  })

  it('asks a GET’s query in the address', async () => {
    const fetch = respond(200, [])
    vi.stubGlobal('fetch', fetch)
    await api.call('GET /api/occurrences/search', { q: 'a b&c' })
    expect(fetch).toHaveBeenCalledWith('/api/occurrences/search?q=a+b%26c', expect.objectContaining({ method: 'GET', body: undefined }))
  })

  it('throws the error the server gives', async () => {
    vi.stubGlobal('fetch', respond(500, { error: 'The server would not move the messages.' }))
    await expect(api.call('POST /api/tasks/refresh')).rejects.toThrow('The server would not move the messages.')
  })

  it('throws the status when the answer is not JSON', async () => {
    vi.stubGlobal('fetch', respond(502, new Error('not JSON'), 'Bad Gateway'))
    await expect(api.call('GET /api/accounts')).rejects.toThrow('502 Bad Gateway')
  })

  it('reads an empty answer as an empty object', async () => {
    vi.stubGlobal('fetch', respond(200, new Error('empty')))
    await expect(api.call('POST /api/tasks/refresh')).resolves.toEqual({})
  })

  it('builds a query without the parameters left out', () => {
    expect(api.query({ account: 'a', folder: undefined, uid: 7, q: 'a b&c' })).toBe('account=a&uid=7&q=a+b%26c')
    expect(api.query({})).toBe('')
  })

  it('links attachments without the token, which the server’s cookie stands in for', () => {
    expect(api.attachmentUrl(summary, 2)).toBe('/api/attachment?account=a&folder=INBOX&uid=7&index=2')
  })

  it('listens to the server’s events without the token in the address', () => {
    const opened: string[] = []
    vi.stubGlobal(
      'EventSource',
      class {
        constructor(url: string) {
          opened.push(url)
        }
      },
    )
    api.events()
    expect(opened).toEqual(['/api/events?'])
  })

  it('builds a route’s address from its path’s parts and its query', () => {
    expect(api.urlOf('GET /api/feeds/:id/icon', { id: 'a/b' }, { v: '2' })).toBe('/api/feeds/a%2Fb/icon?v=2')
    expect(api.urlOf('GET /api/feeds/opml')).toBe('/api/feeds/opml')
  })
})

describe('lines as they come', () => {
  let api: Api

  beforeEach(async () => {
    api = await load('/?token=abc')
  })

  const streaming = (...chunks: string[]) =>
    vi.fn(async (..._args: unknown[]) => ({
      ok: true,
      body: new ReadableStream({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
          controller.close()
        },
      }),
    }))

  it('reads each line, however the chunks split them', async () => {
    vi.stubGlobal('fetch', streaming('{"progress":0.5}\n{"pro', 'gress":1}\n\n{"done":true}'))
    const lines: unknown[] = []
    await api.apiLines('POST /api/voice/download', { model: 'small' }, new AbortController().signal, (line) => lines.push(line))
    expect(lines).toEqual([{ progress: 0.5 }, { progress: 1 }, { done: true }])
  })

  it('gives the text of each line, and throws an error one', async () => {
    vi.stubGlobal('fetch', streaming('{"text":"Hel"}\n{"text":"lo"}\n{"error":"The model stopped."}\n'))
    const texts: string[] = []
    await expect(api.apiStream('POST /api/ai/write', { accountId: 'a' } as never, new AbortController().signal, (text) => texts.push(text))).rejects.toThrow('The model stopped.')
    expect(texts).toEqual(['Hel', 'lo'])
  })

  it('throws a refusal with what must happen first', async () => {
    vi.stubGlobal('fetch', respond(409, { error: 'Download the model first.', needs: 'model' }))
    await expect(api.apiLines('POST /api/voice/listen', {} as never, new AbortController().signal, () => {})).rejects.toMatchObject({ message: 'Download the model first.', needs: 'model' })
  })
})

describe('people and items', () => {
  let api: Api

  beforeEach(async () => {
    api = await load('/?token=abc')
  })

  it('names a message for the server', () => {
    expect(api.itemOf(summary)).toEqual({ accountId: 'a', folder: 'INBOX', uid: 7, messageId: '<7@x>' })
  })

  it('shows a person by name, else address', () => {
    expect(api.displayName({ name: 'Anna', address: 'anna@example.com' })).toBe('Anna')
    expect(api.displayName({ name: '', address: 'anna@example.com' })).toBe('anna@example.com')
    expect(api.displayName({})).toBe('Unknown')
  })

  it('writes a person as an address line', () => {
    expect(api.formatPerson({ name: 'Anna', address: 'anna@example.com' })).toBe('Anna <anna@example.com>')
    expect(api.formatPerson({ address: 'anna@example.com' })).toBe('anna@example.com')
    expect(api.formatPerson({})).toBe('')
  })

  it('quotes a name that has an @ or a comma in it, so it isn’t read as another recipient', () => {
    const line = api.formatPerson({ name: 'Support@ACME, Inc', address: 's@acme.com' })
    expect(line).toBe('"Support@ACME, Inc" <s@acme.com>')
    expect(recipients(line)).toEqual([line])
    expect(api.formatPerson({ name: 'Anna "Ace" Schmidt', address: 'anna@example.com' })).toBe('"Anna \\"Ace\\" Schmidt" <anna@example.com>')
  })

  describe('accounts', () => {
    const home = { id: 'a1', kind: 'password' as const, name: 'Me', email: 'me@example.com' }
    const work = { id: 'a2', kind: 'google' as const, name: 'Me', email: 'me@work.org' }
    const other = { id: 'a3', kind: 'password' as const, name: '', email: 'two@example.com' }

    it('calls an account by its label, else its address', () => {
      expect(api.accountName(home)).toBe('me@example.com')
      expect(api.accountName({ ...home, label: 'Home' })).toBe('Home')
    })

    it('calls an account in short by its label, else its domain, unless another account shares the domain', () => {
      expect(api.shortName(home, [home, work])).toBe('example.com')
      expect(api.shortName(home, [home, work, other])).toBe('me@example.com')
      expect(api.shortName({ ...home, label: 'Home' }, [home, other])).toBe('Home')
    })

    it('colors an account with the hue picked for it, else always the same one of the colors', () => {
      expect(api.hueOf({ ...home, color: 7 })).toBe(7)
      const hues = api.COLORS.map((c) => c.hue)
      expect(hues).toContain(api.hueOf(home))
      expect(api.hueOf({ ...home, color: null })).toBe(api.hueOf(home))
      expect(new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => api.hueOf({ ...home, id }))).size).toBeGreaterThan(1)
    })
  })
})
