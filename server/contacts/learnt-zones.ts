import { readData, writeData } from '../files.ts'
import { addressKey } from '../text/addresses.ts'

export type Told = { zone: string; at: number }
type Learnt = Record<string, { outlook?: Told; meetings?: Told }>

const FILE = 'zones.json'

export const learnt = (): Learnt => readData(FILE, {})

export function learnZone(address: string, by: 'outlook' | 'meetings', zone: string, at = Date.now()) {
  const kept = learnt()
  const key = addressKey(address)
  const existing = kept[key]?.[by]
  if (existing && (existing.zone === zone || existing.at > at)) return
  writeData(FILE, { ...kept, [key]: { ...kept[key], [by]: { zone, at } } })
}
