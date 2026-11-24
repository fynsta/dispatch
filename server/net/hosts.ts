import { getDomain } from 'tldts'
import { domainOf, isFreeMail } from '../text/addresses.ts'

/** The server a URL is on, with its port when it has one, as to tell servers apart; `url` itself when it does not parse. */
export function hostOf(url: string | URL) {
  try {
    return new URL(url).host
  } catch {
    return String(url)
  }
}

/** A URL's host without IPv6's brackets; null when it isn't a URL. */
export function hostIn(url: string | URL) {
  try {
    return new URL(url).hostname.replace(/^\[|\]$/g, '')
  } catch {
    return null
  }
}

/** `value` as a web address (http or https), made absolute against `base`; null for anything else. */
export function webUrl(value: unknown, base?: string) {
  try {
    const url = new URL(String(value ?? '').trim(), base)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

/** A host in lower case and ASCII (Punycode), without a trailing dot; '' when it isn't one. */
export function asciiHost(host: string | null | undefined) {
  try {
    return new URL(`http://${(host ?? '').replace(/\.$/, '')}`).hostname
  } catch {
    return ''
  }
}

/** Government portals whose root domain hosts distinct agencies, so it is no one agency's identity. */
export const SHARED_PORTALS = ['admin.ch', 'gv.at', 'gov.uk']

/** A host's registrable site, with tenants of shared hosts (blogspot.com) as sites of their own: mail.shop.co.uk → shop.co.uk. */
export const siteOf = (host: string | null | undefined) => {
  const ascii = asciiHost(host)
  return ascii ? (getDomain(ascii, { allowPrivateDomains: true }) ?? ascii) : ''
}

/**
 * The organisation an address (or a domain) is at: its registrable site, geo.uni-nord.ch and mail.firma.co.uk as uzh.ch and
 * firma.co.uk; '' at a consumer mail provider, which says nothing about where someone works. Kept here, not with the
 * addresses, so the `dispatch` command can read addresses without the list of sites.
 */
export function organisationOf(address: string): string {
  const domain = domainOf(address)
  return domain && !isFreeMail(domain) ? siteOf(domain) : ''
}

/** Typed text as an address: trimmed, with https:// when it names no scheme ("example.com", "localhost:4517"). */
export function typedUrl(typed: string) {
  const text = typed.trim()
  return !text || /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`
}

/**
 * The web addresses to try for an address typed to follow a calendar or a feed: webcal: and feed: read as https, and
 * one without a scheme tried with https:// and then http://. Null for no web address: another scheme, or a single word
 * typed without a scheme other than localhost.
 */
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

/** A URL as people write it: without its scheme, www and a trailing slash ("example.com/blog"). */
export const shownAddress = (url: string) => url.replace(/^[a-z][a-z\d+.-]*:\/\/(?:www\.)?/i, '').replace(/\/$/, '')

/** `text` with its % escapes decoded, kept as written where one is invalid; unlike form encoding, + stays a plus. */
export function decodedUri(text: string) {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** A URL's host as people name it, without www or a port; `url` itself when it does not parse. */
export function shownHost(url: string | URL) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return String(url)
  }
}
