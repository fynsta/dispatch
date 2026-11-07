import { language } from '../text/words.ts'

// Photon (OpenStreetMap geocoder for search-as-you-type, no API key). Demos point DISPATCH_PHOTON at a stand-in
// (scripts/demo/photon.mjs).
const photon = () => process.env.DISPATCH_PHOTON || 'https://photon.komoot.io/api/'
const TIMEOUT = 5_000

/** One-line address of a Photon GeoJSON feature: name, street and number, town, country, without repeated parts. */
export function lineOf({ properties: props }: { properties: Record<string, string | undefined> }) {
  const street = [props.street, props.housenumber].filter(Boolean).join(' ')
  const parts = [props.name, street, props.city ?? props.town ?? props.village ?? props.county, props.country].filter(Boolean)
  return parts.filter((part, i) => parts.indexOf(part) === i).join(', ')
}

/** Up to `limit` place lines matching the start of `text`, in the app's language (Photon knows English and German). */
export async function places(text: string, limit = 6, fetcher = fetch): Promise<string[]> {
  const q = text.trim()
  if (q.length < 3) return []
  const url = `${photon()}?${new URLSearchParams({ q, limit: String(limit * 2), lang: language() })}`
  const res = await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT), headers: { accept: 'application/json' } })
  if (!res.ok) return []
  const { features = [] } = await res.json()
  return [...new Set<string>(features.map(lineOf).filter(Boolean))].slice(0, limit)
}
