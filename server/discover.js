import { resolveMx } from 'node:dns/promises'
import { XMLParser } from 'fast-xml-parser'

const GOOGLE = { kind: 'google', imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } }
const MICROSOFT_WORK = { kind: 'microsoft', imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } }
const MICROSOFT_PERSONAL = { ...MICROSOFT_WORK, smtp: { host: 'smtp-mail.outlook.com', port: 587 } }
const MICROSOFT_PERSONAL_DOMAINS = ['outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'outlook.de', 'hotmail.de']

/** Whether `email` is a personal Microsoft account, Outlook.com's, which belongs to no organisation. */
export const isPersonalMicrosoft = (email) => MICROSOFT_PERSONAL_DOMAINS.includes(email.split('@')[1]?.toLowerCase())
export const microsoftServers = (email) => (isPersonalMicrosoft(email) ? MICROSOFT_PERSONAL : MICROSOFT_WORK)
export const googleServers = () => GOOGLE

/** How to sign in to `email`: Google or Microsoft by their domain or mail servers, otherwise a password and the host's servers. */
export async function discover(email) {
  const domain = email.trim().split('@')[1]?.toLowerCase()
  if (!domain) throw new Error('Enter your full email address.')
  if (['gmail.com', 'googlemail.com'].includes(domain)) return GOOGLE
  if (MICROSOFT_PERSONAL_DOMAINS.includes(domain)) return MICROSOFT_PERSONAL
  const mx = (await resolveMx(domain).catch(() => [])).map((r) => r.exchange.toLowerCase())
  if (mx.some((host) => host.endsWith('google.com') || host.endsWith('googlemail.com'))) return GOOGLE
  if (mx.some((host) => host.endsWith('.protection.outlook.com'))) return MICROSOFT_WORK
  // Thunderbird's provider database knows the servers of most hosts, by the address's domain or its mail server's.
  const mxDomain = mx[0]?.split('.').slice(-2).join('.')
  const known = (await providerServers(domain)) ?? (mxDomain && (await providerServers(mxDomain)))
  return {
    kind: 'password',
    imap: known?.imap ?? { host: `imap.${domain}`, port: 993 },
    smtp: known?.smtp ?? { host: `smtp.${domain}`, port: 465 },
    found: Boolean(known),
  }
}

async function providerServers(domain) {
  const response = await fetch(`https://autoconfig.thunderbird.net/v1.1/${domain}`).catch(() => null)
  if (!response?.ok) return null
  const provider = new XMLParser({ ignoreAttributes: false }).parse(await response.text())?.clientConfig?.emailProvider
  const pick = (servers, type) => {
    const server = [servers].flat().find((s) => s?.['@_type'] === type && s.socketType !== 'plain')
    return server && { host: server.hostname, port: Number(server.port) }
  }
  const imap = pick(provider?.incomingServer, 'imap')
  const smtp = pick(provider?.outgoingServer, 'smtp')
  return imap && smtp ? { imap, smtp } : null
}
