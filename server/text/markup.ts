import { decodeEntities, parseHtml } from './html.ts'
import { isDayOf } from './dates.ts'

export type Item = Record<string, any>

export function itemsOf(html: string, type: string) {
  const isType = new RegExp(`^(?:https?:\\/\\/)?(?:schema\\.org\\/)?${type}$`, 'i')
  const document = parseHtml(html)
  const found: Item[] = []
  const visit = (item: any) => {
    if (Array.isArray(item)) return item.forEach(visit)
    if (!item || typeof item !== 'object') return
    if ([item['@type']].flat().some((t) => isType.test(String(t)))) found.push(item)
    else for (const value of Object.values(item)) if (value && typeof value === 'object') visit(value)
  }
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    const text = script.textContent
    // Booking.com's JSON-LD has raw line breaks inside strings, which JSON forbids; Airbnb's is HTML-escaped.
    for (const json of [text, text.replace(/[\u0000-\u001f]+/g, ' '), decodeEntities(text).replace(/[\u0000-\u001f]+/g, ' ')]) {
      try {
        visit(JSON.parse(json))
        break
      } catch {
      }
    }
  }
  for (const element of document.querySelectorAll('[itemscope]')) {
    if (element.parentElement?.closest('[itemscope]')) continue
    visit(itemOf(element))
  }
  return found
}

export const first = (value: any) => (Array.isArray(value) ? value[0] : value)

export const itemName = (thing: any) => (thing && typeof thing === 'object' ? first(thing.name) : thing)

export const referenceOf = (item: Item) => first(item.reservationNumber) || first(item.reservationId)

export function wall(value: unknown): string | null {
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/)
  if (!match) return null
  const [, y, mo, d, h, mi] = match
  if (!isDayOf(+y, +mo, +d)) return null
  if (h == null) return `${y}-${mo}-${d}`
  return +h < 24 && +mi < 60 ? `${y}-${mo}-${d}T${h}:${mi}` : null
}

export function addressOf(address: any) {
  if (!address || typeof address !== 'object') return address
  const [street, city, region, code, country] = [
    'streetAddress',
    'addressLocality',
    'addressRegion',
    'postalCode',
    'addressCountry',
  ].map((k) => first(address[k]))
  const place = region
    ? [city, [region, code].filter(Boolean).join(' ')].filter(Boolean).join(', ')
    : [code, city].filter(Boolean).join(' ')
  return [street, place, typeof country === 'object' ? first(country?.name) : country].filter(Boolean).join(', ')
}

function itemOf(element: Element): Item {
  const item: Item = { '@type': (element.getAttribute('itemtype') ?? '').trim() }
  const walk = (parent: Element) => {
    for (const child of parent.children) {
      const name = child.getAttribute('itemprop')
      if (name) {
        const value = child.hasAttribute('itemscope') ? itemOf(child) : (child.getAttribute('content') ?? child.getAttribute('datetime') ?? child.getAttribute('href') ?? child.textContent.trim())
        item[name] = item[name] === undefined ? value : [item[name], value].flat()
      }
      if (!child.hasAttribute('itemscope')) walk(child)
    }
  }
  walk(element)
  return item
}
