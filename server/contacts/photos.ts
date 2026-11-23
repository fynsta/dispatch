// Contacts' pictures as sources give them, and as queued writes keep them.
import { getImage } from '../net/http.ts'

/** A picture's bytes. */
export type PhotoData = { type: string; data: Buffer }
/** A picture as a source gives it: its bytes, or a link to them. */
export type Photo = PhotoData | { url: string }
/** A contact's picture as queued writes store it: bytes in base64. */
export type Picture = { type: string; data: string }

const LARGEST = 5_000_000

/** The picture a contact links to, from the public internet only, as a card's link may point anywhere; null when there is none there. */
export const photoAt = (url: string) => getImage(url, { largest: LARGEST })

export const asPicture = ({ type, data }: PhotoData): Picture => ({ type, data: data.toString('base64') })
