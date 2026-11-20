import { parseHTML } from 'linkedom'

/*
 * Reads the schema.org items that senders embed in HTML for Gmail, as JSON-LD or microdata: ViewAction (actions.ts),
 * FlightReservation, LodgingReservation, TrainReservation, BusReservation, and table, ticket or appointment reservations (bookings/).
 * Microdata is converted to the JSON-LD shape so both read alike.
 */

/** A schema.org item as the sender wrote it, properties by name. */
export type Item = Record<string, any>

/** The items in `html` whose @type matches `type` ('FlightReservation', with or without a 'schema.org/' prefix). */
export function itemsOf(html: string, type: string) {
  const isType = new RegExp(`^(?:https?:\\/\\/)?(?:schema\\.org\\/)?${type}$`, 'i')
  const { document } = parseHTML(html)
  const found: Item[] = []
  const visit = (item: any) => {
    if (Array.isArray(item)) return item.forEach(visit)
    if (!item || typeof item !== 'object') return
    if ([item['@type']].flat().some((t) => isType.test(String(t)))) found.push(item)
    else for (const value of Object.values(item)) if (value && typeof value === 'object') visit(value)
  }
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    // Booking.com's JSON-LD has raw line breaks inside strings, which JSON forbids; Airbnb's is HTML-escaped ("&quot;").
    const text = script.textContent
    const unescaped = text.replace(/&(quot|amp|lt|gt|apos|#39);/g, (_, e: 'quot' | 'amp' | 'lt' | 'gt' | 'apos' | '#39') => ({ quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", '#39': "'" })[e])
    for (const json of [text, text.replace(/[\u0000-\u001f]+/g, ' '), unescaped.replace(/[\u0000-\u001f]+/g, ' ')]) {
      try {
        visit(JSON.parse(json))
        break
      } catch {
        // Not valid JSON in this form; try the next variant.
      }
    }
  }
  for (const element of document.querySelectorAll('[itemscope]')) {
    if (element.parentElement?.closest('[itemscope]')) continue
    visit(itemOf(element))
  }
  return found
}

/** A property's value; the first when it has several. */
export const first = (value: any) => (Array.isArray(value) ? value[0] : value)

/** The name of a thing (a place, a company, a team), which may be given as an item with a `name` or as the name alone. */
export const nameOf = (thing: any) => (thing && typeof thing === 'object' ? first(thing.name) : thing)

/** A reservation's booking reference. */
export const referenceOf = (item: Item) => first(item.reservationNumber) || first(item.reservationId)

/**
 * A time as the local clock where it happens, '2026-04-03T10:40', or a date alone, '2026-04-03'; null when it isn't a
 * date. A trailing UTC offset is dropped, because the clock reading is already that place's.
 */
export function wall(value: unknown): string | null {
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/)
  if (!match) return null
  const [, y, mo, d, h, mi] = match
  const day = new Date(Date.UTC(+y, +mo - 1, +d))
  if (day.getUTCMonth() !== +mo - 1 || day.getUTCDate() !== +d) return null
  if (h == null) return `${y}-${mo}-${d}`
  return +h < 24 && +mi < 60 ? `${y}-${mo}-${d}T${h}:${mi}` : null
}

/**
 * A PostalAddress as one line: "Los Angeles, CA 90301" when it has a region, else "8001 Zürich". Returned unchanged
 * when it is already a string.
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
 * A microdata item in JSON-LD form: its type and each of its own properties (not those of nested items), valued as a
 * nested item or as its element's content, datetime, href or text.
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
