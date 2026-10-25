import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// A stand-in for the sender's web server: it resolves the host through the lookup the request is given, as Node does.
const { request, lookup, send, sender, addresses } = vi.hoisted(() => {
  const sender = { status: 200, error: null, hang: false, posts: [] }
  const addresses = {}
  const request = vi.fn((url, options) => {
    const req = new EventEmitter()
    req.destroy = (error) => req.emit('error', error)
    req.end = (body) => {
      sender.posts.push({ url, options, body })
      options.lookup(new URL(url).hostname.replace(/^\[|\]$/g, ''), { all: true }, (error) => {
        if (error) return req.emit('error', error)
        if (sender.hang) return req.emit('timeout')
        if (sender.error) return req.emit('error', sender.error)
        const res = new EventEmitter()
        res.statusCode = sender.status
        res.resume = vi.fn()
        req.emit('response', res)
      })
    }
    return req
  })
  const lookup = vi.fn((hostname, options, callback) => {
    const found = addresses[hostname] ?? [{ address: '93.184.216.34', family: 4 }]
    if (found instanceof Error) return callback(found)
    options?.all ? callback(null, found) : callback(null, found[0].address, found[0].family)
  })
  return { request, lookup, send: vi.fn(async () => {}), sender, addresses }
})
vi.mock('node:https', () => ({ request }))
vi.mock('node:dns', () => ({ lookup }))
vi.mock('./send.js', () => ({ send }))

import { offers, unsubscribe } from './unsubscribe.js'

const account = { id: 'a', email: 'me@example.com' }
const headers = (uris, oneClick = true) =>
  `List-Unsubscribe: ${uris.map((u) => `<${u}>`).join(', ')}\r\n${oneClick ? 'List-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n' : ''}`

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(sender, { status: 200, error: null, hang: false, posts: [] })
  for (const key of Object.keys(addresses)) delete addresses[key]
})

describe('offers', () => {
  it('finds the link, the address and one-click', () => {
    expect(offers(headers(['mailto:unsub@list.example?subject=stop', 'https://list.example/u/1']))).toEqual({
      url: 'https://list.example/u/1',
      mailto: 'mailto:unsub@list.example?subject=stop',
      oneClick: true,
    })
  })

  it('reads headers folded over several lines, whatever their case', () => {
    const folded = 'list-unsubscribe: <mailto:unsub@list.example>,\r\n <https://list.example/u/2>\r\nLIST-UNSUBSCRIBE-POST:\r\n\tList-Unsubscribe=One-Click\r\n'
    expect(offers(folded)).toEqual({ url: 'https://list.example/u/2', mailto: 'mailto:unsub@list.example', oneClick: true })
  })

  it('takes the first web link and the first address of several', () => {
    const found = offers(headers(['http://list.example/a', 'https://list.example/b', 'MAILTO:one@list.example', 'mailto:two@list.example'], false))
    expect(found).toEqual({ url: 'http://list.example/a', mailto: 'MAILTO:one@list.example', oneClick: false })
  })

  it('finds nothing without the header', () => {
    expect(offers('Subject: Hi\r\nX-List-Unsubscribe: <https://list.example/u>\r\n')).toEqual({ url: undefined, mailto: undefined, oneClick: false })
  })

  it('does not take another List-Unsubscribe-Post value for one-click', () => {
    expect(offers('List-Unsubscribe: <https://list.example/u>\r\nList-Unsubscribe-Post: Something=Else\r\n').oneClick).toBe(false)
  })
})

