import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { resolveMx } = vi.hoisted(() => ({ resolveMx: vi.fn() }))
vi.mock('node:dns/promises', () => ({ resolveMx }))

import { discover, googleServers, microsoftServers } from './discover.js'

const GOOGLE = { kind: 'google', imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } }
const WORK = { kind: 'microsoft', imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } }
const PERSONAL = { ...WORK, smtp: { host: 'smtp-mail.outlook.com', port: 587 } }

const config = (incoming, outgoing) =>
  `<?xml version="1.0"?><clientConfig version="1.1"><emailProvider id="x">${incoming}${outgoing}</emailProvider></clientConfig>`
const server = (tag, type, hostname, port, socketType = 'SSL') =>
  `<${tag} type="${type}"><hostname>${hostname}</hostname><port>${port}</port><socketType>${socketType}</socketType></${tag}>`

let providers
const fetch = vi.fn(async (url) => {
  const domain = url.split('/').at(-1)
  return providers[domain] ? { ok: true, text: async () => providers[domain] } : { ok: false, text: async () => '' }
})

beforeEach(() => {
  providers = {}
  resolveMx.mockResolvedValue([])
  vi.stubGlobal('fetch', fetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('discover', () => {
  it('asks for the full address', async () => {
    await expect(discover('me')).rejects.toThrow('Enter your full email address.')
    await expect(discover('me@')).rejects.toThrow('Enter your full email address.')
  })

  it('signs in Gmail addresses with Google, without looking anything up', async () => {
    expect(await discover('me@gmail.com')).toEqual(GOOGLE)
    expect(await discover(' Me@GoogleMail.com ')).toEqual(GOOGLE)
    expect(resolveMx).not.toHaveBeenCalled()
  })

  it('signs in personal Microsoft addresses with Microsoft', async () => {
    for (const domain of ['outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'outlook.de', 'hotmail.de']) {
      expect(await discover(`me@${domain}`)).toEqual(PERSONAL)
    }
    expect(resolveMx).not.toHaveBeenCalled()
  })

  it('signs in domains whose mail Google handles with Google', async () => {
    resolveMx.mockResolvedValue([{ exchange: 'ASPMX.L.GOOGLE.COM', priority: 1 }])
    expect(await discover('me@company.com')).toEqual(GOOGLE)
    resolveMx.mockResolvedValue([{ exchange: 'alt1.aspmx.l.googlemail.com', priority: 5 }])
    expect(await discover('me@company.com')).toEqual(GOOGLE)
    expect(resolveMx).toHaveBeenCalledWith('company.com')
  })

  it('signs in domains whose mail Microsoft 365 handles with Microsoft', async () => {
    resolveMx.mockResolvedValue([{ exchange: 'company-com.mail.protection.outlook.com', priority: 0 }])
    expect(await discover('me@company.com')).toEqual(WORK)
  })

  it('takes the servers from the provider database by the domain', async () => {
    providers['example.org'] = config(server('incomingServer', 'imap', 'mail.example.org', 993), server('outgoingServer', 'smtp', 'smtp.example.org', 587, 'STARTTLS'))
    expect(await discover('me@example.org')).toEqual({
      kind: 'password',
      imap: { host: 'mail.example.org', port: 993 },
      smtp: { host: 'smtp.example.org', port: 587 },
      found: true,
    })
    expect(fetch).toHaveBeenCalledWith('https://autoconfig.thunderbird.net/v1.1/example.org')
  })

  it('takes the servers from the provider database by the mail server’s domain', async () => {
    resolveMx.mockResolvedValue([{ exchange: 'mx01.mailhost.net', priority: 10 }])
    providers['mailhost.net'] = config(server('incomingServer', 'imap', 'imap.mailhost.net', 993), server('outgoingServer', 'smtp', 'smtp.mailhost.net', 465))
    const found = await discover('me@small.org')
    expect(found).toEqual({ kind: 'password', imap: { host: 'imap.mailhost.net', port: 993 }, smtp: { host: 'smtp.mailhost.net', port: 465 }, found: true })
    expect(fetch).toHaveBeenCalledWith('https://autoconfig.thunderbird.net/v1.1/small.org')
    expect(fetch).toHaveBeenCalledWith('https://autoconfig.thunderbird.net/v1.1/mailhost.net')
  })

  it('picks the IMAP server among several incoming ones and skips plain-text servers', async () => {
    providers['example.org'] = config(
      server('incomingServer', 'pop3', 'pop.example.org', 995) +
        server('incomingServer', 'imap', 'plain.example.org', 143, 'plain') +
        server('incomingServer', 'imap', 'imap.example.org', 993),
      server('outgoingServer', 'smtp', 'plain-smtp.example.org', 25, 'plain') + server('outgoingServer', 'smtp', 'smtp.example.org', 465),
    )
    const found = await discover('me@example.org')
    expect(found.imap).toEqual({ host: 'imap.example.org', port: 993 })
    expect(found.smtp).toEqual({ host: 'smtp.example.org', port: 465 })
  })

  it('does not use a provider entry without both an IMAP and an SMTP server', async () => {
    providers['example.org'] = config(server('incomingServer', 'pop3', 'pop.example.org', 995), server('outgoingServer', 'smtp', 'smtp.example.org', 465))
    expect(await discover('me@example.org')).toMatchObject({ found: false, imap: { host: 'imap.example.org', port: 993 } })
  })

  it('guesses imap. and smtp. of the domain when nothing is known', async () => {
    expect(await discover('me@Unknown.example')).toEqual({
      kind: 'password',
      imap: { host: 'imap.unknown.example', port: 993 },
      smtp: { host: 'smtp.unknown.example', port: 465 },
      found: false,
    })
  })

  it('guesses when the lookups fail', async () => {
    resolveMx.mockRejectedValue(new Error('ENOTFOUND'))
    fetch.mockRejectedValueOnce(new Error('offline'))
    expect(await discover('me@offline.example')).toMatchObject({ kind: 'password', found: false })
  })
})

describe('servers by provider', () => {
  it('gives Google’s servers', () => {
    expect(googleServers()).toEqual(GOOGLE)
  })

  it('gives Microsoft’s personal servers for personal domains and the work ones otherwise', () => {
    expect(microsoftServers('me@Hotmail.com')).toEqual(PERSONAL)
    expect(microsoftServers('me@company.com')).toEqual(WORK)
    expect(microsoftServers('nobody')).toEqual(WORK)
  })
})
