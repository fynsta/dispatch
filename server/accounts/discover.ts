import { resolveMx } from 'node:dns/promises'
import { XMLParser } from 'fast-xml-parser'
import { fetchFrom } from '../net/reach.ts'
import { computer } from '../text/system.ts'
import { domainOf } from '../text/addresses.ts'
import { t } from '../text/words.ts'
import { loginOf } from './names.ts'
import type { Discovery, HostService, NewAccount, Server } from '../api/accounts.js'
import { phrase } from '../text/i18n.ts'
import { HOSTS, type HostId } from './services.ts'

const GOOGLE: Discovery = { kind: 'google', imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } }
const MICROSOFT_WORK: Discovery = { kind: 'microsoft', imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } }
const MICROSOFT_PERSONAL: Discovery = { ...MICROSOFT_WORK, smtp: { host: 'smtp-mail.outlook.com', port: 587 } }
const MICROSOFT_PERSONAL_DOMAINS = ['outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'outlook.de', 'hotmail.de']

/** Whether `email` is a personal Microsoft (Outlook.com) account, which belongs to no organisation. */
export const isPersonalMicrosoft = (email: string) => MICROSOFT_PERSONAL_DOMAINS.includes(domainOf(email))
export const microsoftServers = (email: string) => (isPersonalMicrosoft(email) ? MICROSOFT_PERSONAL : MICROSOFT_WORK)
export const googleServers = () => GOOGLE

/** How to sign in to `email`: Google or Microsoft (detected by domain or MX), otherwise a password plus the host's servers. */
export async function discover(email: string): Promise<Discovery> {
  const domain = email.includes('@') && domainOf(email.trim())
  if (!domain) throw new Error(t('Enter your full email address.'))
  if (['gmail.com', 'googlemail.com'].includes(domain)) return GOOGLE
  if (MICROSOFT_PERSONAL_DOMAINS.includes(domain)) return MICROSOFT_PERSONAL
  const mx = (await resolveMx(domain).catch(() => [])).map((record) => record.exchange.toLowerCase())
  if (mx.some((host) => host.endsWith('google.com') || host.endsWith('googlemail.com'))) return GOOGLE
  if (mx.some((host) => host.endsWith('.protection.outlook.com'))) return MICROSOFT_WORK
  // Thunderbird's provider database lists most hosts' servers, by the address's domain or its mail server's domain.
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

async function providerServers(domain: string): Promise<{ imap: Server; smtp: Server } | null> {
  const response = await fetchFrom('Thunderbird', `https://autoconfig.thunderbird.net/v1.1/${domain}`).catch(() => null)
  if (!response?.ok) return null
  const provider = new XMLParser({ ignoreAttributes: false }).parse(await response.text())?.clientConfig?.emailProvider
  // `servers` is Thunderbird's parsed XML: one server or a list.
  const pick = (servers: any, type: string) => {
    const server = [servers].flat().find((candidate) => candidate?.['@_type'] === type && candidate.socketType !== 'plain')
    return server && { host: server.hostname, port: Number(server.port) }
  }
  const imap = pick(provider?.incomingServer, 'imap')
  const smtp = pick(provider?.outgoingServer, 'smtp')
  return imap && smtp ? { imap, smtp } : null
}

// What mail apps must sign in with at each known host, when it isn't the website password.
const NOTES: Record<HostId, string> = {
  icloud: phrase('iCloud takes an app-specific password here, not your Apple Account’s, which Apple lets no other mail app use, Outlook’s included: make one in your Apple Account, under Sign-In and Security → App-Specific Passwords.'),
  yahoo: phrase('Yahoo takes an app password here, not your usual one: make one in your Yahoo account’s security settings.'),
  aol: phrase('AOL takes an app password here, not your usual one: make one in your AOL account’s security settings.'),
  fastmail: phrase('Fastmail takes an app password here, not your usual one: make one in Fastmail’s settings, under Privacy & Security.'),
  gmx: phrase('GMX lets mail apps in once IMAP is turned on: in GMX’s mail settings, under POP3 & IMAP.'),
  webde: phrase('WEB.DE lets mail apps in once IMAP is turned on: in WEB.DE’s mail settings, under POP3/IMAP.'),
}

const hostIdOf = (host: string | undefined) => (Object.keys(HOSTS) as HostId[]).find((id) => HOSTS[id].imap.includes(host?.trim().toLowerCase() ?? ''))

/** The service ({ id, name }) running the IMAP server `host`, if Dispatch knows it. */
export function serviceOf(host: string | undefined): HostService | null {
  const id = hostIdOf(host)
  return id ? { id, name: HOSTS[id].name } : null
}

/** What to know about the password before signing in to the IMAP server `host`, as { note, url?, appPassword? } (note translated), or null. */
export function passwordNote(host: string | undefined) {
  const id = hostIdOf(host)
  if (!id) return null
  const { url, appPassword } = HOSTS[id]
  return { note: t(NOTES[id]), ...(url && { url }), ...(appPassword && { appPassword: true }) }
}

/**
 * Turns the ImapFlow or Nodemailer error from signing in to an account's IMAP or SMTP server (`which`) into a readable,
 * translated one: a refused password, a missing or unresponsive server, or no TLS on that port. `servers` is set on the
 * result when the server settings are what to check.
 */
export function loginError(error: { code?: string; message?: string; authenticationFailed?: boolean }, account: Pick<NewAccount, 'email' | 'username' | 'imap' | 'smtp'>, which: 'imap' | 'smtp') {
  const { host, port } = account[which]
  const name = which === 'imap' ? 'IMAP' : 'SMTP'
  const errorText = `${error.code ?? ''} ${error.message ?? ''}`
  const words = (text: string, servers = false) => Object.assign(new Error(computer(text)), { servers })
  if (error.authenticationFailed || error.code === 'EAUTH') {
    const hint = passwordNote(account.imap.host)?.note ?? t('Check it, and the username under Server settings; some hosts take an app password for mail apps.')
    return words(t('{host} did not take the password for {user}. {hint}', { host, user: loginOf(account), hint }))
  }
  if (/ENOTFOUND|EAI_AGAIN|EDNS/.test(errorText)) return words(t('There is no {name} server {host}, or this Mac is offline. Check its name under Server settings.', { name, host }), true)
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/.test(errorText))
    return words(t('{host} shows a certificate this Mac doesn’t trust, so Dispatch won’t send it the password. Check the {name} server’s name under Server settings.', { host, name }), true)
  if (/SSL|TLS|wrong version number/i.test(errorText))
    return words(
      name === 'IMAP'
        ? t('{host} did not start a secure connection on port {port}. IMAP usually takes 993; check the port under Server settings.', { host, port })
        : t('{host} did not start a secure connection on port {port}. SMTP usually takes 465 or 587; check the port under Server settings.', { host, port }),
      true,
    )
  if (/ECONNREFUSED|ETIMEDOUT|CONNECT_TIMEOUT|ECONNRESET|EHOSTUNREACH|ENETUNREACH|timeout/i.test(errorText))
    return words(t('{host} did not answer on port {port}. Check the {name} server and port under Server settings, or try again in a moment.', { host, port, name }), true)
  return words(error.message ? t('{host} would not let Dispatch in: {error}', { host, error: error.message }) : t('{host} would not let Dispatch in.', { host }), true)
}