describe('unsubscribe', () => {
  it('unsubscribes with one click by posting to the sender’s link', async () => {
    expect(await unsubscribe(account, headers(['https://list.example/u/1', 'mailto:unsub@list.example']))).toEqual({ how: 'one-click' })
    expect(sender.posts).toHaveLength(1)
    const [{ url, options, body }] = sender.posts
    expect(url).toBe('https://list.example/u/1')
    expect(options).toMatchObject({
      method: 'POST',
      timeout: 15_000,
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': 26 },
    })
    expect(body).toBe('List-Unsubscribe=One-Click')
    expect(send).not.toHaveBeenCalled()
  })

  it('unsubscribes with one click through a link written HTTPS', async () => {
    expect(await unsubscribe(account, headers(['HTTPS://list.example/u/1']))).toEqual({ how: 'one-click' })
    expect(sender.posts).toHaveLength(1)
  })

  it('takes a redirect as the sender’s confirmation, without following it', async () => {
    sender.status = 302
    expect(await unsubscribe(account, headers(['https://list.example/u/1']))).toEqual({ how: 'one-click' })
  })

  it('writes to the list when the one-click post is refused', async () => {
    sender.status = 404
    expect(await unsubscribe(account, headers(['https://list.example/u/1', 'mailto:unsub@list.example']))).toEqual({ how: 'mail' })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('hands back the page when the one-click post fails and there is no address', async () => {
    sender.status = 500
    expect(await unsubscribe(account, headers(['https://list.example/u/1']))).toEqual({ how: 'page', url: 'https://list.example/u/1' })
    sender.status = 200
    sender.error = new Error('ECONNRESET')
    expect(await unsubscribe(account, headers(['https://list.example/u/1']))).toEqual({ how: 'page', url: 'https://list.example/u/1' })
  })

  it('gives up on a sender that does not answer', async () => {
    sender.hang = true
    expect(await unsubscribe(account, headers(['https://list.example/u/1']))).toEqual({ how: 'page', url: 'https://list.example/u/1' })
  })

  it('writes to the list with the subject and body its address asks for', async () => {
    expect(await unsubscribe(account, headers(['mailto:list%2Bunsub@list.example?subject=Remove%20me&body=Please'], false))).toEqual({ how: 'mail' })
    expect(send).toHaveBeenCalledWith(account, { to: 'list+unsub@list.example', subject: 'Remove me', text: 'Please', attachments: [] })
  })

  it('writes “Unsubscribe” when the address asks for nothing', async () => {
    await unsubscribe(account, headers(['mailto:unsub@list.example'], false))
    expect(send).toHaveBeenCalledWith(account, { to: 'unsub@list.example', subject: 'Unsubscribe', text: 'Unsubscribe', attachments: [] })
  })

  it('fails when the mail to the list cannot be sent', async () => {
    send.mockRejectedValueOnce(new Error('Add at least one recipient.'))
    await expect(unsubscribe(account, headers(['mailto:'], false))).rejects.toThrow('Add at least one recipient.')
  })

  it('writes rather than posts when the sender does not offer one-click', async () => {
    expect(await unsubscribe(account, headers(['https://list.example/u/1', 'mailto:unsub@list.example'], false))).toEqual({ how: 'mail' })
    expect(request).not.toHaveBeenCalled()
  })

  it('hands back a link without one-click as a page, without posting to it', async () => {
    expect(await unsubscribe(account, headers(['https://list.example/u/1'], false))).toEqual({ how: 'page', url: 'https://list.example/u/1' })
    expect(request).not.toHaveBeenCalled()
  })

  it('never posts to a plain-text link', async () => {
    expect(await unsubscribe(account, headers(['http://list.example/u/1']))).toEqual({ how: 'page', url: 'http://list.example/u/1' })
    expect(request).not.toHaveBeenCalled()
  })

  it('says when there is no way to unsubscribe', async () => {
    expect(await unsubscribe(account, 'Subject: Hi\r\n')).toEqual({ how: 'none' })
    expect(await unsubscribe(account, headers(['ftp://list.example/u']))).toEqual({ how: 'none' })
  })

  describe('links into this network', () => {
    const refusal = { code: 'PRIVATE', message: 'Its unsubscribe link points into your own network, so Dispatch did not follow it.' }

    it.each([
      'https://127.0.0.1/u',
      'https://10.1.2.3/u',
      'https://172.16.5.4/u',
      'https://192.168.0.5/u',
      'https://169.254.169.254/latest',
      'https://100.64.0.1/u',
      'https://0.0.0.0/u',
      'https://[::1]/u',
      'https://[::]/u',
      'https://[::ffff:10.0.0.1]/u',
      'https://[fd12:3456::1]/u',
      'https://[fe80::1]/u',
    ])('refuses %s without a request', async (url) => {
      await expect(unsubscribe(account, headers([url]))).rejects.toMatchObject(refusal)
      expect(request).not.toHaveBeenCalled()
    })

    it('posts to a public address', async () => {
      expect(await unsubscribe(account, headers(['https://93.184.216.34/u']))).toEqual({ how: 'one-click' })
      expect(sender.posts).toHaveLength(1)
    })

    it('refuses a host that resolves into the network, and does not hand it back as a page', async () => {
      addresses['evil.example'] = [{ address: '10.0.0.7', family: 4 }]
      await expect(unsubscribe(account, headers(['https://evil.example/u']))).rejects.toMatchObject(refusal)
    })

    it('writes to the list instead when the link is refused and there is an address', async () => {
      addresses['evil.example'] = [{ address: '192.168.1.1', family: 4 }]
      expect(await unsubscribe(account, headers(['https://evil.example/u', 'mailto:unsub@list.example']))).toEqual({ how: 'mail' })
    })

    it('refuses a host when any of its addresses is private', async () => {
      addresses['mixed.example'] = [
        { address: '93.184.216.34', family: 4 },
        { address: 'fe80::1', family: 6 },
      ]
      await expect(unsubscribe(account, headers(['https://mixed.example/u']))).rejects.toMatchObject(refusal)
    })

    it('checks the single address a lookup without `all` gives', async () => {
      await unsubscribe(account, headers(['https://list.example/u']))
      const { lookup: publicOnly } = sender.posts[0].options
      addresses['inside.example'] = [{ address: '127.0.0.53', family: 4 }]
      const refused = await new Promise((resolve) => publicOnly('inside.example', {}, resolve))
      expect(refused).toMatchObject(refusal)
      const passed = await new Promise((resolve) => publicOnly('list.example', {}, (...args) => resolve(args)))
      expect(passed).toEqual([null, '93.184.216.34', 4])
    })

    it('passes on a failed lookup as it is, and hands back the page', async () => {
      addresses['gone.example'] = Object.assign(new Error('getaddrinfo ENOTFOUND gone.example'), { code: 'ENOTFOUND' })
      expect(await unsubscribe(account, headers(['https://gone.example/u']))).toEqual({ how: 'page', url: 'https://gone.example/u' })
    })
  })
})
