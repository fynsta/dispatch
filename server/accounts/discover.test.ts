import * as dns from 'node:dns/promises'
import * as publicOnly from '../net/public-only.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import { appPasswordNote, discover, googleServers, loginError, microsoftServers } from './discover.ts'
import { here } from '../text/system.ts'
import { setLanguage } from '../text/words.ts'

vi.mock('node:dns/promises', { spy: true })
vi.mock('../net/public-only.ts', { spy: true })
const { resolveMx, resolveSrv } = dns

const GOOGLE = { kind: 'google', imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } }
const WORK = { kind: 'microsoft', imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } }
const PERSONAL = { ...WORK, smtp: { host: 'smtp-mail.outlook.com', port: 587 } }

const config = (incoming, outgoing) =>
  `<?xml version="1.0"?><clientConfig version="1.1"><emailProvider id="x">${incoming}${outgoing}</emailProvider></clientConfig>`
const server = (tag, type, hostname, port, socketType = 'SSL') =>
  `<${tag} type="${type}"><hostname>${hostname}</hostname><port>${port}</port><socketType>${socketType}</socketType></${tag}>`

let providers
const providerDatabase = async (url) => {
  const domain = url.split('/').at(-1)
  return providers[domain] ? { ok: true, text: async () => providers[domain] } : { ok: false, text: async () => '' }
}
const fetch = vi.fn()

beforeEach(() => {
  providers = {}
  standIn(dns, { resolveMx: async () => [], resolveSrv: async () => [] })
  standIn(publicOnly, { fetchPublic: async (url, init) => (publicOnly.pointsInside(url) ? Promise.reject(Object.assign(new Error(), { code: 'PRIVATE' })) : fetch(url, init)) })
  fetch.mockImplementation(providerDatabase)
  vi.stubGlobal('fetch', fetch)
})

