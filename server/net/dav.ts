import { XMLParser } from 'fast-xml-parser'
import { t } from '../text/words.ts'
import { hostOf, siteOf, typedUrl } from './hosts.ts'
import { AGENT } from './http.ts'
import { fetchFrom, retryAfter } from './reach.ts'
import { refusal } from '../refusal.ts'
import { escapeHtml as escape } from '../text/escape.ts'
import { phrase } from '../text/i18n.ts'
import { domainOf } from '../text/addresses.ts'

export const EVENT_CHANGED = phrase('The event was changed elsewhere meanwhile. Try again once it has been fetched.')

export const staleEvent = (error: unknown) => ((error as { status?: number }).status === 412 ? refusal(412, t(EVENT_CHANGED)) : error)

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  isArray: (name) => ['response', 'propstat', 'href', 'comp', 'privilege'].includes(name),
})

export type Props = Record<string, any>


export function sameSite(base: string | URL, url: string | URL) {
  let baseUrl: URL
  let target: URL
  try {
    baseUrl = new URL(base)
    target = new URL(url)
  } catch {
    return false
  }
  if (baseUrl.origin === target.origin) return true
  if (baseUrl.protocol !== 'https:' || target.protocol !== 'https:') return false
  const site = siteOf(baseUrl.hostname)
  return Boolean(site) && site === siteOf(target.hostname)
}

export type RequestOptions = { method?: string; depth?: number; body?: string; headers?: Record<string, string> }

