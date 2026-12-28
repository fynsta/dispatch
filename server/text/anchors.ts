export const hrefOf = (anchor: Element) => (anchor.getAttribute('href') ?? anchor.getAttribute('xlink:href'))?.trim()

export const NOWHERE = new URL('http://nowhere.invalid/')

export function addressOf(anchor: Element) {
  const href = hrefOf(anchor)
  const url = href !== undefined && URL.canParse(href, NOWHERE) ? new URL(href, NOWHERE) : null
  return url && url.hostname !== NOWHERE.hostname ? url.href : null
}
