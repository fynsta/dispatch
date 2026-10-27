// The backend for the Mac app, AI and dictation.
import {
  mail,
  schedule,
  caller,
  token,
  staticDir,
  base,
  port,
  server,
  broadcast,
  tell,
  move,
  close,
  api,
  account,
  summary,
  settled,
} from '../test/backend.js'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request, Server } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { simpleParser } from 'mailparser'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { startAiStub } from '../test/ai-stub.js'
import * as booking from './calendar/booking.js'
import * as cache from './mail/cache.js'
import * as calendars from './calendar/calendars.js'
import { startServer } from './index.js'

describe('the Mac app', () => {
  it('offers nothing of it in a browser', async () => {
    expect((await api('desktop')).body).toEqual({
      quickLook: false,
      mailApp: null,
      login: null,
      print: false,
      pdf: false,
      windows: false,
      open: false,
      saveAll: false,
      filesKey: expect.any(String),
      keyring: true,
      spotlight: false,
      handoff: false,
      browser: null,
    })
    expect(await api('open', { url: 'https://blog.example/post' })).toEqual({
      status: 404,
      body: { error: 'Only the app opens pages behind it.' },
    })
    expect(await api('print', { html: '<p>Hi</p>' })).toEqual({
      status: 404,
      body: { error: 'Printing is only in the app.' },
    })
    expect((await api('pdf', { html: '<p>Hi</p>' })).status).toBe(404)
    expect(await api('desktop/mail-app', {})).toEqual({
      status: 404,
      body: { error: 'Only the app can open mail links.' },
    })
    expect((await api('quicklook', { account: 'a', folder: 'INBOX', uid: 1, index: 0 })).status).toBe(404)
    expect((await api('attachments/save', { account: 'a', folder: 'INBOX', uid: 1 })).status).toBe(404)
    expect(await api('windows', { draft: { to: '' } })).toEqual({
      status: 404,
      body: { error: 'Drafts open in windows of their own only in the app.' },
    })
  })

  it('moves messages for the caller as /api/move does', async () => {
    const one = account('one@example.com')
    const items = [{ accountId: one.id, folder: 'INBOX', uid: 1, messageId: '<1@test>' }]
    expect(await move(items, 'archive')).toEqual([
      {
        accountId: one.id,
        from: 'Archive',
        to: 'INBOX',
        messages: [{ was: 1, uid: expect.any(Number), messageId: '<1@test>' }],
        queued: expect.any(String),
      },
    ])
    await settled()
    expect(mail.move).toHaveBeenCalledWith(
      expect.objectContaining({ id: one.id }),
      'INBOX',
      [{ uid: 1, messageId: '<1@test>' }],
      { path: 'Archive' },
    )
    expect(schedule.forget).toHaveBeenCalledWith(one.id, 'INBOX', items)
  })

  describe('with it', () => {
    const desktop = {
      quickLook: vi.fn(async () => {}),
      mailApp: { isDefault: vi.fn(() => false), makeDefault: vi.fn() },
      login: { on: vi.fn(() => false), set: vi.fn() },
      theme: vi.fn(),
      print: vi.fn(async () => {}),
      pdf: vi.fn(async () => Buffer.from('%PDF-1.4 page')),
      windows: { open: vi.fn(), close: vi.fn(), main: vi.fn(), view: vi.fn() },
      open: vi.fn(),
      chooseFolder: vi.fn(),
      reading: vi.fn(),
      // The default browser's name, which Settings → Feeds speaks of.
      browser: vi.fn(async () => 'Google Chrome'),
    }
    let app
    // What the theme was set to as the server started, before each test's mocks are reset.
    let themeAtStart

    beforeAll(async () => {
      const listen = vi.spyOn(Server.prototype, 'listen')
      const started = await startServer({ port: 0, token, staticDir, ...caller, desktop })
      themeAtStart = [...desktop.theme.mock.calls]
      app = {
        server: listen.mock.contexts[0],
        base: new URL(started.url).origin,
        toWindow: started.toWindow,
        tell: started.tell,
        broadcast: started.broadcast,
      }
      listen.mockRestore()
    })

    afterAll(async () => {
      app.server.closeAllConnections()
      await new Promise((resolve) => app.server.close(resolve))
    })

    const call = async (path, body) => {
      const response = await fetch(`${app.base}/api/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { 'x-dispatch-token': token, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      })
      return { status: response.status, body: await response.json() }
    }

    it('says what it offers, and makes Dispatch the default mail app', async () => {
      desktop.mailApp.isDefault.mockReturnValue(false)
      expect((await call('desktop')).body).toEqual({
        quickLook: true,
        mailApp: 'other',
        login: false,
        print: true,
        pdf: true,
        windows: true,
        open: true,
        saveAll: true,
        filesKey: expect.any(String),
        keyring: true,
        spotlight: false,
        handoff: true,
        browser: 'Google Chrome',
      })
      desktop.mailApp.makeDefault.mockImplementation(() => desktop.mailApp.isDefault.mockReturnValue(true))
      expect((await call('desktop/mail-app', {})).body).toEqual({ mailApp: 'default' })
      expect(desktop.mailApp.makeDefault).toHaveBeenCalled()
    })

    it('offers the conversation read to Handoff, with its webmail page, and nothing once none is', async () => {
      const gmail = account('me@gmail.com', { kind: 'google' })
      const other = account('me@icloud.com')
      await call('reading', { accountId: gmail.id, messageId: '<a@b>' })
      await vi.waitFor(() => expect(desktop.reading).toHaveBeenCalledTimes(1))
      expect(desktop.reading).toHaveBeenLastCalledWith({
        messageId: '<a@b>',
        account: 'me@gmail.com',
        webpage: 'https://mail.google.com/mail/u/me%40gmail.com/#search/rfc822msgid%3Aa%40b',
      })
      await call('reading', { accountId: other.id, messageId: '<c@d>' })
      await vi.waitFor(() =>
        expect(desktop.reading).toHaveBeenLastCalledWith({
          messageId: '<c@d>',
          account: 'me@icloud.com',
          webpage: null,
        }),
      )
      await call('reading', {})
      await vi.waitFor(() => expect(desktop.reading).toHaveBeenLastCalledWith(null))
    })

    it('opens at login, or not, as asked', async () => {
      desktop.login.set.mockImplementation((on) => desktop.login.on.mockReturnValue(on))
      expect((await call('desktop/login', { on: true })).body).toEqual({ login: true })
      expect(desktop.login.set).toHaveBeenCalledWith(true)
      expect((await call('desktop/login', { on: false })).body).toEqual({ login: false })
    })

    it('checks for an update and installs it as asked, where the app updates itself', async () => {
      expect((await call('desktop/updates', { action: 'check' })).status).toBe(404)
      const updates = {
        state: vi.fn(() => ({ status: 'ready', version: '0.2.0', next: '0.3.0' })),
        check: vi.fn(async () => ({ status: 'current', version: '0.2.0' })),
        install: vi.fn(() => true),
      }
      desktop.updates = updates
      expect((await call('desktop')).body.updates).toEqual({ status: 'ready', version: '0.2.0', next: '0.3.0' })
      expect((await call('desktop/updates', { action: 'check' })).body).toEqual({
        updates: { status: 'current', version: '0.2.0' },
      })
      expect(updates.check).toHaveBeenCalledWith({ manual: true })
      expect((await call('desktop/updates', { action: 'install' })).body.installing).toBe(true)
      delete desktop.updates
    })

    /** The app's event stream, of the main window or, with `window`, of a draft's own; with `main`, a main window's by its ID. */
    async function stream(window, main) {
      const response = await fetch(
        `${app.base}/api/events?token=${token}${window ? `&window=${window}` : ''}${main ? `&main=${main}` : ''}`,
      )
      const reader = response.body.getReader()
      let buffer = ''
      return {
        async next() {
          while (!buffer.includes('\n\n')) buffer += new TextDecoder().decode((await reader.read()).value)
          const [event, ...rest] = buffer.split('\n\n')
          buffer = rest.join('\n\n')
          return JSON.parse(event.replace(/^data: /, ''))
        },
        close: () => reader.cancel(),
      }
    }

    it('opens a draft in a window of its own, which hands what it sends to the main window', async () => {
      const draft = {
        accountId: 'a1',
        to: 'anna@example.com',
        cc: '',
        bcc: '',
        subject: 'Hi',
        text: 'Hello',
        attachments: [],
      }
      const { id } = (await call('windows', { draft })).body
      expect(desktop.windows.open).toHaveBeenCalledWith(id)
      // With an ID to be kept by, which a draft that has one keeps.
      expect((await call(`windows/${id}`)).body).toEqual({ draft: { ...draft, kept: expect.any(String) } })
      const other = (await call('windows', { draft: { ...draft, kept: 'k9' } })).body.id
      expect((await call(`windows/${other}`)).body.draft.kept).toBe('k9')
      const main = await stream()
      const own = await stream(id)
      await call(`windows/${id}/close`, { draft: { ...draft, text: 'Hello again' }, at: '2026-10-23T08:00:00.000Z' })
      expect(await main.next()).toEqual({
        type: 'send',
        draft: { ...draft, text: 'Hello again' },
        at: '2026-10-23T08:00:00.000Z',
      })
      expect(desktop.windows.close).toHaveBeenCalledWith(id)
      expect(desktop.windows.main).toHaveBeenCalled()
      expect((await call(`windows/${id}`)).status).toBe(404)
      main.close()
      own.close()
    })

    it('opens another main window where a link goes, and tells one main window, the one named or the oldest, what it is told', async () => {
      const first = await stream(undefined, 'm1')
      const { id } = (await call('windows/main', { link: 'dispatch://tasks' })).body
      expect(desktop.windows.view).toHaveBeenCalledWith(id, 'dispatch://tasks')
      // Held until the new window listens, and for it alone.
      const second = await stream(undefined, id)
      expect(await second.next()).toEqual({ type: 'link', url: 'dispatch://tasks' })
      app.tell({ type: 'command', id: 'compose' }, id)
      app.tell({ type: 'notice', text: 'Sent' })
      app.broadcast({ type: 'drafts' })
      expect(await first.next()).toEqual({ type: 'notice', text: 'Sent' })
      expect(await first.next()).toEqual({ type: 'drafts' })
      expect(await second.next()).toEqual({ type: 'command', id: 'compose' })
      expect(await second.next()).toEqual({ type: 'drafts' })
      first.close()
      second.close()
    })

    it('tells a draft’s window, and only it, when it is to close; closed with the draft kept, the main window hears so', async () => {
      const { id } = (await call('windows', { draft: { to: '' }, error: 'Not sent' })).body
      expect((await call(`windows/${id}`)).body).toEqual({
        draft: { to: '', kept: expect.any(String) },
        error: 'Not sent',
      })
      const main = await stream()
      const own = await stream(id)
      app.toWindow(id, { type: 'close' })
      expect(await own.next()).toEqual({ type: 'close' })
      await call(`windows/${id}/close`, {})
      expect(await main.next()).toEqual({ type: 'drafts' })
      expect(desktop.windows.main).not.toHaveBeenCalled()
      main.close()
      own.close()
    })

    it('saves all of a message’s attachments into the folder picked, numbering names it has, and nothing if none is', async () => {
      const one = account('one@example.com')
      const folder = mkdtempSync(join(tmpdir(), 'save-all-'))
      try {
        writeFileSync(join(folder, 'q3.pdf'), 'mine')
        const attachments = [
          { filename: 'q3.pdf', contentType: 'application/pdf', content: Buffer.from('pdf') },
          // An image its HTML shows is no file of the message: the reader doesn't list it, and Save all doesn't save it.
          { contentType: 'image/png', related: true, cid: 'logo', content: Buffer.from('png') },
          { filename: 'q3.csv', contentType: 'text/csv', content: Buffer.from('csv') },
        ]
        mail.message.mockResolvedValue({ attachments })
        desktop.chooseFolder.mockResolvedValueOnce(folder)
        expect((await call('attachments/save', { account: one.id, folder: 'INBOX', uid: 7 })).body).toEqual({
          folder: basename(folder),
          files: ['q3 2.pdf', 'q3.csv'],
        })
        expect(mail.message).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', 7)
        expect(readFileSync(join(folder, 'q3.pdf'), 'utf8')).toBe('mine')
        desktop.chooseFolder.mockResolvedValueOnce(undefined)
        expect((await call('attachments/save', { account: one.id, folder: 'INBOX', uid: 7 })).body).toEqual({
          files: [],
        })
        mail.message.mockResolvedValue({ attachments: [] })
        desktop.chooseFolder.mockClear()
        expect((await call('attachments/save', { account: one.id, folder: 'INBOX', uid: 7 })).status).toBe(404)
        expect(desktop.chooseFolder).not.toHaveBeenCalled()
      } finally {
        rmSync(folder, { recursive: true, force: true })
      }
    })

    it('opens web pages in the browser, behind the app when asked, and nothing else', async () => {
      expect((await call('open', { url: 'https://blog.example/post', behind: true })).body).toEqual({})
      expect(desktop.open).toHaveBeenCalledWith('https://blog.example/post', { behind: true })
      await call('open', { url: 'https://blog.example/other' })
      expect(desktop.open).toHaveBeenLastCalledWith('https://blog.example/other', { behind: false })
      desktop.open.mockClear()
      for (const url of ['file:///etc/passwd', 'javascript:alert(1)', ''])
        expect((await call('open', { url })).status).toBe(400)
      expect(desktop.open).not.toHaveBeenCalled()
    })

    it('prints a page, and makes a PDF of one, loading only what is allowed', async () => {
      expect(
        (await call('print', { html: '<h1>Lunch?</h1>', allowed: ['https://pics.example/a.png'], title: 'Lunch?' }))
          .body,
      ).toEqual({})
      expect(desktop.print).toHaveBeenCalledWith('<h1>Lunch?</h1>', ['https://pics.example/a.png'], 'Lunch?')
      const response = await fetch(`${app.base}/api/pdf`, {
        method: 'POST',
        headers: { 'x-dispatch-token': token, 'content-type': 'application/json' },
        body: JSON.stringify({ html: '<h1>Lunch?</h1>' }),
      })
      expect(response.headers.get('content-type')).toBe('application/pdf')
      expect(await response.text()).toBe('%PDF-1.4 page')
      expect(desktop.pdf).toHaveBeenCalledWith('<h1>Lunch?</h1>', [])
    })

    it('shows the window in the theme set, from the start and as it changes', async () => {
      expect(themeAtStart).toEqual([[undefined]])
      await call('settings', { appearance: { theme: 'dark', textSize: 'large' } })
      expect(desktop.theme).toHaveBeenCalledWith('dark')
      desktop.theme.mockClear()
      await call('settings', { undoSend: 10 })
      expect(desktop.theme).not.toHaveBeenCalled()
    })

    it('shows an attachment in Quick Look, named, or by its place for one without a name', async () => {
      const one = account('one@example.com')
      const content = Buffer.from('%PDF')
      mail.message.mockResolvedValue({ attachments: [{ filename: 'q3.pdf', content }, { content: Buffer.from('x') }] })
      expect(await call('quicklook', { account: one.id, folder: 'INBOX', uid: 4, index: 0 })).toEqual({
        status: 200,
        body: {},
      })
      expect(mail.message).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', 4)
      expect(desktop.quickLook).toHaveBeenCalledWith('q3.pdf', content)
      await call('quicklook', { account: one.id, folder: 'INBOX', uid: 4, index: 1 })
      expect(desktop.quickLook).toHaveBeenLastCalledWith('attachment-2', Buffer.from('x'))
      expect(await call('quicklook', { account: one.id, folder: 'INBOX', uid: 4, index: 5 })).toEqual({
        status: 404,
        body: { error: 'No such attachment.' },
      })
    })
  })
})

describe('AI', () => {
  let stub
  beforeAll(async () => (stub = await startAiStub({ reply: () => 'Thursday works.' })))
  afterAll(() => stub.close())

  /** The lines of JSON /api/ai/write answers with. */
  async function write(draft) {
    const response = await fetch(`${base}/api/ai/write`, {
      method: 'POST',
      headers: { 'x-dispatch-token': token, 'content-type': 'application/json' },
      body: JSON.stringify(draft),
    })
    const text = await response.text()
    return {
      status: response.status,
      lines: response.ok
        ? text
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line))
        : JSON.parse(text),
    }
  }

  it('changes through its own route, and never shows the key', async () => {
    const changed = await api('ai', { on: true, provider: 'openai', model: 'gpt-x', key: 'sk-secret-9z9z' }, 'PUT')
    expect(changed.body).toMatchObject({ on: true, provider: 'openai', key: '9z9z', ready: true })
    const shown = await api('settings')
    expect(shown.body.ai).toMatchObject({ provider: 'openai', key: '9z9z' })
    expect(JSON.stringify(shown.body)).not.toContain('sk-secret')
    // Settings saved as a whole leave AI as it was.
    await api('settings', { ai: { on: false }, undoSend: 10 })
    expect((await api('settings')).body.ai.on).toBe(true)
  })

  it('checks the key by listing its models, and says why it doesn’t work', async () => {
    await api('ai', { on: true, provider: 'other', url: stub.url }, 'PUT')
    expect((await api('ai/check', {})).body).toEqual({
      models: ['stub-large', 'stub-small'],
      names: {},
      families: [],
      resolved: { model: null, quick: null },
    })
    stub.fail = { status: 401, message: 'no' }
    expect(await api('ai/check', {})).toEqual({ status: 400, body: { error: 'The server didn’t accept the key.' } })
    stub.fail = null
  })

  it('streams what the model writes, a line of JSON at a time', async () => {
    const me = account('me@example.com', { name: 'Me' })
    await api('ai', { on: true, provider: 'other', model: 'llama3', url: stub.url }, 'PUT')
    stub.requests = []
    const { status, lines } = await write({
      accountId: me.id,
      instruction: 'say Thursday works',
      to: 'anna@example.com',
      subject: 'Lunch',
    })
    expect(status).toBe(200)
    expect(lines.map((l) => l.text).join('')).toBe('Thursday works.')
    expect(stub.requests[0].body.messages[1].content).toContain('<instruction>\nsay Thursday works\n</instruction>')
    expect(stub.requests[0].body.messages[0].content).toContain('for Me <me@example.com>')
  })

  /** The lines of JSON a streaming route answers with. */
  async function streamOf(path, body, headers = {}) {
    const response = await fetch(`${base}/api/${path}`, {
      method: 'POST',
      headers: { 'x-dispatch-token': token, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
    const text = await response.text()
    return response.ok
      ? text
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
      : { status: response.status, ...JSON.parse(text) }
  }
  const textIn = (lines) => lines.map((l) => l.text ?? '').join('')
  const mailFrom = (from, text) =>
    simpleParser(`From: ${from}\r\nTo: me@example.com\r\nSubject: Lunch\r\nMessage-ID: <m1@example.com>\r\n\r\n${text}`)

  it('gives search the user’s language preferences as a starting point', async () => {
    account('me@example.com', { name: 'Me' })
    await api('settings', { language: 'de', voice: { languages: ['de', 'en'] } })
    await api('ai', { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url }, 'PUT')
    stub.requests = []
    stub.reply = () => 'from:anna'
    try {
      await streamOf('ai/ask', { question: 'when is lunch?' }, { 'accept-language': 'fr-CH,ja;q=0.8' })
      expect(stub.requests[0].body.messages[1].content).toContain('Their languages: de, en, fr-CH, ja')
      expect(stub.requests[0].body.messages[0].content).toContain(
        'Broaden to the words and languages found in the mail',
      )
    } finally {
      await api('settings', { language: 'system' })
    }
  })

  it('summarizes a conversation from each message’s own text, and keeps the summary until it changes', async () => {
    const me = account('me@example.com', { name: 'Me' })
    await api('ai', { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url }, 'PUT')
    stub.requests = []
    stub.reply = () => 'Lunch on Friday. Anna asks if 1pm works.'
    mail.message.mockResolvedValue(
      await mailFrom('Anna <anna@example.com>', 'Does 1pm work?\r\n\r\nOn Mon, Me wrote:\r\n> Lunch on Friday?'),
    )
    const items = [
      {
        accountId: me.id,
        folder: 'INBOX',
        uid: 7,
        messageId: '<m1@example.com>',
        from: { name: 'Anna', address: 'anna@example.com' },
        to: [],
        date: '2026-10-20T10:00:00Z',
      },
    ]
    expect(textIn(await streamOf('ai/summary', { items, subject: 'Lunch' }))).toBe(
      'Lunch on Friday. Anna asks if 1pm works.',
    )
    expect(mail.message).toHaveBeenCalledWith(expect.objectContaining({ id: me.id }), 'INBOX', 7, { peek: true })
    const [request] = stub.requests
    expect(request.body.model).toBe('small-1')
    expect(request.body.messages[1].content).toContain('Does 1pm work?')
    expect(request.body.messages[1].content).not.toContain('Lunch on Friday?')

    // Kept: said again without asking the model, except with the copy closed, as in these tests, where it is asked again.
    stub.requests = []
    stub.reply = () => 'The time is 1pm.'
    const answered = await streamOf('ai/summary', {
      items,
      question: 'what time?',
      before: [{ question: 'who?', answer: 'Anna' }],
    })
    expect(textIn(answered)).toBe('The time is 1pm.')
    expect(stub.requests[0].body.model).toBe('big-2')
    expect(stub.requests[0].body.messages[1].content).toContain('<question>\nwhat time?\n</question>')
  })

  it('suggests the tasks a conversation gives the user, as the model lists them, leaving out what it gives wrongly', async () => {
    const me = account('me@example.com', { name: 'Me' })
    await api('ai', { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url }, 'PUT')
    stub.requests = []
    stub.reply = () =>
      'Here: [{"title": "Send Anna the signed contract", "due": "2026-10-23"}, {"title": "Book the room", "due": "2026-10-23T14:00"}, {"title": "", "due": null}, {"title": "Call", "due": "soon"}]'
    mail.message.mockResolvedValue(
      await mailFrom('Anna <anna@example.com>', 'Could you send the signed contract by Friday?'),
    )
    const items = [
      {
        accountId: me.id,
        folder: 'INBOX',
        uid: 7,
        messageId: '<m1@example.com>',
        from: { name: 'Anna', address: 'anna@example.com' },
        to: [],
        date: '2026-10-20T10:00:00Z',
      },
    ]
    const { body } = await api('ai/tasks', { items, subject: 'Contract' })
    expect(body.suggestions).toEqual([
      { title: 'Send Anna the signed contract', due: '2026-10-23' },
      { title: 'Book the room', due: new Date('2026-10-23T14:00').toISOString() },
      { title: 'Call', due: null },
    ])
    expect(stub.requests[0].body.model).toBe('small-1')
    expect(stub.requests[0].body.messages[1].content).toContain('Could you send the signed contract by Friday?')
    expect(stub.requests[0].body.messages[1].content).toContain('List what Me has to do because of this conversation')
  })

  it('translates a message’s own text, without what it quotes, into the language asked for', async () => {
    const me = account('me@example.com', { name: 'Me' })
    await api('ai', { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url }, 'PUT')
    stub.requests = []
    stub.reply = () => 'Does 1pm work for you?'
    mail.message.mockResolvedValue(
      await mailFrom('Anna <anna@example.com>', 'Passt dir 13 Uhr?\r\n\r\nOn Mon, Me wrote:\r\n> Lunch on Friday?'),
    )
    const item = { accountId: me.id, folder: 'INBOX', uid: 7 }
    expect(textIn(await streamOf('ai/translate', { item, subject: 'Mittag', language: 'en' }))).toBe(
      'Does 1pm work for you?',
    )
    expect(mail.message).toHaveBeenCalledWith(expect.objectContaining({ id: me.id }), 'INBOX', 7, { peek: true })
    const [request] = stub.requests
    expect(request.body.model).toBe('small-1')
    expect(request.body.messages[0].content).toContain('into English')
    expect(request.body.messages[1].content).toContain('Passt dir 13 Uhr?')
    expect(request.body.messages[1].content).not.toContain('Lunch on Friday?')

    mail.message.mockResolvedValue(await mailFrom('Anna <anna@example.com>', ''))
    expect(await streamOf('ai/translate', { item, language: 'en' })).toEqual([
      { error: 'This message has no text to translate.' },
    ])
    expect(await streamOf('ai/translate', { language: 'en' })).toMatchObject({ status: 400 })
  })

  it('answers a question from the mail its searches find, naming each message it read', async () => {
    const me = account('me@example.com', { name: 'Me' })
    const work = account('me@work.org')
    await api(
      'ai',
      { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url, left: [work.id] },
      'PUT',
    )
    stub.requests = []
    stub.reply = (body) =>
      body.model === 'small-1' ? '1. from:landlord lease\n2. Mietvertrag' : 'It ends on 31 March [1].'
    const lease = {
      id: `${me.id}:INBOX:3`,
      accountId: me.id,
      folder: 'INBOX',
      uid: 3,
      messageId: '<lease@example.com>',
      from: { address: 'landlord@example.com' },
      to: [],
      subject: 'Lease',
      date: '2026-01-05T10:00:00Z',
      snippet: 'Your lease ends',
    }
    mail.search.mockImplementation(async (a, path, query) => (a.id === me.id && query.includes('lease') ? [lease] : []))
    mail.message.mockResolvedValue(await mailFrom('landlord@example.com', 'Your lease ends on 31 March.'))
    const lines = await streamOf('ai/ask', { question: 'when does my lease end?' })
    expect(lines[0]).toEqual({
      queries: ['from:landlord lease', 'Mietvertrag'],
      sources: [{ summary: lease, query: 'from:landlord lease' }],
    })
    expect(textIn(lines)).toBe('It ends on 31 March [1].')
    expect(mail.search.mock.calls.map(([a]) => a.id)).not.toContain(work.id)
    // Searches to try, the searches kept from what those found, a look for more in what they found (where the searches
    // it writes again were made already), then the answer.
    expect(stub.requests).toHaveLength(4)
    expect(stub.requests[0].body.messages[1].content).toBe(
      '<context>\nThe user: Me <me@example.com>\n</context>\n\n<ask>\nwhen does my lease end?\n</ask>\n\n<reading>\nDispatch, without AI, reads the words as: lease end\n</reading>',
    )
    expect(stub.requests[1].body.messages[1].content).toContain(
      '<search query="from:landlord lease" messages="1" events="0">\n- landlord@example.com · "Lease" · 2026-01-05\n</search>',
    )
    expect(stub.requests[2].body.messages[0].content).toContain('answer DONE')
    expect(stub.requests[3].body.messages[1].content).toContain('<message number="1" from="landlord@example.com"')
    expect(stub.requests[3].body.messages[1].content).toContain('Your lease ends on 31 March.')

    // Nothing found: no answer is asked for.
    stub.requests = []
    mail.search.mockResolvedValue([])
    expect(await streamOf('ai/ask', { question: 'where is my passport?' })).toEqual([
      { queries: ['from:landlord lease', 'Mietvertrag'], sources: [] },
    ])
    expect(stub.requests).toHaveLength(2)
  })

  it('searches again for what the mail it read points to, before it answers', async () => {
    const me = account('me@example.com', { name: 'Me' })
    await api('ai', { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url }, 'PUT')
    // The booking names the flight; the seat is in mail that only gives the booking's code.
    const booking = {
      id: `${me.id}:INBOX:7`,
      accountId: me.id,
      folder: 'INBOX',
      uid: 7,
      messageId: '<booking@x>',
      from: { address: 'booking@alaska.example' },
      to: [],
      subject: 'Your flight to San Francisco',
      date: '2026-10-14T10:00:00Z',
      snippet: '',
    }
    const seat = {
      id: `${me.id}:INBOX:8`,
      accountId: me.id,
      folder: 'INBOX',
      uid: 8,
      messageId: '<seat@x>',
      from: { address: 'seats@alaska.example' },
      to: [],
      subject: 'Seat confirmation',
      date: '2026-10-20T10:00:00Z',
      snippet: '',
    }
    mail.search.mockImplementation(async (a, path, query) =>
      /flight/.test(query) ? [booking] : /RKTVNI/.test(query) ? [seat, booking] : [],
    )
    const texts = { 7: 'Confirmation code RKTVNI. AS 612, LAX to SFO, Fri Dec 4.', 8: 'Your seat for RKTVNI is 14A.' }
    mail.message.mockImplementation(async (a, path, uid) => mailFrom('x@alaska.example', texts[uid]))
    stub.requests = []
    const following = (body) => body.messages[0].content.includes('answer DONE')
    stub.reply = (body) =>
      body.model === 'big-2'
        ? 'Seat 14A [2] on AS 612 [1].'
        : following(body)
          ? body.messages[1].content.includes('14A')
            ? 'DONE'
            : 'RKTVNI\nflight seat'
          : 'flight seat'
    const lines = await streamOf('ai/ask', { question: 'Which seat do I have on my flight to SF?' })
    // What the first searches found, then again with what the search that followed found.
    expect(lines[0]).toEqual({ queries: ['flight seat'], sources: [{ summary: booking, query: 'flight seat' }] })
    expect(lines[1]).toEqual({
      queries: ['flight seat'],
      followed: ['RKTVNI'],
      sources: [
        { summary: booking, query: 'flight seat' },
        { summary: seat, query: 'RKTVNI' },
      ],
    })
    expect(textIn(lines)).toBe('Seat 14A [2] on AS 612 [1].')
    // It read the booking, searched for its code, read the seat's mail and was done; the answer read both.
    const asked = stub.requests.map((r) => r.body)
    expect(asked.filter(following)).toHaveLength(2)
    expect(asked.filter(following)[0].messages[1].content).toContain('Confirmation code RKTVNI')
    expect(asked.filter(following)[0].messages[1].content).toContain('<searched>\nflight seat\n</searched>')
    expect(asked.filter(following)[1].messages[1].content).toContain('<searched>\nflight seat\nRKTVNI\n</searched>')
    expect(asked.at(-1).messages[1].content).toContain('<message number="2" from="seats@alaska.example"')
    expect(asked.at(-1).messages[1].content).toContain('Your seat for RKTVNI is 14A.')
  })

  it('leaves a model that thinks first room to write its searches', async () => {
    const me = account('me@example.com', { name: 'Me' })
    await api('ai', { on: true, provider: 'anthropic', key: 'sk-ant-1', quick: 'Haiku', url: stub.url }, 'PUT')
    // Claude 5's think before they write, unless told not to, and the thinking counts against what they may write: Haiku
    // thought past 300 tokens on "When is my flight to SF?" and wrote nothing, so Ask searched for nothing.
    stub.thinks = 600
    stub.requests = []
    stub.reply = (body) => (body.model === 'claude-haiku-5-5' ? 'flight SFO OR "San Francisco"' : 'On 12 November [1].')
    const flight = {
      id: `${me.id}:INBOX:7`,
      accountId: me.id,
      folder: 'INBOX',
      uid: 7,
      messageId: '<flight@example.com>',
      from: { address: 'booking@airline.example' },
      to: [],
      subject: 'Your flight to San Francisco',
      date: '2026-10-01T10:00:00Z',
      snippet: 'FRA → SFO',
    }
    mail.search.mockImplementation(async (a, path, query) => (query.includes('flight') ? [flight] : []))
    mail.message.mockResolvedValue(await mailFrom('booking@airline.example', 'FRA → SFO on 12 November.'))
    try {
      const lines = await streamOf('ai/ask', { question: 'When is my flight to SF?' })
      expect(lines[0]).toEqual({
        queries: ['flight SFO OR "San Francisco"'],
        sources: [{ summary: flight, query: 'flight SFO OR "San Francisco"' }],
      })
      expect(textIn(lines)).toBe('On 12 November [1].')
    } finally {
      stub.thinks = 0
    }
  })

  it('searches as said in two rounds: searches to try, told what the user’s mail holds, then one kept from what they found', async () => {
    const me = account('me@example.com', { name: 'Me' })
    const work = account('me@work.org')
    await api(
      'ai',
      { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url, left: [work.id] },
      'PUT',
    )
    await api('settings', { searches: [{ id: 's1', name: 'Bills', query: 'from:stadtwerke OR from:telekom' }] })
    // The copy of mail on this Mac, whom the user has mail with: the power company twice, Anna once, and Ben written to
    // once, later, which puts him before her.
    const dir = mkdtempSync(join(tmpdir(), 'dispatch-ai-search-'))
    cache.open(dir)
    const kept = (uid, from, to = [{ name: 'Me', address: 'me@example.com' }]) => ({
      uid,
      messageId: `<k${uid}@x>`,
      parents: [],
      threadId: null,
      from,
      to,
      cc: [],
      bcc: [],
      subject: 'x',
      date: `2026-10-0${uid}T10:00:00Z`,
      seen: true,
      starred: false,
      draft: false,
      bulk: false,
      attachment: false,
      snippet: '',
    })
    const power = { name: 'Stadtwerke', address: 'rechnung@stadtwerke.de' }
    cache.put(me.id, 'INBOX', [kept(1, power), kept(2, power), kept(3, { name: 'Anna', address: 'anna@example.com' })])
    cache.put(me.id, 'Sent', [
      kept(4, { name: 'Me', address: 'me@example.com' }, [{ name: 'Ben', address: 'ben@example.com' }]),
    ])
    cache.put(work.id, 'INBOX', [kept(5, { name: 'Secret', address: 'boss@work.org' })])
    const bill = {
      id: `${me.id}:INBOX:1`,
      accountId: me.id,
      folder: 'INBOX',
      uid: 1,
      from: power,
      to: [],
      subject: 'Ihre Rechnung Oktober',
      date: '2026-10-01T10:00:00Z',
      attachment: true,
    }
    mail.search.mockImplementation(async (a, path, query) => (query.includes('stadtwerke') ? [bill] : []))
    stub.requests = []
    stub.reply = (body) =>
      body.messages[1].content.includes('<tried>')
        ? 'from:stadtwerke.de has:attachment'
        : 'subject:"power bill"\nfrom:stadtwerke rechnung'
    try {
      expect((await api('ai/query', { text: 'the power bill with the PDF' })).body).toEqual({
        query: 'from:stadtwerke.de has:attachment',
        by: 'ai',
      })
    } finally {
      cache.close()
    }
    const [trying, keeping] = stub.requests.map((r) => r.body)
    expect([trying.model, keeping.model]).toEqual(['small-1', 'small-1'])
    const context =
      '<context>\nThe user: Me <me@example.com>\nPeople and senders in their mail, most mail first: Stadtwerke <rechnung@stadtwerke.de> (2), Ben <ben@example.com> (1), Anna <anna@example.com> (1)\nTheir saved searches: Bills = from:stadtwerke OR from:telekom\n</context>'
    expect(trying.messages[1].content).toBe(
      `${context}\n\n<ask>\nthe power bill with the PDF\n</ask>\n\n<reading>\nDispatch, without AI, reads the words as: power bill has:attachment\n</reading>`,
    )
    expect(trying.messages[0].content).toContain('one to three searches to try')
    expect(keeping.messages[1].content).toContain(
      '<search query="subject:\'power bill\'" messages="0" events="0">\n</search>',
    )
    expect(keeping.messages[1].content).toContain(
      '<search query="from:stadtwerke rechnung" messages="1" events="0">\n- Stadtwerke <rechnung@stadtwerke.de> · "Ihre Rechnung Oktober" · 2026-10-01 · attachment\n</search>',
    )
    // Nothing of an account left out goes, nor is it searched.
    for (const { messages } of [trying, keeping]) expect(JSON.stringify(messages)).not.toMatch(/work\.org/)
    expect(mail.search.mock.calls.map(([a]) => a.id)).not.toContain(work.id)
  })

  it('turns words as people say them into one search', async () => {
    await api('ai', { on: true, provider: 'other', model: 'big-2', url: stub.url }, 'PUT')
    stub.reply = () => '```\nsubject:invoice has:attachment after:2026/3/1\n```'
    expect((await api('ai/query', { text: 'invoices since march with a pdf' })).body).toEqual({
      query: 'subject:invoice has:attachment after:2026/3/1',
      by: 'ai',
    })
    // What it answers in Gmail's words Dispatch doesn't read is put in its own.
    stub.reply = () => 'filename:pdf category:promotions older:2026/1/1'
    expect((await api('ai/query', { text: 'old promo pdfs' })).body).toEqual({
      query: 'has:attachment is:bulk before:2026/1/1',
      by: 'ai',
    })
    // Unreachable, or off: the words are read on this Mac.
    stub.fail = { status: 500, message: 'overloaded' }
    expect((await api('ai/query', { text: 'unread from Anna with attachments' })).body).toEqual({
      query: 'is:unread from:Anna has:attachment',
      by: 'words',
    })
    stub.fail = null
    await api('ai', { on: false }, 'PUT')
    expect((await api('ai/query', { text: 'starred newsletters' })).body).toEqual({
      query: 'is:starred is:bulk',
      by: 'words',
    })
  })

  it('does not write with the mail of an account left out, whichever account the reply is sent from', async () => {
    const me = account('me@example.com', { name: 'Me' })
    const work = account('me@work.org')
    await api('ai', { on: true, provider: 'other', model: 'llama3', url: stub.url, left: [work.id] }, 'PUT')
    const dir = mkdtempSync(join(tmpdir(), 'dispatch-ai-write-'))
    cache.open(dir)
    const kept = (uid, messageId) => ({
      uid,
      messageId,
      parents: [],
      threadId: null,
      from: { name: 'Boss', address: 'boss@work.org' },
      to: [],
      cc: [],
      bcc: [],
      subject: 'Budget',
      date: '2026-10-01T10:00:00Z',
      seen: true,
      starred: false,
      draft: false,
      bulk: false,
      attachment: false,
      snippet: '',
    })
    try {
      cache.put(work.id, 'INBOX', [kept(1, '<only-work@x>'), kept(2, '<both@x>')])
      cache.put(me.id, 'INBOX', [kept(3, '<both@x>')])
      stub.requests = []
      // Replying to, or forwarding, mail that is in an account left out, from another account, sends none of it.
      for (const field of ['inReplyTo', 'forwarding']) {
        expect(
          await write({
            accountId: me.id,
            instruction: 'hi',
            quote: '<p>The budget is 5 million</p>',
            [field]: '<only-work@x>',
          }),
        ).toEqual({ status: 409, lines: { error: 'me@work.org is left out of AI in Settings → AI.' } })
      }
      expect(stub.requests).toEqual([])
      // Mail an allowed account holds too is the allowed account's.
      expect((await write({ accountId: me.id, instruction: 'hi', inReplyTo: '<both@x>' })).status).toBe(200)
      expect((await write({ accountId: me.id, instruction: 'hi', inReplyTo: '<unknown@x>' })).status).toBe(200)
    } finally {
      cache.close()
    }
  })

  it('gives a reply the mail it answers from the copy on this Mac, where the draft carries no quote of it', async () => {
    const me = account('me@example.com', { name: 'Me' })
    const work = account('me@work.org')
    await api('ai', { on: true, provider: 'other', model: 'llama3', url: stub.url, left: [work.id] }, 'PUT')
    const dir = mkdtempSync(join(tmpdir(), 'dispatch-ai-original-'))
    cache.open(dir)
    const kept = (uid, messageId) => ({
      uid,
      messageId,
      parents: [],
      threadId: null,
      from: { name: 'Anna', address: 'anna@example.com' },
      to: [],
      cc: [],
      bcc: [],
      subject: 'Lunch',
      date: '2026-10-01T10:00:00Z',
      seen: true,
      starred: false,
      draft: false,
      bulk: false,
      attachment: false,
      snippet: '',
    })
    try {
      cache.put(me.id, 'INBOX', [kept(7, '<lunch@x>')])
      cache.put(work.id, 'INBOX', [kept(8, '<secret@x>')])
      mail.message.mockResolvedValue(
        await mailFrom('Anna <anna@example.com>', 'Can we meet on Thursday?\r\n\r\nOn Mon, Me wrote:\r\n> Lunch?'),
      )
      stub.requests = []
      expect((await write({ accountId: me.id, instruction: '', replying: true, inReplyTo: '<lunch@x>' })).status).toBe(
        200,
      )
      const prompt = stub.requests[0].body.messages[1].content
      expect(prompt).toContain('<mail>\nCan we meet on Thursday?\n</mail>')
      expect(prompt).toContain('Write a reply to the last message in <mail>.')
      // Mail only an account left out holds is refused above, never looked up here.
      expect((await write({ accountId: me.id, instruction: '', replying: true, inReplyTo: '<secret@x>' })).status).toBe(
        409,
      )
    } finally {
      cache.close()
    }
  })

  it('searches no calendar of an account left out, nor names one to the model', async () => {
    const me = account('me@example.com', { name: 'Me' })
    const work = account('me@work.org')
    await api(
      'ai',
      { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url, left: [work.id] },
      'PUT',
    )
    const searched = []
    const search = vi.spyOn(calendars, 'search')
    const list = vi.spyOn(calendars, 'list').mockReturnValue([
      { id: 'c1', source: me.id, name: 'Private', hidden: false },
      { id: 'c2', source: work.id, name: 'Board', hidden: false },
    ])
    mail.search.mockResolvedValue([])
    stub.requests = []
    stub.reply = () => 'meeting'
    try {
      await streamOf('ai/ask', { question: 'when is the board meeting?' })
      await api('ai/query', { text: 'the board meeting' })
      searched.push(...search.mock.calls)
    } finally {
      search.mockRestore()
      list.mockRestore()
    }
    expect(searched.length).toBeGreaterThan(0)
    for (const call of searched) expect(call[2]).toEqual({ except: [work.id] })
    const told = JSON.stringify(stub.requests.map((r) => r.body.messages))
    expect(told).toContain('Private')
    expect(told).not.toContain('Board')
  })

  it('names no account left out to the model as the owner of a summary of something that is no account’s', async () => {
    const me = account('me@example.com', { name: 'Me' })
    account('me@work.org', { name: 'Work Person' })
    await api(
      'ai',
      { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url, left: [me.id] },
      'PUT',
    )
    stub.requests = []
    stub.reply = () => 'A post.'
    const items = [
      {
        accountId: 'feeds',
        folder: 'INBOX',
        uid: 1,
        messageId: '<1@feeds.dispatch.invalid>',
        from: { name: 'Blog' },
        to: [],
        date: '2026-10-20T10:00:00Z',
        snippet: 'A post',
      },
    ]
    await streamOf('ai/summary', { items, subject: 'A post' })
    await streamOf('ai/tasks', { items, subject: 'A post' })
    expect(JSON.stringify(stub.requests.map((r) => r.body))).not.toContain('me@example.com')
    expect(stub.requests.length).toBeGreaterThan(0)
  })

  it('says why it cannot write, before or while it does', async () => {
    const me = account('me@example.com')
    await api('ai', { on: false }, 'PUT')
    expect(await write({ accountId: me.id, instruction: 'hi' })).toEqual({
      status: 409,
      lines: { error: 'AI is off. Settings → AI turns it on.' },
    })
    await api('ai', { on: true, provider: 'other', model: 'llama3', url: stub.url, left: [me.id] }, 'PUT')
    expect((await write({ accountId: me.id, instruction: 'hi' })).lines).toEqual({
      error: 'me@example.com is left out of AI in Settings → AI.',
    })
    await api('ai', { left: [] }, 'PUT')
    stub.fail = { status: 500, message: 'overloaded' }
    expect((await write({ accountId: me.id, instruction: 'hi' })).lines).toEqual([
      { error: 'The server answered 500: overloaded' },
    ])
    stub.fail = null
  })
})

describe('dictation', () => {
  let stub
  beforeAll(
    async () =>
      (stub = await startAiStub({
        transcribe: (body) => `Heard ${body.seconds.toFixed(0)} seconds in ${body.language}.`,
      })),
  )
  afterAll(() => stub.close())

  /** Speech as tests make it: a tone `seconds` long, loud as a voice; then a pause. */
  const speech = (seconds) => {
    const samples = Int16Array.from({ length: Math.round((seconds + 1) * 16000) }, (_, i) =>
      i < seconds * 16000 ? Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / 16000)) : 0,
    )
    return Buffer.from(samples.buffer)
  }

  it('says what must happen first, before it listens', async () => {
    expect(await api('voice/listen', { language: 'en' })).toEqual({
      status: 409,
      body: { error: 'Pick how Dispatch hears you first.', needs: 'choice' },
    })
    await api('voice', { engine: 'provider', provider: 'groq' }, 'PUT')
    expect((await api('voice/listen', { language: 'en' })).body).toEqual({
      error: 'Settings → Writing needs your Groq key.',
      needs: 'provider',
    })
  })

  it('hears the audio the page posts, and streams back what was said, then that it stopped', async () => {
    const changed = await api(
      'voice',
      { engine: 'provider', provider: 'other', url: stub.url, key: 'secret-key-5x5x' },
      'PUT',
    )
    expect(changed.body).toMatchObject({ engine: 'provider', key: '5x5x', needs: null })
    expect(JSON.stringify((await api('settings')).body)).not.toContain('secret-key')

    const response = await fetch(`${base}/api/voice/listen`, {
      method: 'POST',
      headers: { 'x-dispatch-token': token, 'content-type': 'application/json' },
      body: JSON.stringify({ language: 'de', names: ['Anna'] }),
    })
    expect(response.headers.get('content-type')).toMatch(/ndjson/)
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let text = ''
    const next = async () => {
      while (!text.includes('\n')) {
        const { value, done } = await reader.read()
        if (done) return null
        text += decoder.decode(value)
      }
      const [line, ...rest] = text.split('\n')
      text = rest.join('\n')
      return JSON.parse(line)
    }
    const { id, engine, language } = await next()
    expect({ engine, language }).toEqual({ engine: 'provider', language: 'de' })
    const audio = speech(2)
    for (let at = 0; at < audio.length; at += 8000) {
      const posted = await fetch(`${base}/api/voice/${id}/audio`, {
        method: 'POST',
        headers: { 'x-dispatch-token': token, 'content-type': 'application/octet-stream' },
        body: audio.subarray(at, at + 8000),
      })
      expect(posted.status).toBe(200)
    }
    expect((await api(`voice/${id}/stop`, {})).status).toBe(200)
    expect(await next()).toEqual({ final: 'Heard 2 seconds in de.' })
    expect(await next()).toEqual({ stopped: 'stopped' })
    expect(stub.requests.at(-1).headers.authorization).toBe('Bearer secret-key-5x5x')
    expect(stub.requests.at(-1).body.prompt).toBe('Anna')
    // A session that has ended takes no more.
    expect(
      (
        await fetch(`${base}/api/voice/${id}/audio`, {
          method: 'POST',
          headers: { 'x-dispatch-token': token },
          body: audio,
        })
      ).status,
    ).toBe(404)
  })

  it('asks for the microphone where the app can, and is allowed it in a browser, which asks itself', async () => {
    expect((await api('voice/microphone', {})).body).toEqual({ microphone: 'granted', recognition: null })
  })

  // A stand-in for the helper: macOS 26's SpeechAnalyzer, or SFSpeechRecognizer before it, never asked yet.
  it.skipIf(process.platform === 'win32')(
    'asks macOS for speech recognition only where the older recognizer needs it',
    async () => {
      const { tmpdir } = await import('node:os')
      const fake = join(tmpdir(), `fake-speech-${process.pid}`)
      const asked = `${fake}.asked`
      const helper = (engine) =>
        writeFileSync(
          fake,
          `#!/usr/bin/env node\nconst fs = require('fs')\nconst [command] = process.argv.slice(2)\nif (command === 'authorize') fs.writeFileSync(${JSON.stringify(asked)}, 'yes')\nconsole.log(JSON.stringify(command === 'authorize' ? { authorized: 'authorized' } : { authorized: 'notDetermined', engine: '${engine}', locales: {} }))\n`,
        )
      helper('analyzer')
      chmodSync(fake, 0o755)
      const before = process.env.DISPATCH_SPEECH_HELPER
      process.env.DISPATCH_SPEECH_HELPER = fake
      try {
        await api('voice', { engine: 'apple' }, 'PUT')
        expect((await api('voice/microphone', {})).body).toEqual({ microphone: 'granted', recognition: null })
        helper('recognizer')
        expect((await api('voice/microphone', {})).body).toEqual({ microphone: 'granted', recognition: 'authorized' })
        expect(readFileSync(asked, 'utf8')).toBe('yes')
      } finally {
        process.env.DISPATCH_SPEECH_HELPER = before
      }
    },
  )
})
