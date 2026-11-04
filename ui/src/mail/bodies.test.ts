import { waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, mail, Refusal, type Call } from '../../../test/fake-backend'
import { bodyStore } from './bodies'

const me = account('a1', 'me@example.com', 'Me')

/** A server whose answers to GET message wait until the test lets each one go, by UID. */
function slowServer(messages = [mail(), mail(), mail()]) {
  const server = new FakeServer({ accounts: [me], mail: messages }).install()
  const waiting = new Map<number, () => void>()
  server.on('GET message', async ({ params }: Call) => {
    const uid = Number(params.get('uid'))
    await new Promise<void>((resolve) => waiting.set(uid, resolve))
    return { subject: `Message ${uid}`, html: null, text: `Text of ${uid}`, attachments: [] }
  })
  const answer = (uid: number) => waiting.get(uid)!()
  const asked = () => server.requests('GET message').map((c) => Number(c.params.get('uid')))
  return { server, messages, answer, asked }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a body', () => {
  it('of a feed item whose article is still coming is what the feed sent until the article has come, which takes its place', async () => {
    const item = mail()
    const server = new FakeServer({ accounts: [me], mail: [item] }).install()
    let arrive = () => {}
    server.on('GET message', async ({ params }: Call) => {
      if (!params.get('whole')) return { subject: '', html: '<p>What the feed sent</p>', text: '', attachments: [], fetching: true }
      await new Promise<void>((resolve) => (arrive = resolve))
      return { subject: '', html: '<p>The article</p>', text: 'The article', attachments: [] }
    })
    const bodies = bodyStore()
    // Fetched ahead, it opens at once with what the feed sent.
    bodies.ahead([item])
    await waitFor(() => expect(bodies.ready(item)?.fetching).toBe(true))
    expect((await bodies.get(item)).html).toBe('<p>What the feed sent</p>')
    const whole = bodies.whole(item)
    arrive()
    expect((await whole).html).toBe('<p>The article</p>')
    expect((await bodies.get(item)).html).toBe('<p>The article</p>')
    expect(server.requests('GET message').map((c) => c.params.get('whole'))).toEqual([null, '1'])
  })
  it('of a feed item is fetched again once its feed has corrected it, and is kept until then', async () => {
    const item = { ...mail(), feed: 'f1' }
    const server = new FakeServer({ accounts: [me], mail: [item] }).install()
    let said = '<p>As first posted</p>'
    server.on('GET message', () => ({ subject: '', html: said, text: '', attachments: [] }))
    const bodies = bodyStore()
    expect((await bodies.get(item)).html).toBe('<p>As first posted</p>')
    said = '<p>As corrected</p>'
    expect((await bodies.get({ ...item })).html).toBe('<p>As first posted</p>')
    const corrected = { ...item, version: 1 }
    expect(bodies.ready(corrected)).toBeUndefined()
    expect((await bodies.get(corrected)).html).toBe('<p>As corrected</p>')
    expect((await bodies.get(corrected)).html).toBe('<p>As corrected</p>')
    expect(server.requests('GET message')).toHaveLength(2)
  })
  it('recomputes safety evidence for mail after a feed update', async () => {
    const message = mail()
    const server = new FakeServer({ accounts: [me], mail: [message] }).install()
    const store = bodyStore()
    await store.get(message)
    expect(store.ready(message)).toBeDefined()
    store.forgetSafety()
    expect(store.ready(message)).toBeUndefined()
    await store.get(message)
    expect(server.requests('GET message')).toHaveLength(2)
  })
  it('of mail signed or encrypted is let go of when a certificate changes, and the rest kept', async () => {
    const [plain, secured] = [mail(), mail()]
    const server = new FakeServer({ accounts: [me], mail: [plain, secured] }).install()
    server.on('GET message', ({ params }: Call) => ({
      subject: '',
      html: null,
      text: '',
      attachments: [],
      ...(Number(params.get('uid')) === secured.uid && { security: { encrypted: { ok: false, problem: 'No certificate.' } } }),
    }))
    const bodies = bodyStore()
    await Promise.all([bodies.get(plain), bodies.get(secured)])
    bodies.forgetSecured()
    expect(bodies.ready(plain)).toBeDefined()
    expect(bodies.ready(secured)).toBeUndefined()
  })

  it('of an invitation is let go of once mail that moved its meeting arrives, and other mail kept', async () => {
    const [invitation, other, update] = [mail(), mail(), mail()]
    const server = new FakeServer({ accounts: [me], mail: [invitation, other, update] }).install()
    const meeting = (uid: string, moved = false) => ({ uid, ...(moved && { was: { start: '', end: null, mail: { messageId: '<m1@test>', accountId: 'a1', subject: null, from: null, date: null } } }) })
    server.on('GET message', ({ params }: Call) => {
      const uid = Number(params.get('uid'))
      const invite = uid === invitation.uid ? meeting('call') : uid === other.uid ? meeting('lunch') : meeting('call', true)
      return { subject: '', html: null, text: '', attachments: [], invite }
    })
    const bodies = bodyStore()
    await Promise.all([bodies.get(invitation), bodies.get(other)])
    await bodies.get(update)
    expect(bodies.ready(invitation)).toBeUndefined()
    expect(bodies.ready(other)).toBeDefined()
    expect(bodies.ready(update)).toBeDefined()
  })

  it('is fetched once, without marking it read, and kept', async () => {
    const message = mail()
    const server = new FakeServer({ accounts: [me], mail: [message] }).install()
    const bodies = bodyStore()
    expect(bodies.ready(message)).toBeUndefined()
    expect((await bodies.get(message)).text).toBe(`Text of ${message.subject}`)
    expect(bodies.ready(message)?.text).toBe(`Text of ${message.subject}`)
    await bodies.get(message)
    expect(server.requests('GET message')).toHaveLength(1)
    expect(server.requests('GET message')[0].params.get('peek')).toBe('1')
    expect(server.mail[0].seen).toBe(false)
  })

  it('is fetched again when it failed', async () => {
    const message = mail()
    const server = new FakeServer({ accounts: [me], mail: [message] }).install()
    server.on('GET message', () => {
      throw new Refusal('The server is not answering.')
    })
    const bodies = bodyStore()
    await expect(bodies.get(message)).rejects.toThrow('The server is not answering.')
    await expect(bodies.get(message)).rejects.toThrow()
    expect(server.requests('GET message')).toHaveLength(2)
  })

  it('makes way for newer ones past the limit, the least recently used first', async () => {
    const [a, b, c] = [mail(), mail(), mail()]
    new FakeServer({ accounts: [me], mail: [a, b, c] }).install()
    // Each text, "Text of Message n", is about 20 characters: two fit.
    const bodies = bodyStore(45)
    await bodies.get(a)
    await bodies.get(b)
    await bodies.get(a)
    await bodies.get(c)
    expect(bodies.ready(a)).toBeDefined()
    expect(bodies.ready(b)).toBeUndefined()
    expect(bodies.ready(c)).toBeDefined()
  })
})

