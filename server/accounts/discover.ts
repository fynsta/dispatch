import { resolveMx } from 'node:dns/promises'
import { XMLParser } from 'fast-xml-parser'
import { computer } from '../system.ts'
import { phrase, t } from '../words.ts'

export type Discovery = import('../api/accounts.js').Discovery

const GOOGLE: Discovery = { kind: 'google', imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } }
const MICROSOFT_WORK: Discovery = { kind: 'microsoft', imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } }
const MICROSOFT_PERSONAL: Discovery = { ...MICROSOFT_WORK, smtp: { host: 'smtp-mail.outlook.com', port: 587 } }
const MICROSOFT_PERSONAL_DOMAINS = ['outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'outlook.de', 'hotmail.de']

/**
 * Whether `email` is a personal Microsoft account, Outlook.com's, which belongs to no organisation.
 */
export const isPersonalMicrosoft = (email: string) => MICROSOFT_PERSONAL_DOMAINS.includes(email.split('@')[1]?.toLowerCase())
export const microsoftServers = (email: string) => (isPersonalMicrosoft(email) ? MICROSOFT_PERSONAL : MICROSOFT_WORK)
export const googleServers = () => GOOGLE

/**
 * How to sign in to `email`: Google or Microsoft by their domain or mail servers, otherwise a password and the host's servers.
 */
export async function discover(email: string): Promise<Discovery> {
  const domain = email.trim().split('@')[1]?.toLowerCase()
  if (!domain) throw new Error(t('Enter your full email address.'))
  if (['gmail.com', 'googlemail.com'].includes(domain)) return GOOGLE
  if (MICROSOFT_PERSONAL_DOMAINS.includes(domain)) return MICROSOFT_PERSONAL
  const mx = (await resolveMx(domain).catch(() => [])).map((r) => r.exchange.toLowerCase())
  if (mx.some((host) => host.endsWith('google.com') || host.endsWith('googlemail.com'))) return GOOGLE
  if (mx.some((host) => host.endsWith('.protection.outlook.com'))) return MICROSOFT_WORK
  // Thunderbird's provider database knows the servers of most hosts, by the address's domain or its mail server's.
  const mxDomain = mx[0]?.split('.').slice(-2).join('.')
  const known = (await providerServers(domain)) ?? (mxDomain ? await providerServers(mxDomain) : null)
  const imap = known?.imap ?? { host: `imap.${domain}`, port: 993 }
  const note = passwordNote(imap.host)
  const service = serviceOf(imap.host)
  return {
    kind: 'password',
    imap,
    smtp: known?.smtp ?? { host: `smtp.${domain}`, port: 465 },
    found: Boolean(known),
    ...(note && { note }),
    ...(service && { service }),
  }
}

async function providerServers(domain: string): Promise<{ imap: import('../api/accounts.js').Server; smtp: import('../api/accounts.js').Server } | null> {
  const response = await fetch(`https://autoconfig.thunderbird.net/v1.1/${domain}`).catch(() => null)
  if (!response?.ok) return null
  const provider = new XMLParser({ ignoreAttributes: false }).parse(await response.text())?.clientConfig?.emailProvider
  /**
   * @param servers Thunderbird's XML, as parsed: one server or a list.
   */
  const pick = (servers: any, type: string) => {
    const server = [servers].flat().find((s) => s?.['@_type'] === type && s.socketType !== 'plain')
    return server && { host: server.hostname, port: Number(server.port) }
  }
  const imap = pick(provider?.incomingServer, 'imap')
  const smtp = pick(provider?.outgoingServer, 'smtp')
  return imap && smtp ? { imap, smtp } : null
}

// Hosts known by their IMAP server: who they are, for the icon that shows, and what their mail apps sign in with when it
// isn't the password their website takes; `appPassword` where that is a password made for the app.
const KNOWN_HOSTS: { hosts: string[]; service: import('../api/accounts.js').HostService; appPassword?: boolean; note: string; url?: string }[] = [
  { hosts: ['imap.mail.me.com'], service: { id: 'icloud', name: 'iCloud' }, appPassword: true, note: phrase('iCloud takes an app-specific password here, not your Apple Account’s, which Apple lets no other mail app use, Outlook’s included: make one in your Apple Account, under Sign-In and Security → App-Specific Passwords.'), url: 'https://account.apple.com/' },
  { hosts: ['imap.mail.yahoo.com'], service: { id: 'yahoo', name: 'Yahoo' }, appPassword: true, note: phrase('Yahoo takes an app password here, not your usual one: make one in your Yahoo account’s security settings.'), url: 'https://login.yahoo.com/account/security' },
  { hosts: ['imap.aol.com'], service: { id: 'aol', name: 'AOL' }, appPassword: true, note: phrase('AOL takes an app password here, not your usual one: make one in your AOL account’s security settings.'), url: 'https://login.aol.com/account/security' },
  { hosts: ['imap.fastmail.com'], service: { id: 'fastmail', name: 'Fastmail' }, appPassword: true, note: phrase('Fastmail takes an app password here, not your usual one: make one in Fastmail’s settings, under Privacy & Security.') },
  { hosts: ['imap.gmx.net', 'imap.gmx.com'], service: { id: 'gmx', name: 'GMX' }, note: phrase('GMX lets mail apps in once IMAP is turned on: in GMX’s mail settings, under POP3 & IMAP.') },
  { hosts: ['imap.web.de'], service: { id: 'webde', name: 'WEB.DE' }, note: phrase('WEB.DE lets mail apps in once IMAP is turned on: in WEB.DE’s mail settings, under POP3/IMAP.') },
]

const hostOf = (host: string | undefined) => KNOWN_HOSTS.find((n) => n.hosts.includes(host?.trim().toLowerCase() ?? ''))

/**
 * Who keeps the IMAP server `host`, as { id, name }, if it is a host Dispatch knows.
 */
export const serviceOf = (host: string | undefined) => hostOf(host)?.service ?? null

/**
 * What to know about the password before signing in to the IMAP server `host`, as { note, url?, appPassword? }, or null;
 * the note in the language Dispatch shows.
 */
export function passwordNote(host: string | undefined) {
  const found = hostOf(host)
  return found ? { note: t(found.note), ...(found.url && { url: found.url }), ...(found.appPassword && { appPassword: true }) } : null
}

/**
 * What went wrong signing in to an account's IMAP or SMTP server (`which`), in words, from the error ImapFlow or Nodemailer
 * gave: a refused password, a server that isn't there, doesn't answer, or speaks no TLS on that port. `servers` is set where
 * the server settings are what to check. In the language Dispatch shows.
 */
export function loginError(error: { code?: string; message?: string; authenticationFailed?: boolean }, account: Pick<import('../api/accounts.js').NewAccount, 'email' | 'username' | 'imap' | 'smtp'>, which: 'imap' | 'smtp') {
  const { host, port } = account[which]
  const name = which === 'imap' ? 'IMAP' : 'SMTP'
  const said = `${error.code ?? ''} ${error.message ?? ''}`
  const words = (text: string, servers = false) => Object.assign(new Error(computer(text)), { servers })
  if (error.authenticationFailed || error.code === 'EAUTH') {
    const hint = passwordNote(account.imap.host)?.note ?? t('Check it, and the username under Server settings; some hosts take an app password for mail apps.')
    return words(t('{host} did not take the password for {user}. {hint}', { host, user: account.username || account.email, hint }))
  }
  if (/ENOTFOUND|EAI_AGAIN|EDNS/.test(said)) return words(t('There is no {name} server {host}, or this Mac is offline. Check its name under Server settings.', { name, host }), true)
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/.test(said))
    return words(t('{host} shows a certificate this Mac doesn’t trust, so Dispatch won’t send it the password. Check the {name} server’s name under Server settings.', { host, name }), true)
  if (/SSL|TLS|wrong version number/i.test(said))
    return words(
      name === 'IMAP'
        ? t('{host} did not start a secure connection on port {port}. IMAP usually takes 993; check the port under Server settings.', { host, port })
        : t('{host} did not start a secure connection on port {port}. SMTP usually takes 465 or 587; check the port under Server settings.', { host, port }),
      true,
    )
  if (/ECONNREFUSED|ETIMEDOUT|CONNECT_TIMEOUT|ECONNRESET|EHOSTUNREACH|ENETUNREACH|timeout/i.test(said))
    return words(t('{host} did not answer on port {port}. Check the {name} server and port under Server settings, or try again in a moment.', { host, port, name }), true)
  return words(error.message ? t('{host} would not let Dispatch in: {error}', { host, error: error.message }) : t('{host} would not let Dispatch in.', { host }), true)
}
