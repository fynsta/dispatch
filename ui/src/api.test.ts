import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Summary } from '../../server/api/mail.ts'

type Api = typeof import('./api')

async function load(address: string): Promise<Api> {
  history.replaceState(null, '', address)
  vi.resetModules()
  return import('./api')
}

const account = { id: '1', kind: 'password', name: 'Anna', email: 'anna@example.com' }

const task = { id: 'a', list: 'l', title: 'Call', notes: '', due: null, remind: null, repeat: null, important: false, done: null, parent: null, created: '2026-10-21T10:00:00.000Z', attachments: [], mail: null }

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
  it('takes the token from the address', async () => {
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
    const fetch = respond(200, [account])
    vi.stubGlobal('fetch', fetch)
    await expect(api.call('GET /api/accounts')).resolves.toEqual([account])
    expect(fetch).toHaveBeenCalledWith('/api/accounts', {
      method: 'GET',
      headers: { 'x-dispatch-token': 'abc', 'x-dispatch-page': expect.any(String), 'content-type': 'application/json' },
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
    const fetch = respond(200, task)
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
    vi.stubGlobal('fetch', respond(500, { error: 'The server refused to move the messages.' }))
    await expect(api.call('POST /api/tasks/refresh')).rejects.toThrow('The server refused to move the messages.')
  })

  it('throws the status when the answer is not JSON', async () => {
    vi.stubGlobal('fetch', respond(502, new Error('not JSON'), 'Bad Gateway'))
    await expect(api.call('GET /api/accounts')).rejects.toThrow('502 Bad Gateway')
  })

  it('reads an empty answer as an empty object', async () => {
    vi.stubGlobal('fetch', respond(200, new Error('empty')))
    await expect(api.call('POST /api/tasks/reminders/privacy')).resolves.toEqual({})
  })

  it('links attachments without the token', () => {
    expect(api.attachmentUrl(summary, 2)).toBe('/api/attachment?account=a&folder=INBOX&uid=7&index=2')
  })

  it('listens to the server’s events without the token, as the page its requests name', async () => {
    const opened: string[] = []
    vi.stubGlobal(
      'EventSource',
      class {
        constructor(url: string) {
          opened.push(url)
        }
      },
    )
    const fetch = respond(200, {})
    vi.stubGlobal('fetch', fetch)
    const pageOf = async (api: Api) => {
      await api.call('POST /api/session')
      return (fetch.mock.lastCall![1] as { headers: Record<string, string> }).headers['x-dispatch-page']
    }
    const page = await pageOf(api)
    api.events()
    api.events('w1')
    expect(opened).toEqual([expect.stringMatching(new RegExp(`^/api/events\\?page=${page}&main=\\w+$`)), `/api/events?page=${page}&window=w1`])
    expect(await pageOf(await load('/'))).not.toBe(page)
  })

  it('builds a route’s address from its path’s parts and its query', () => {
    expect(api.urlOf('GET /api/feeds/:id/icon', { id: 'a/b' }, { v: '2' })).toBe('/api/feeds/a%2Fb/icon?v=2')
    expect(api.urlOf('GET /api/feeds/opml')).toBe('/api/feeds/opml')
  })
})

describe('the events stream', () => {
  const opened: string[] = []

  beforeEach(() => {
    opened.length = 0
    vi.stubGlobal(
      'EventSource',
      class {
        constructor(url: string) {
          opened.push(url)
        }
      },
    )
  })

  const listening = async (address: string, window?: string) => ((await load(address)).events(window), opened.at(-1))

  it('names a tab as a main window of its own', async () => {
    const first = await listening('/')
    expect(first).toMatch(/^\/api\/events\?page=[\d-]+&main=\w+$/)
    expect(await listening('/')).not.toBe(first)
  })

  it('keeps the name the app gave its window', async () => {
    expect(await listening('/?main=m1')).toMatch(/^\/api\/events\?page=[\d-]+&main=m1$/)
  })

  it('names no draft or menu bar window as a main one', async () => {
    expect(await listening('/?window=d1', 'd1')).toMatch(/^\/api\/events\?page=[\d-]+&window=d1$/)
    expect(await listening('/?menubar=1')).toMatch(/^\/api\/events\?page=[\d-]+$/)
  })
})

describe('a browser signed in', () => {
  const reload = vi.fn()
  const answering = (statusOf: (url: string) => number) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => new Response(JSON.stringify(statusOf(url) < 400 ? [] : { error: 'Not authorized.' }), { status: statusOf(url) })),
    )

  async function signedIn() {
    const api = await load('/')
    reload.mockReset()
    vi.stubGlobal('location', { ...location, reload })
    answering(() => 200)
    await api.openSession()
    return api
  }

  it('must sign in when the server refuses a page without a token', async () => {
    answering(() => 401)
    expect(await (await load('/')).openSession()).toBe(false)
    answering(() => 429)
    expect(await (await load('/')).openSession()).toBe(false)
    answering(() => 200)
    expect(await (await load('/')).openSession()).toBe(true)
    answering(() => 401)
    expect(await (await load('/?token=abc')).openSession()).toBe(true)
  })

  it('keeps a mail link it was opened with through signing in, and no longer', async () => {
    sessionStorage.clear()
    const link = 'mailto:anna@example.com'
    answering(() => 401)
    const signedOut = await load(`/?mailto=${encodeURIComponent(link)}`)
    await signedOut.openSession()
    answering(() => 200)
    const reloaded = await load('/')
    expect(reloaded.mailtoAsked).toBe(link)
    await reloaded.openSession()
    expect((await load('/')).mailtoAsked).toBeNull()
  })

  it('reloads once its session has ended', async () => {
    const api = await signedIn()
    answering(() => 401)
    await expect(api.call('GET /api/accounts')).rejects.toThrow('Not authorized.')
    expect(reload).toHaveBeenCalledOnce()
  })

  it('stays when a route answers 401 with the session still open', async () => {
    const api = await signedIn()
    answering((url) => (url === '/api/session' ? 200 : 401))
    await expect(api.call('GET /api/accounts')).rejects.toThrow()
    expect(reload).not.toHaveBeenCalled()
  })

  it('does not reload before it has signed in', async () => {
    const api = await signedIn()
    answering(() => 401)
    await api.openSession()
    await expect(api.call('POST /api/sign-in', { token: 'wrong' })).rejects.toThrow()
    expect(reload).not.toHaveBeenCalled()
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
})