export async function request({ user, password, what, whose = 'the', thing = 'It', site }: { user: string; password: string; what?: string; whose?: string; thing?: string; site?: string }, url: string, { method = 'PROPFIND', depth, body, headers }: RequestOptions = {}) {
  if (site && !sameSite(site, url)) throw new Error(t('{host} is not on the same site as the server this sign-in is for, so Dispatch did not send the password there.', { host: hostOf(url) }))
  const res = await fetchFrom(hostOf(url), url, {
    method,
    headers: {
      authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`,
      'user-agent': AGENT,
      ...(body && { 'content-type': 'application/xml; charset=utf-8' }),
      ...(depth != null && { depth: String(depth) }),
      ...headers,
    },
    body,
    redirect: 'follow',
  })
  if (res.status === 401) {
    const host = hostOf(url)
    const message =
      whose === 'the account’s'
        ? what === 'contacts'
          ? t('{host} did not accept the account’s password for its contacts.', { host })
          : t('{host} did not accept the account’s password for its calendars.', { host })
        : what === 'contacts'
          ? t('{host} did not accept the password for its contacts.', { host })
          : t('{host} did not accept the password.', { host })
    throw refusal(401, message)
  }
  if (res.status === 412) {
    const message = thing === 'The event' ? t(EVENT_CHANGED) : t('It was changed elsewhere meanwhile. Try again once it has been fetched.')
    throw refusal(412, message)
  }
  const gone = method === 'DELETE' && (res.status === 404 || res.status === 410)
  if (!res.ok && !gone) throw refusal(res.status, t('{host} answered {status}.', { host: hostOf(url), status: `${res.status}${res.statusText ? ` ${res.statusText}` : ''}` }), { wait: retryAfter(res.headers) })
  return { url: res.url || url, text: await res.text(), headers: res.headers }
}

export function responses(text: string, what = 'calendar'): { href: string; status: string | null; props: Props }[] & { syncToken: string | null } {
  const read = parser.parse(text)?.multistatus
  if (!read) throw new Error(what === 'contacts' ? t('The server answered with something that is not a contacts listing.') : t('The server answered with something that is not a calendar listing.'))
  const list = (read.response ?? []).map((r: Props) => {
    const ok = (r.propstat ?? []).filter((p: Props) => /\s200\s/.test(p.status ?? ''))
    return { href: textOf([r.href].flat()[0]), status: r.status ?? null, props: Object.assign({}, ...ok.map((p: Props) => p.prop ?? {})) as Props }
  })
  return Object.assign(list, { syncToken: textOf(read['sync-token']) || null })
}

const PAGES = 100
const said = (r: { status: string | null }, code: string) => new RegExp(`\\s${code}\\s`).test(r.status ?? '')

type Listed = ReturnType<typeof responses>[number]

export async function syncCollection(
  remote: string,
  token: string | null,
  { what, report, take }: { what: 'calendar' | 'contacts'; report: (body: string) => Promise<{ text: string; url: string }>; take: (page: { gone: Listed[]; present: Listed[]; url: string }) => Promise<void> },
) {
  let cursor = token
  for (let page = 0; ; page++) {
    const { text, url } = await report(xml(`<d:sync-collection xmlns:d="DAV:"><d:sync-token>${escape(cursor ?? '')}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`))
    const listed = responses(text, what)
    await take({ gone: listed.filter((r) => said(r, '404')), present: listed.filter((r) => !said(r, '404') && !said(r, '507')), url })
    cursor = listed.syncToken
    if (!listed.some((r) => said(r, '507'))) return cursor
    if (!cursor || page + 1 >= PAGES)
      throw new Error(what === 'contacts' ? t('{host} did not give all of the address book’s contacts.', { host: hostOf(remote) }) : t('{host} did not give all of the calendar’s events.', { host: hostOf(remote) }))
  }
}

export async function syncedOrByEtags<T>(cursor: string | null, bySync: (token: string | null) => Promise<T>, byEtags: () => Promise<T>): Promise<T> {
  if (cursor === 'etags') return byEtags()
  try {
    return await bySync(cursor)
  } catch (error) {
    const { status } = error as { status?: number }
    if (cursor && status && [403, 409].includes(status)) return bySync(null).catch(byEtags)
    if (status && status !== 401) return byEtags()
    throw error
  }
}

type Ask = (options: RequestOptions) => Promise<{ text: string; url: string }>

export const isResource = (r: { href: string; props: Props }) => !r.href.endsWith('/') && !(r.props.resourcetype && 'collection' in Object(r.props.resourcetype))

export async function etagsOf(ask: Ask, what: 'calendar' | 'contacts') {
  const { text, url } = await ask({ depth: 1, body: xml('<d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:resourcetype/></d:prop></d:propfind>') })
  return { url, listed: responses(text, what).filter(isResource).map((r) => ({ href: r.href, etag: textOf(r.props.getetag) || null })) }
}

const MULTIGET = {
  calendar: { report: 'calendar-multiget', data: 'calendar-data', namespace: 'urn:ietf:params:xml:ns:caldav' },
  contacts: { report: 'addressbook-multiget', data: 'address-data', namespace: 'urn:ietf:params:xml:ns:carddav' },
}
const BATCH = 50

export async function multiget(ask: Ask, remote: string, hrefs: string[], what: 'calendar' | 'contacts') {
  const { report, data, namespace } = MULTIGET[what]
  const found: { href: string; url: string; etag: string | null; data: string }[] = []
  for (let i = 0; i < hrefs.length; i += BATCH) {
    const asked = hrefs.slice(i, i + BATCH).map((h) => `<d:href>${escape(h)}</d:href>`).join('')
    const { text, url } = await ask({ method: 'REPORT', depth: 1, body: xml(`<c:${report} xmlns:d="DAV:" xmlns:c="${namespace}"><d:prop><d:getetag/><c:${data}/></d:prop>${asked}</c:${report}>`) })
    for (const r of responses(text, what)) {
      const status = r.status?.match(/\s(\d{3})\s/)?.[1]
      if (status === '404') continue
      if (status && !status.startsWith('2')) {
        const vars = { host: hostOf(remote), status: (r.status ?? '').replace(/^HTTP\/[\d.]+\s/, '') }
        throw new Error(what === 'contacts' ? t('{host} could not give one of the address book’s contacts: {status}', vars) : t('{host} could not give one of the calendar’s events: {status}', vars))
      }
      found.push({ href: r.href, url, etag: textOf(r.props.getetag) || null, data: textOf(r.props[data]) })
    }
  }
  return found
}

export const hrefIn = (remote: string, file: string) => new URL(file, remote.endsWith('/') ? remote : `${remote}/`).href

export const textOf = (value: any): string => String((value && typeof value === 'object' ? value['#text'] : value) ?? '')
export const xml = (body: string) => `<?xml version="1.0" encoding="utf-8"?>\n${body}`
export const hrefOf = (value: any): string | null => (typeof value === 'object' ? [value?.href].flat()[0] : value) ?? null
export const absolute = (href: string, base: string | URL) => new URL(href, base).href
const privilegesOf = (props: Props): string[] => (props['current-user-privilege-set']?.privilege ?? []).flatMap((p: unknown) => Object.keys(Object(p)))
export const writable = (props: Props) => {
  const privileges = privilegesOf(props)
  return !privileges.length || privileges.some((p) => ['write', 'write-content', 'bind', 'all'].includes(p))
}

export function collectionName(props: Props, href: string, base: string | URL) {
  const path = decodeURIComponent(new URL(href, base).pathname).replace(/^\/|\/$/g, '')
  const named = textOf(props.displayname).trim()
  return named && named !== path ? named : (path.split('/').pop() as string)
}

const SERVICES = {
  caldav: {
    namespace: 'urn:ietf:params:xml:ns:caldav',
    home: 'calendar-home-set',
    listing: 'calendar',
    elsewhere: phrase('{host} names a calendar server on another site, so Dispatch did not go there.'),
    none: phrase('{host} keeps no calendars for this account.'),
    empty: phrase('{host} has no calendars for this account.'),
    unknown: phrase('There is no calendar server for this account.'),
  },
  carddav: {
    namespace: 'urn:ietf:params:xml:ns:carddav',
    home: 'addressbook-home-set',
    listing: 'contacts',
    elsewhere: phrase('{host} names a contacts server on another site, so Dispatch did not go there.'),
    none: phrase('{host} keeps no contacts for this sign-in.'),
    empty: phrase('{host} has no address books for this sign-in.'),
    unknown: phrase('Give the address of the contacts server: Dispatch can’t tell it from that username.'),
  },
}
export type Service = keyof typeof SERVICES

const PROVIDERS: ({ mail: RegExp } & Record<Service, string>)[] = [
  { mail: /(^|\.)mail\.me\.com$|(^|\.)(icloud|me|mac)\.com$/i, caldav: 'https://caldav.icloud.com/', carddav: 'https://contacts.icloud.com/' },
  { mail: /(^|\.)fastmail\.(com|fm)$/i, caldav: 'https://caldav.fastmail.com/dav/', carddav: 'https://carddav.fastmail.com/dav/' },
  { mail: /(^|\.)mailbox\.org$/i, caldav: 'https://dav.mailbox.org/caldav/', carddav: 'https://dav.mailbox.org/carddav/' },
  { mail: /(^|\.)posteo\.(de|net)$/i, caldav: 'https://posteo.de:8443/', carddav: 'https://posteo.de:8843/' },
]

export function candidates(service: Service, email: string | null | undefined, given?: string | null, host?: string | null) {
  if (given) return [typedUrl(given)]
  const domain = email?.includes('@') && domainOf(email)
  if (!domain) return []
  const hosts = [host, domain].filter((h): h is string => Boolean(h))
  const known = PROVIDERS.find((p) => hosts.some((h) => p.mail.test(h)))
  const ownDomain = !host || siteOf(host) === siteOf(domain)
  return [...new Set([...(known ? [known[service]] : []), ...(ownDomain ? [`https://${domain}/.well-known/${service}`] : []), ...(host ? [`https://${host}/.well-known/${service}`] : [])])]
}

export type Asking = (url: string, options: RequestOptions & { site: string }) => Promise<{ url: string; text: string }>

async function homeAt(service: Service, ask: Asking, url: string): Promise<string> {
  const { namespace, home: property, listing, elsewhere, none } = SERVICES[service]
  const body = (props: string) => xml(`<d:propfind xmlns:d="DAV:" xmlns:c="${namespace}"><d:prop>${props}</d:prop></d:propfind>`)
  const within = (address: string) => (sameSite(url, address) ? address : Promise.reject(new Error(t(elsewhere, { host: hostOf(url) }))))
  const first = await ask(url, { site: url, depth: 0, body: body(`<d:current-user-principal/><c:${property}/>`) })
  const [here] = responses(first.text, listing)
  const home = hrefOf(here?.props[property])
  if (home) return within(absolute(home, first.url))
  const principal = hrefOf(here?.props['current-user-principal'])
  if (!principal) throw new Error(t(none, { host: hostOf(url) }))
  const second = await ask(absolute(principal, first.url), { site: url, depth: 0, body: body(`<c:${property}/>`) })
  const found = hrefOf(responses(second.text, listing)[0]?.props[property])
  if (!found) throw new Error(t(none, { host: hostOf(url) }))
  return within(absolute(found, second.url))
}

export async function discover(service: Service, { email, given, host, ask, holds }: { email: string | null | undefined; given?: string | null; host?: string | null; ask: Asking; holds: (home: string) => Promise<boolean> }) {
  const { empty, unknown } = SERVICES[service]
  let failure: unknown
  for (const url of candidates(service, email, given, host)) {
    try {
      const home = await homeAt(service, ask, url)
      if (await holds(home)) return home
      failure ??= new Error(t(empty, { host: hostOf(url) }))
    } catch (error) {
      if ((error as { status?: number }).status === 401) throw error
      failure ??= error
    }
  }
  throw failure ?? new Error(t(unknown))
}