afterEach(() => {
  setLanguage('en')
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
    vi.mocked(resolveMx).mockResolvedValue([{ exchange: 'ASPMX.L.GOOGLE.COM', priority: 1 }])
    expect(await discover('me@company.com')).toEqual(GOOGLE)
    vi.mocked(resolveMx).mockResolvedValue([{ exchange: 'alt1.aspmx.l.googlemail.com', priority: 5 }])
    expect(await discover('me@company.com')).toEqual(GOOGLE)
    expect(resolveMx).toHaveBeenCalledWith('company.com')
  })

  it('signs in Microsoft 365 domains with Microsoft', async () => {
    vi.mocked(resolveMx).mockResolvedValue([{ exchange: 'company-com.mail.protection.outlook.com', priority: 0 }])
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
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://autoconfig.thunderbird.net/v1.1/example.org'])
  })

  it('takes the servers from the provider database by the mail server’s domain', async () => {
    vi.mocked(resolveMx).mockResolvedValue([{ exchange: 'mx01.mailhost.net', priority: 10 }])
    providers['mailhost.net'] = config(server('incomingServer', 'imap', 'imap.mailhost.net', 993), server('outgoingServer', 'smtp', 'smtp.mailhost.net', 465))
    const found = await discover('me@small.org')
    expect(found).toEqual({ kind: 'password', imap: { host: 'imap.mailhost.net', port: 993 }, smtp: { host: 'smtp.mailhost.net', port: 465 }, found: true })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://autoconfig.thunderbird.net/v1.1/small.org', 'https://autoconfig.thunderbird.net/v1.1/mailhost.net'])
  })

  it('reads the mail server’s domain under a two-part suffix', async () => {
    vi.mocked(resolveMx).mockResolvedValue([{ exchange: 'mx.mailhost.co.uk', priority: 10 }])
    await discover('me@small.org')
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://autoconfig.thunderbird.net/v1.1/small.org', 'https://autoconfig.thunderbird.net/v1.1/mailhost.co.uk'])
  })

  it('picks the IMAP server and skips plain-text servers', async () => {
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

  describe('with an Exchange record', () => {
    const answering = (answer) => {
      vi.mocked(resolveSrv).mockResolvedValue([{ name: 'mail.uni.example', port: 443, priority: 0, weight: 0 }])
      fetch.mockImplementation(async (url) => (url.startsWith('https://mail.uni.example:443/') ? new Response(answer) : new Response('', { status: 404 })))
    }

    it('takes the IMAP server from the organization’s Exchange', async () => {
      answering(JSON.stringify({ Protocol: 'EWS', Url: 'https://exchange.uni.example/EWS/Exchange.asmx' }))
      expect(await discover('me@uni.example')).toEqual({
        kind: 'password',
        imap: { host: 'exchange.uni.example', port: 993 },
        smtp: { host: 'smtp.uni.example', port: 465 },
        found: false,
      })
      expect(resolveSrv).toHaveBeenCalledWith('_autodiscover._tcp.uni.example')
      expect(fetch).toHaveBeenLastCalledWith('https://mail.uni.example:443/autodiscover/autodiscover.json/v1.0/me%40uni.example?Protocol=EWS', expect.anything())
    })

    it('signs in with Microsoft when the mailbox is in Microsoft 365', async () => {
      answering(JSON.stringify({ Protocol: 'EWS', Url: 'https://outlook.office365.com/EWS/Exchange.asmx' }))
      expect(await discover('me@uni.example')).toEqual(WORK)
    })

    it('does not follow it into your own network', async () => {
      answering('')
      fetch.mockImplementation(async (url) =>
        url.startsWith('https://mail.uni.example')
          ? new Response(null, { status: 302, headers: { location: 'https://192.168.1.1/' } })
          : url.startsWith('https://192.168.1.1')
            ? new Response(JSON.stringify({ Url: 'https://inside.uni.example/' }))
            : new Response('', { status: 404 }),
      )
      expect(await discover('me@uni.example')).toMatchObject({ found: false, imap: { host: 'imap.uni.example', port: 993 } })
    })

    it('guesses when no Exchange answers', async () => {
      for (const answer of ['<html></html>', '{"ErrorCode":"UserNotFound"}', 'null']) {
        answering(answer)
        expect(await discover('me@uni.example')).toMatchObject({ found: false, imap: { host: 'imap.uni.example', port: 993 } })
      }
    })
  })

  it('guesses imap. and smtp. of the domain', async () => {
    expect(await discover('me@Unknown.example')).toEqual({
      kind: 'password',
      imap: { host: 'imap.unknown.example', port: 993 },
      smtp: { host: 'smtp.unknown.example', port: 465 },
      found: false,
    })
  })

  it('guesses when the lookups fail', async () => {
    vi.mocked(resolveMx).mockRejectedValue(new Error('ENOTFOUND'))
    vi.mocked(resolveSrv).mockRejectedValue(new Error('ENOTFOUND'))
    fetch.mockRejectedValueOnce(new Error('offline'))
    expect(await discover('me@offline.example')).toMatchObject({ kind: 'password', found: false })
  })
})

describe('servers by provider', () => {
  it('gives Google’s servers', () => {
    expect(googleServers()).toEqual(GOOGLE)
  })

  it('gives Microsoft’s personal servers for personal domains', () => {
    expect(microsoftServers('me@Hotmail.com')).toEqual(PERSONAL)
    expect(microsoftServers('me@company.com')).toEqual(WORK)
    expect(microsoftServers('nobody')).toEqual(WORK)
  })
})

describe('appPasswordNote', () => {
  it('says which hosts need an app password', () => {
    expect(appPasswordNote('imap.mail.me.com')).toEqual({ note: expect.stringContaining('app-specific password'), url: 'https://account.apple.com/' })
    expect(appPasswordNote(' IMAP.MAIL.YAHOO.COM ')?.note).toContain('app password')
    expect(appPasswordNote('imap.gmx.net')).toBeNull()
    expect(appPasswordNote('imap.example.com')).toBeNull()
  })

  it('comes with what discovery finds', async () => {
    providers['icloud.com'] = config(server('incomingServer', 'imap', 'imap.mail.me.com', 993), server('outgoingServer', 'smtp', 'smtp.mail.me.com', 587, 'STARTTLS'))
    expect(await discover('me@icloud.com')).toMatchObject({ note: { note: expect.stringContaining('iCloud') }, service: { id: 'icloud', name: 'iCloud' } })
    expect(await discover('me@example.com')).not.toHaveProperty('note')
    expect(await discover('me@example.com')).not.toHaveProperty('service')
  })
})

