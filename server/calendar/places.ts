import { language } from '../text/words.ts'
import { SECOND_MS } from '../text/dates.ts'

const photon = () => process.env.DISPATCH_PHOTON || 'https://photon.komoot.io/api/'
const TIMEOUT = 5 * SECOND_MS

export function lineOf({ properties: props }: { properties: Record<string, string | undefined> }) {
  const street = [props.street, props.housenumber].filter(Boolean).join(' ')
  const parts = [props.name, street, props.city ?? props.town ?? props.village ?? props.county, props.country].filter(Boolean)
  return parts.filter((part, i) => parts.indexOf(part) === i).join(', ')
}

export async function places(text: string, limit = 6, fetcher = fetch): Promise<string[]> {
  const q = text.trim()
  if (q.length < 3) return []
  const url = `${photon()}?${new URLSearchParams({ q, limit: String(limit * 2), lang: language() })}`
  const res = await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT), headers: { accept: 'application/json' } })
  if (!res.ok) return []
  const { features = [] } = await res.json()
  return [...new Set<string>(features.map(lineOf).filter(Boolean))].slice(0, limit)
}

export function mapsLink(place: string, platform = process.platform) {
  const query = encodeURIComponent(place.trim())
  return platform === 'darwin' ? `maps://?q=${query}` : `https://www.google.com/maps/search/?api=1&query=${query}`
}