describe('fetching ahead', () => {
  it('fetches one at a time, in the order asked', async () => {
    const { messages, answer, asked } = slowServer()
    const [a, b, c] = messages
    bodyStore().ahead([a, b, c])
    await waitFor(() => expect(asked()).toEqual([a.uid]))
    answer(a.uid)
    await waitFor(() => expect(asked()).toEqual([a.uid, b.uid]))
    answer(b.uid)
    await waitFor(() => expect(asked()).toEqual([a.uid, b.uid, c.uid]))
  })

  it('goes on with what was asked last, not what was asked before and not begun', async () => {
    const { messages, answer, asked } = slowServer()
    const [a, b, c] = messages
    const bodies = bodyStore()
    bodies.ahead([a, b])
    bodies.ahead([c])
    answer(a.uid)
    await waitFor(() => expect(asked()).toEqual([a.uid, c.uid]))
  })

  it('leaves out what is kept already', async () => {
    const { messages, answer, asked } = slowServer()
    const [a, b] = messages
    const bodies = bodyStore()
    const loading = bodies.get(a)
    answer(a.uid)
    await loading
    bodies.ahead([a, b])
    await waitFor(() => expect(asked()).toEqual([a.uid, b.uid]))
  })

  it('does not hold up a message being opened', async () => {
    const { messages, answer, asked } = slowServer()
    const [a, b, c] = messages
    const bodies = bodyStore()
    bodies.ahead([a, b])
    const opening = bodies.get(c)
    await waitFor(() => expect(asked()).toEqual([a.uid, c.uid]))
    answer(c.uid)
    expect((await opening).text).toBe(`Text of ${c.uid}`)
  })
})
