import { resolveMx, resolveSrv } from 'node:dns/promises'
import { XMLParser } from 'fast-xml-parser'
import { fetchFrom, unreachable } from '../net/reach.ts'
import { hostIn, siteOf } from '../net/hosts.ts'
import { followed } from '../net/http.ts'
import { fetchPublic } from '../net/public-only.ts'
import { SECOND_MS } from '../text/dates.ts'
import { computer } from '../text/system.ts'
import { domainOf, GMAIL_DOMAINS, isAddress, PERSONAL_MICROSOFT_DOMAINS } from '../text/addresses.ts'
import { t } from '../text/words.ts'
import { loginOf } from './names.ts'
import type { Discovery, HostService, NewAccount, Server } from '../api/accounts.ts'
import { phrase } from '../text/i18n.ts'
import { HOSTS, type HostId } from './services.ts'

const GOOGLE: Discovery = { kind: 'google', imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } }
const MICROSOFT_WORK: Discovery = { kind: 'microsoft', imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } }
const MICROSOFT_PERSONAL: Discovery = { ...MICROSOFT_WORK, smtp: { host: 'smtp-mail.outlook.com', port: 587 } }

export const isPersonalMicrosoft = (email: string) => PERSONAL_MICROSOFT_DOMAINS.includes(domainOf(email))
export const microsoftServers = (email: string) => (isPersonalMicrosoft(email) ? MICROSOFT_PERSONAL : MICROSOFT_WORK)
export const googleServers = () => GOOGLE

export async function discover(email: string): Promise<Discovery> {
  const address = email.trim()
  const domain = isAddress(address) && domainOf(address)
  if (!domain) throw new Error(t('Enter your full email address.'))
  if (GMAIL_DOMAINS.includes(domain)) return GOOGLE
  if (PERSONAL_MICROSOFT_DOMAINS.includes(domain)) return MICROSOFT_PERSONAL
  const mx = (await resolveMx(domain).catch(() => [])).map((record) => record.exchange.toLowerCase())
  if (mx.some((host) => host.endsWith('google.com') || host.endsWith('googlemail.com'))) return GOOGLE
  if (mx.some((host) => host.endsWith('.protection.outlook.com'))) return MICROSOFT_WORK
  const mxDomain = siteOf(mx[0])
  const known = (await providerServers(domain)) ?? (mxDomain ? await providerServers(mxDomain) : null)
  const exchange = known ? null : await exchangeHost(address, domain)
  if (exchange === MICROSOFT_WORK.imap.host) return MICROSOFT_WORK
  const imap = known?.imap ?? { host: exchange ?? `imap.${domain}`, port: 993 }
  const note = appPasswordNote(imap.host)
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
  const pick = (servers: any, type: string) => {
    const server = [servers].flat().find((candidate) => candidate?.['@_type'] === type && candidate.socketType !== 'plain')
    return server && { host: server.hostname, port: Number(server.port) }
  }
  const imap = pick(provider?.incomingServer, 'imap')
  const smtp = pick(provider?.outgoingServer, 'smtp')
  return imap && smtp ? { imap, smtp } : null
}

async function exchangeHost(address: string, domain: string): Promise<string | null> {
  const [record] = await resolveSrv(`_autodiscover._tcp.${domain}`).catch(() => [])
  if (!record) return null
  const url = `https://${record.name}:${record.port}/autodiscover/autodiscover.json/v1.0/${encodeURIComponent(address)}?Protocol=EWS`
  // Hosts without Exchange, such as cPanel's, publish this record too and answer with a web page.
  const answer: any = await followed(url, 5, (hop) => fetchPublic(hop, { signal: AbortSignal.timeout(10 * SECOND_MS) }))
    .then((reached) => reached?.res.json())
    .catch(() => null)
  return hostIn(answer?.Url)
}

const NOTES: Record<HostId, string> = {
  icloud: phrase('To use iCloud with Dispatch, make an app-specific password in your Apple Account, under Sign-In and Security → App-Specific Passwords.'),
  yahoo: phrase('To use Yahoo with Dispatch, make an app password in your Yahoo account’s security settings.'),
  aol: phrase('To use AOL with Dispatch, make an app password in your AOL account’s security settings.'),
  fastmail: phrase('To use Fastmail with Dispatch, make an app password in Fastmail’s settings, under Privacy & Security.'),
  gmx: phrase('Make sure that IMAP is turned on in GMX’s mail settings, under POP3 & IMAP.'),
  webde: phrase('Make sure that IMAP is turned on in WEB.DE’s mail settings, under POP3/IMAP.'),
}

const hostIdOf = (host: string | undefined) => (Object.keys(HOSTS) as HostId[]).find((id) => HOSTS[id].imap.includes(host?.trim().toLowerCase() ?? ''))

export function serviceOf(host: string | undefined): HostService | null {
  const id = hostIdOf(host)
  return id ? { id, name: HOSTS[id].name } : null
}

export function appPasswordNote(host: string | undefined) {
  const id = hostIdOf(host)
  if (!id || !HOSTS[id].appPassword) return null
  const { url } = HOSTS[id]
  return { note: t(NOTES[id]), ...(url && { url }) }
}

export function loginError(error: { code?: string; message?: string; authenticationFailed?: boolean }, account: Pick<NewAccount, 'email' | 'username' | 'imap' | 'smtp'>, which: 'imap' | 'smtp') {
  const { host, port } = account[which]
  const name = which === 'imap' ? 'IMAP' : 'SMTP'
  const errorText = `${error.code ?? ''} ${error.message ?? ''}`
  const words = (text: string, servers = false) => Object.assign(new Error(computer(text)), { servers })
  if (error.authenticationFailed || error.code === 'EAUTH') {
    const id = hostIdOf(account.imap.host)
    const hint = id ? t(NOTES[id]) : t('Check it and the username under Server settings. Some hosts need an app password.')
    return words(t('{host} did not accept the password for {user}. {hint}', { host, user: loginOf(account), hint }))
  }
  if (/ENOTFOUND|EAI_AGAIN|EDNS/.test(errorText)) return words(t('There is no {name} server {host}, or this Mac is offline. Check its name under Server settings.', { name, host }), true)
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/.test(errorText))
    return words(t('{host}’s certificate isn’t trusted. Check the {name} server’s name under Server settings.', { host, name }), true)
  if (/SSL|TLS|wrong version number/i.test(errorText))
    return words(
      name === 'IMAP'
        ? t('{host} did not start a secure connection on port {port}. IMAP usually uses 993; check the port under Server settings.', { host, port })
        : t('{host} did not start a secure connection on port {port}. SMTP usually uses 465 or 587; check the port under Server settings.', { host, port }),
      true,
    )
  if (unreachable(error))
    return words(t('{host} did not answer on port {port}. Check the {name} server and port under Server settings, or try again in a moment.', { host, port, name }), true)
  return words(error.message ? t('{host} refused the connection: {error}', { host, error: error.message }) : t('{host} refused the connection.', { host }), true)
}
