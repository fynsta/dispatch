export const hrefOf = (anchor: Element) => (anchor.getAttribute('href') ?? anchor.getAttribute('xlink:href'))?.trim()

export function addressOf(anchor: Element, base: string) {
  const href = hrefOf(anchor)
  return href !== undefined && URL.canParse(href, base) ? new URL(href, base).href : null
}
