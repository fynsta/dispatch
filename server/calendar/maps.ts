/**
 * Where a place is shown: in Maps on a Mac, on Google Maps elsewhere, which looks `place` up as typed.
 */
export function mapsLink(place: string, platform = process.platform) {
  const q = encodeURIComponent(place.trim())
  return platform === 'darwin' ? `maps://?q=${q}` : `https://www.google.com/maps/search/?api=1&query=${q}`
}
