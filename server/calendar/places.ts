import { language } from '../words.ts'

// Photon, built on OpenStreetMap for search-as-you-type; it asks for no key. A demo's stand-in is at DISPATCH_PHOTON
// (scripts/demo/photon.mjs).
const photon = () => process.env.DISPATCH_PHOTON || 'https://photon.komoot.io/api/'
const TIMEOUT = 5_000

/**
 * A place as one line: its name, then street and number, then town, without a part twice.
 * @param feature A GeoJSON feature of Photon's.
 */
export function lineOf({ properties: p }: { properties: Record<string, string | undefined> }) {
  const street = [p.street, p.housenumber].filter(Boolean).join(' ')
  const parts = [p.name, street, p.city ?? p.town ?? p.village ?? p.county, p.country].filter(Boolean)
  return parts.filter((part, i) => parts.indexOf(part) === i).join(', ')
}

/**
 * The places that `text` starts to name, as lines, at most `limit`, in the language spoken (Photon knows English and German).
 */
export async function places(text: string, limit = 6, fetcher = fetch): Promise<string[]> {
  const q = text.trim()
  if (q.length < 3) return []
  const url = `${photon()}?${new URLSearchParams({ q, limit: String(limit * 2), lang: language() })}`
  const res = await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT), headers: { accept: 'application/json' } })
  if (!res.ok) return []
  const { features = [] } = await res.json()
  return [...new Set<string>(features.map(lineOf).filter(Boolean))].slice(0, limit)
}
