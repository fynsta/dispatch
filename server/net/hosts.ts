import { getDomain } from 'tldts'
import { addressKey, domainOf, isFreeMail } from '../text/addresses.ts'

export function hostOf(url: string | URL) {
  try {
    return new URL(url).host
  } catch {
    return String(url)
  }
}

export function hostIn(url: string | URL) {
  try {
    return new URL(url).hostname.replace(/^\[|\]$/g, '')
  } catch {
    return null
  }
}

export function webUrl(value: unknown, base?: string) {
  try {
    const url = new URL(String(value ?? '').trim(), base)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

export function asciiHost(host: string | null | undefined) {
  try {
    return new URL(`http://${(host ?? '').replace(/\.$/, '')}`).hostname
  } catch {
    return ''
  }
}

export const asciiDomainOf = (address: string) => asciiHost(domainOf(address)) || domainOf(address)

export const SHARED_PORTALS = ['admin.ch', 'gv.at', 'gov.uk']

export const siteOf = (host: string | null | undefined) => {
  const ascii = asciiHost(host)
  return ascii ? (getDomain(ascii, { allowPrivateDomains: true }) ?? ascii) : ''
}

export function organisationOf(address: string): string {
  const domain = domainOf(address)
  return domain && !isFreeMail(domain) ? siteOf(domain) : ''
}

export function inOrganisationOf(addresses: Iterable<string>): (address: string) => boolean {
  const own = new Set([...addresses].map(addressKey))
  const organisations = new Set([...own].map(organisationOf).filter(Boolean))
  return (address) => own.has(addressKey(address)) || organisations.has(organisationOf(address))
}

export function typedUrl(typed: string) {
  const text = typed.trim()
  return !text || /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`
}

export function typedWebAddresses(typed: string) {
  const text = typed.trim().replace(/^feed:(?=https?:\/\/)/i, '').replace(/^(?:feed|webcals?):(?:\/\/)?/i, 'https://')
  const schemed = typedUrl(text) === text
  let urls
  try {
    urls = schemed ? [new URL(text)] : [new URL(`https://${text}`), new URL(`http://${text}`)]
  } catch {
    return null
  }
  if (urls.some((url) => url.protocol !== 'http:' && url.protocol !== 'https:')) return null
  if (!schemed && !urls[0].hostname.includes('.') && urls[0].hostname !== 'localhost') return null
  return urls.map((url) => url.href)
}

export const shownAddress = (url: string) => url.replace(/^[a-z][a-z\d+.-]*:\/\/(?:www\.)?/i, '').replace(/\/$/, '')

export function decodedUri(text: string) {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

export function shownHost(url: string | URL) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return String(url)
  }
}
