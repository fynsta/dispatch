import { useState, type CSSProperties } from 'react'
import { displayName, pictureUrl, type Person } from '../api'

/** A hue of its own for a person or a domain, from its address or name, mixed so addresses that end alike (`@test.local`) still differ. */
export const hueFor = (text: string) => {
  let h = 0x811c9dc5
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  return ((h ^ (h >>> 12)) >>> 0) % 360
}

/** Up to two initials: of a name's words, or of the parts of an address's name, as jane.doe@ is JD. */
export const initialsOf = (name: string) =>
  (name.includes('@') ? name.split('@')[0].split(/[._-]+/) : name.split(/\s+/))
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase()

// Addresses the server had no picture for, and when: most people have none, and every list that shows them would ask again.
const noPicture = new Map<string, number>()
const NO_PICTURE_FOR = 10 * 60_000
/** Asks for every picture again, as after signing in lets the server know more. */
export const forgetMissingPictures = () => noPicture.clear()

/** The person's initials on their colour, covered by their picture once it has loaded, if they have one. */
export function Avatar({ person, small, large }: { person: Person; small?: boolean; large?: boolean }) {
  const name = displayName(person)
  const initials = initialsOf(name)
  const hue = hueFor(person.address ?? name)
  const address = person.address
  const picture = address && Date.now() - (noPicture.get(address) ?? -Infinity) > NO_PICTURE_FOR && pictureUrl(address)
  const [loaded, setLoaded] = useState<string>()
  return (
    <span className={`avatar${small ? ' small' : ''}${large ? ' large' : ''}`} style={{ '--hue': hue } as CSSProperties}>
      {initials}
      {picture && <img src={picture} alt="" className={loaded === picture ? 'loaded' : undefined} onLoad={() => setLoaded(picture)} onError={() => address && noPicture.set(address, Date.now())} />}
    </span>
  )
}
