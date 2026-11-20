import { useReducer, type CSSProperties } from 'react'
import { hueFor, initialsOf } from '../../../server/colors.ts'
import { pictureUrl } from '../api'
import { displayName } from '../../../server/text/addresses.ts'
import { FeedIcon } from './FeedIcon'
import type { Person } from '../../../server/api/mail.js'

// Address -> time the server had no picture for it. Most people have none, and every list would ask again.
const noPicture = new Map<string, number>()
const NO_PICTURE_FOR = 10 * 60_000
/** Retries every missing picture, e.g. after signing in gives the server more to look through. */
export const forgetMissingPictures = () => noPicture.clear()
const loadedPictures = new Set<string>()

/** Initials on the person's color, covered by their picture once it has loaded. */
export function Avatar({ person, small, large }: { person: Person; small?: boolean; large?: boolean }) {
  const name = displayName(person)
  const initials = initialsOf(name)
  const hue = hueFor(person.address ?? name)
  const address = person.address
  const picture = address && Date.now() - (noPicture.get(address) ?? -Infinity) > NO_PICTURE_FOR && pictureUrl(address)
  const [, settled] = useReducer((n: number) => n + 1, 0)
  return (
    <span className={`avatar${small ? ' small' : ''}${large ? ' large' : ''}`} style={{ '--hue': hue } as CSSProperties}>
      {initials}
      {picture && <img src={picture} alt="" className={loadedPictures.has(picture) ? 'loaded' : undefined} onLoad={() => (loadedPictures.add(picture), settled())} onError={() => (loadedPictures.delete(picture), noPicture.set(address, Date.now()), settled())} />}
    </span>
  )
}

/** Who a message is from: a feed item's site icon where its feed has one, else the sender's avatar. */
export function SenderAvatar({ person, feed, icon, small }: { person: Person; feed?: string; icon?: string | null; small?: boolean }) {
  if (!feed || !icon) return <Avatar person={person} small={small} />
  return (
    <span className={`avatar feed-avatar${small ? ' small' : ''}`}>
      <FeedIcon id={feed} icon={icon} size={small ? 20 : 24} />
    </span>
  )
}
