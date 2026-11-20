/** The server a URL is on, with its port when it has one, as to tell servers apart; `url` itself when it does not parse. */
export function hostOf(url: string | URL) {
  try {
    return new URL(url).host
  } catch {
    return String(url)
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

/** A URL's host as people name it, without www or a port; `url` itself when it does not parse. */
export function shownHost(url: string | URL) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return String(url)
  }
}