describe('loginError', () => {
  const account = { email: 'me@example.com', username: '', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } }
  const said = (fields) => Object.assign(new Error(fields.message ?? ''), fields)

  it('says a refused password in words', () => {
    expect(loginError(said({ message: 'Command failed', authenticationFailed: true }), account, 'imap')).toMatchObject({
      message: 'imap.example.com did not accept the password for me@example.com. Check it and the username under Server settings. Some hosts need an app password.',
      servers: false,
    })
    const icloud = { ...account, email: 'me@icloud.com', imap: { host: 'imap.mail.me.com', port: 993 }, smtp: { host: 'smtp.mail.me.com', port: 587 } }
    expect(loginError(said({ message: 'Invalid login', code: 'EAUTH' }), icloud, 'smtp').message).toMatch(/^smtp\.mail\.me\.com did not accept the password for me@icloud\.com\. To use iCloud with Dispatch, make an app-specific password/)
  })

  it('points at the server settings for a server that is not there', () => {
    expect(loginError(said({ message: 'getaddrinfo ENOTFOUND imap.example.com', code: 'ENOTFOUND' }), account, 'imap')).toMatchObject({
      message: `There is no IMAP server imap.example.com, or ${here} is offline. Check its name under Server settings.`,
      servers: true,
    })
    expect(loginError(said({ message: 'getaddrinfo ENOTFOUND smtp.example.com', code: 'EDNS' }), account, 'smtp').message).toMatch(/^There is no SMTP server smtp\.example\.com/)
    expect(loginError(said({ name: 'AggregateError', code: 'ECONNREFUSED' }), account, 'imap').message).toBe(
      'imap.example.com did not answer on port 993. Check the IMAP server and port under Server settings, or try again in a moment.',
    )
    expect(loginError(said({ message: 'Failed to establish connection in required time', code: 'CONNECT_TIMEOUT' }), account, 'imap').message).toMatch(/did not answer on port 993/)
    expect(loginError(said({ message: 'Connection timeout', code: 'ETIMEDOUT' }), account, 'smtp').message).toMatch(/^smtp\.example\.com did not answer on port 465/)
    expect(loginError(said({ message: 'Greeting never received', code: 'GREETING_TIMEOUT' }), account, 'smtp').message).toMatch(/^smtp\.example\.com did not answer on port 465/)
    expect(loginError(said({ message: 'error:0A0000C6:SSL routines:tls_get_more_records:packet length too long', code: 'ERR_SSL_PACKET_LENGTH_TOO_LONG' }), account, 'imap').message).toBe(
      'imap.example.com did not start a secure connection on port 993. IMAP usually uses 993; check the port under Server settings.',
    )
    expect(loginError(said({ message: 'error:0A00010B:SSL routines:wrong version number', code: 'ESOCKET' }), account, 'smtp').message).toMatch(/SMTP usually uses 465 or 587/)
    expect(loginError(said({ message: 'Hostname/IP does not match', code: 'ERR_TLS_CERT_ALTNAME_INVALID' }), account, 'imap').message).toContain('imap.example.com’s certificate isn’t trusted.')
  })

  it('says it in the language Dispatch shows', async () => {
    setLanguage('de')
    const gmx = { ...account, email: 'me@gmx.de', imap: { host: 'imap.gmx.net', port: 993 }, smtp: { host: 'mail.gmx.net', port: 587 } }
    expect(loginError(said({ message: 'Command failed', authenticationFailed: true }), gmx, 'imap').message).toBe(
      'imap.gmx.net hat das Passwort für me@gmx.de nicht angenommen. Stelle sicher, dass IMAP in den E-Mail-Einstellungen von GMX unter „POP3 & IMAP“ eingeschaltet ist.',
    )
    expect(loginError(said({ code: 'ENOTFOUND' }), account, 'imap').message).toMatch(/^Es gibt keinen IMAP-Server imap\.example\.com, oder diese[rm]? (Mac|Computer) ist offline\./)
    expect(appPasswordNote('imap.mail.yahoo.com')?.note).toMatch(/^Um Yahoo mit Dispatch zu nutzen, erstelle ein App-Passwort/)
    await expect(discover('nobody')).rejects.toThrow('Gib deine vollständige E-Mail-Adresse ein.')
  })

  it('names the host and what it said otherwise', () => {
    expect(loginError(said({ message: 'Too many connections' }), account, 'imap').message).toBe('imap.example.com refused the connection: Too many connections')
  })
})
