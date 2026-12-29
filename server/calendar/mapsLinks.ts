const asked = (place: string) => encodeURIComponent(place.trim())

export const appleMaps = (place: string) => `maps://?q=${asked(place)}`

export const googleMaps = (place: string) => `https://www.google.com/maps/search/?api=1&query=${asked(place)}`
