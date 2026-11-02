/** A link that searches `place` as typed: Apple Maps on macOS, Google Maps elsewhere. */
export function mapsLink(place: string, platform = process.platform) {
  const query = encodeURIComponent(place.trim())
  return platform === 'darwin' ? `maps://?q=${query}` : `https://www.google.com/maps/search/?api=1&query=${query}`
}
