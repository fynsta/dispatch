import { useReducer, type CSSProperties } from 'react'
import { hueFor, initialsOf } from '../../../server/colors.ts'
import { pictureUrl } from '../api'
import { displayName } from '../../../server/text/addresses.ts'
import { FeedIcon } from './FeedIcon'
import type { Person } from '../../../server/api/person.ts'
import { MINUTE_MS } from '../../../server/text/dates.ts'

const noPicture = new Map<string, number>()
const NO_PICTURE_FOR = 10 * MINUTE_MS
export const forgetMissingPictures = () => noPicture.clear()
const loadedPictures = new Set<string>()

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

export function SenderAvatar({ person, feed, icon, small }: { person: Person; feed?: string; icon?: string | null; small?: boolean }) {
  if (!feed || !icon) return <Avatar person={person} small={small} />
  return (
    <span className={`avatar feed-avatar${small ? ' small' : ''}`}>
      <FeedIcon id={feed} icon={icon} size={small ? 20 : 24} />
    </span>
  )
}
