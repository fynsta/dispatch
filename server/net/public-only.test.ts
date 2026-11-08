import * as dns from 'node:dns'
import * as dnsPromises from 'node:dns/promises'
import { createServer } from 'node:http'
import { isIP } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'

// DNS as the tests set it: `answers` for a lookup by callback, as a connection makes, and `earlier` for one by promise.
const answers = new Map()
const earlier = new Map()
const answer = (found, options) => (options?.all ? [found] : [found[0].address, found[0].family])
vi.mock('node:dns', { spy: true })
vi.mock('node:dns/promises', { spy: true })

// Spying on node:dns reaches Node's own listen() too, which looks its address up through it.
const answered = (host) => answers.get(host) ?? [{ address: host, family: isIP(host) }]

beforeEach(() => {
  standIn(dns, { lookup: (host, options, callback) => callback(null, ...answer(answered(host), options)) })
  standIn(dnsPromises, { lookup: async (host) => earlier.get(host) })
})

import { fetchPublic, isPrivate, pointsInside, publicLookup } from './public-only.ts'

describe('addresses inside a network', () => {
  it.each([
    ['127.0.0.1', 4],
    ['10.1.2.3', 4],
    ['192.168.0.9', 4],
    ['169.254.169.254', 4],
    ['::1', 6],
    ['::ffff:10.0.0.1', 6],
    ['fd00::1', 6],
    // Ranges for no one on the internet.
    ['192.0.0.8', 4],
    ['198.19.0.1', 4],
    ['224.0.0.251', 4],
    ['255.255.255.255', 4],
    ['fec0::1', 6],
    ['ff02::fb', 6],
    // The internet's IPv4 addresses behind a gateway, which a private one cannot hide in.
    ['64:ff9b::7f00:1', 6],
    ['64:ff9b::10.0.0.1', 6],
    ['2002:7f00:1::', 6],
    ['2002:c0a8:101::1', 6],
    ['::7f00:1', 6],
    ['::ffff:7f00:1', 6],
  ])('are private: %s', (address, family) => expect(isPrivate(address, family)).toBe(true))

  it('leave the rest public', () => {
    expect(isPrivate('93.184.216.34', 4)).toBe(false)
    expect(isPrivate('2606:4700::1111', 6)).toBe(false)
    expect(isPrivate('64:ff9b::5db8:d822', 6)).toBe(false)
    expect(isPrivate('2002:5db8:d822::1', 6)).toBe(false)
    expect(isPrivate('::ffff:93.184.216.34', 6)).toBe(false)
  })
})

describe('web addresses', () => {
  it.each(['http://127.0.0.1:8080/x', 'http://[::1]/x', 'http://2130706433/x', 'http://localhost/x', 'http://printer.local/x', 'http://0.0.0.0/x', 'not a url'])('point inside: %s', (url) => {
    expect(pointsInside(url)).toBe(true)
  })

  it('do not by a public number or a name, whose addresses are checked as it is connected to', () => {
    expect(pointsInside('https://93.184.216.34/icon.png')).toBe(false)
    expect(pointsInside('https://example.com/icon.png')).toBe(false)
  })
})

describe('looking up a host to connect to', () => {
  const looked = (host, options) => new Promise((resolve) => publicLookup(host, options, (...args) => resolve(args)))

  it('refuses one with any address inside, all asked for or one', async () => {
    answers.set('mixed.example', [{ address: '93.184.216.34', family: 4 }, { address: 'fe80::1', family: 6 }])
    answers.set('inside.example', [{ address: '127.0.0.53', family: 4 }])
    expect((await looked('mixed.example', { all: true }))[0]).toMatchObject({ code: 'PRIVATE' })
    expect((await looked('inside.example', {}))[0]).toMatchObject({ code: 'PRIVATE' })
  })

  it('answers as the lookup does for one on the internet', async () => {
    answers.set('list.example', [{ address: '93.184.216.34', family: 4 }])
    expect(await looked('list.example', {})).toEqual([null, '93.184.216.34', 4])
    expect((await looked('list.example', { all: true })).slice(0, 2)).toEqual([null, [{ address: '93.184.216.34', family: 4 }]])
  })
})

describe('fetching from the internet only', () => {
  let asked
  const server = createServer((req, res) => (asked.push(req.url), res.end('inside')))
  beforeAll(() => new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)))
  afterAll(() => server.close())
  beforeEach(() => (asked = []))

  // A name that rebinds: it answers a public address to a lookup made first, as a check would make, and this Mac's to the connection's.
  it('refuses a name by the address it is connected to, whatever it answered before', async () => {
    answers.set('localhost.', [{ address: '127.0.0.1', family: 4 }])
    earlier.set('localhost.', [{ address: '93.184.216.34', family: 4 }])
    await expect(fetchPublic(`http://localhost.:${server.address().port}/secret`)).rejects.toMatchObject({ code: 'PRIVATE' })
    expect(asked).toEqual([])
  })

  it('refuses an address by number inside, without connecting', async () => {
    await expect(fetchPublic(`http://127.0.0.1:${server.address().port}/secret`)).rejects.toMatchObject({ code: 'PRIVATE' })
    expect(asked).toEqual([])
  })
})
