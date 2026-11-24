import { readData, writeData } from '../files.ts'
import { addressKey } from '../text/addresses.ts'

// Time zones learnt per address, for zones.ts to guess where someone is: `outlook` is the zone of their Exchange working
// hours, `meetings` the zone of the latest invitation they sent, with `at` the meeting's start. Stored in zones.json as
// { [address]: { outlook?, meetings?: { zone, at } } }.

export type Told = { zone: string; at: number }
type Learnt = Record<string, { outlook?: Told; meetings?: Told }>

const FILE = 'zones.json'

export const learnt = (): Learnt => readData(FILE, {})

/** Stores a learnt zone unless the stored one is identical or comes from a later meeting. */
export function learnZone(address: string, by: 'outlook' | 'meetings', zone: string, at = Date.now()) {
  const kept = learnt()
  const key = addressKey(address)
  const existing = kept[key]?.[by]
  if (existing && (existing.zone === zone || existing.at > at)) return
  writeData(FILE, { ...kept, [key]: { ...kept[key], [by]: { zone, at } } })
}
