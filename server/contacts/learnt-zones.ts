import { readData, writeData } from '../files.ts'

// What says where people are, as Dispatch learns it, for zones.js to guess by: the zone Exchange gives for someone's
// working hours (`outlook`), and the one the latest invitation they sent gives its time in (`meetings`), `at` when that
// meeting starts. Kept in zones.json, { [address]: { outlook?, meetings?: { zone, at } } }.

export type Told = { zone: string; at: number }
type Learnt = Record<string, { outlook?: Told; meetings?: Told }>

const FILE = 'zones.json'

export const learnt = (): Learnt => readData(FILE, {})

/** Keeps a zone that says where someone is, unless the one kept is the same or of a later meeting. */
export function learnZone(address: string, by: 'outlook' | 'meetings', zone: string, at = Date.now()) {
  const kept = learnt()
  const key = address.toLowerCase()
  const was = kept[key]?.[by]
  if (was && (was.zone === zone || was.at > at)) return
  writeData(FILE, { ...kept, [key]: { ...kept[key], [by]: { zone, at } } })
}
