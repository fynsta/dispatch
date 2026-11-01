import { parseHTML } from 'linkedom'

/*
 * The schema.org items senders hide in their HTML for Gmail to read, as JSON-LD or as microdata: a FlightReservation
 * (flights.js), a LodgingReservation (hotels.js), a TrainReservation (trains.js), a table, a ticket or an
 * appointment (reservations.js). Microdata is given as JSON-LD would give it, so that both read alike.
 */

/** A schema.org item as the sender wrote it, its properties by name.
 */
export type Item = Record<string, any>

/**
 * The items of a type `type` matches ('FlightReservation', with or without 'schema.org/' before it) in `html`.
 */
export function itemsOf(html: string, type: string) {
  const is = new RegExp(`^(?:https?:\\/\\/)?(?:schema\\.org\\/)?${type}$`, 'i')
  const { document } = parseHTML(html)
  const found: Item[] = []
  const visit = (item: any) => {
    if (Array.isArray(item)) return item.forEach(visit)
    if (!item || typeof item !== 'object') return
    if ([item['@type']].flat().some((t) => is.test(String(t)))) found.push(item)
    else for (const value of Object.values(item)) if (value && typeof value === 'object') visit(value)
  }
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    // Booking.com's has line breaks inside its strings, which JSON doesn't allow; Airbnb's is escaped as HTML ("&quot;").
    const text = script.textContent
    const unescaped = text.replace(/&(quot|amp|lt|gt|apos|#39);/g, (_, e: 'quot' | 'amp' | 'lt' | 'gt' | 'apos' | '#39') => ({ quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", '#39': "'" })[e])
    for (const json of [text, text.replace(/[\u0000-\u001f]+/g, ' '), unescaped.replace(/[\u0000-\u001f]+/g, ' ')]) {
      try {
        visit(JSON.parse(json))
        break
      } catch {
        // Markup that isn't JSON says nothing.
      }
    }
  }
  for (const element of document.querySelectorAll('[itemscope]')) {
    if (element.parentElement?.closest('[itemscope]')) continue
    visit(itemOf(element))
  }
  return found
}

/** A property's value, the first where it has several. */
export const first = (value: any) => (Array.isArray(value) ? value[0] : value)

/**
 * A time as the clock where it happens gives it, '2026-04-03T10:40', or its day alone, '2026-04-03'; null for one that is
 * no date. An offset after it is dropped, as the clock it gives is that place's already.
 */
export function wall(value: unknown): string | null {
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/)
  if (!m) return null
  const [, y, mo, d, h, mi] = m
  const day = new Date(Date.UTC(+y, +mo - 1, +d))
  if (day.getUTCMonth() !== +mo - 1 || day.getUTCDate() !== +d) return null
  if (h == null) return `${y}-${mo}-${d}`
  return +h < 24 && +mi < 60 ? `${y}-${mo}-${d}T${h}:${mi}` : null
}

/**
 * A PostalAddress in one line, as a letter would give it: "Los Angeles, CA 90301" where it has a region, else
 * "8001 Zürich". The address as given where it is a line already.
 */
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

/**
 * A microdata item as JSON-LD would give it: its type, and each property within it but not within an item inside it, as
 * the item, or the value its element gives (content, datetime, href, or its text).
 */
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
