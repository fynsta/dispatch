import { getImage } from '../net/http.ts'

export type PhotoData = { type: string; data: Buffer }
export type Photo = PhotoData | { url: string }
export type Picture = { type: string; data: string }

const LARGEST = 5_000_000

export const photoAt = (url: string) => getImage(url, { largest: LARGEST })

export const asPicture = ({ type, data }: PhotoData): Picture => ({ type, data: data.toString('base64') })
