/** The server a URL is on, with its port when it has one, as to tell servers apart; `url` itself when it does not parse. */
export function hostOf(url: string | URL) {
  try {
    return new URL(url).host
  } catch {
    return String(url)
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
