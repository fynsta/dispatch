import { listAccounts } from '../accounts/accounts.ts'
import { organizersZones } from '../calendar/zones.ts'
import { learnt, type Told } from './learnt-zones.ts'
import type { Whereabouts } from '../api/people.ts'
import * as cacheSearch from '../mail/cacheSearch.ts'
import { DAY_MS, hereZone } from '../text/dates.ts'
import { allZones, offsetIn } from '../text/zones.ts'

const MAIL_OVERRIDES_FOR = 30 * DAY_MS
const NEWEST = 3
const SENT_MESSAGES_READ = 10
const MAJOR = [
  'America/Los_Angeles', 'America/Denver', 'America/Phoenix', 'America/Chicago', 'America/Mexico_City', 'America/New_York', 'America/Bogota',
  'America/Halifax', 'America/Sao_Paulo', 'America/Argentina/Buenos_Aires', 'America/Buenos_Aires', 'America/Anchorage', 'Pacific/Honolulu',
  'Europe/London', 'Europe/Lisbon', 'Europe/Berlin', 'Africa/Lagos', 'Europe/Athens', 'Africa/Cairo', 'Africa/Johannesburg', 'Europe/Istanbul',
  'Europe/Moscow', 'Asia/Dubai', 'Asia/Karachi', 'Asia/Kolkata', 'Asia/Calcutta', 'Asia/Kathmandu', 'Asia/Katmandu', 'Asia/Dhaka', 'Asia/Bangkok',
  'Asia/Jakarta', 'Asia/Shanghai', 'Asia/Singapore', 'Asia/Tokyo', 'Asia/Seoul', 'Australia/Perth', 'Australia/Brisbane', 'Australia/Adelaide',
  'Australia/Sydney', 'Pacific/Auckland',
]

let places: string[] | null = null
const placesAll = () => (places ??= allZones().filter((z) => z !== 'UTC' && !z.startsWith('Etc/')))

function sentBy(address: string) {
  return listAccounts()
    .flatMap((account) => cacheSearch.withAddress(account.id, address))
    .filter((m) => m.from?.address?.toLowerCase() === address && m.zone && m.zone !== '+0000' && !m.bulk && !m.draft)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, SENT_MESSAGES_READ)
    .map((m) => ({ at: Date.parse(m.date), zone: m.zone as string }))
}

function fitting(sent: { at: number; zone: string }[], prefer?: string) {
  if (!sent.length) return null
  for (const n of [sent.length, NEWEST, 1]) {
    const some = sent.slice(0, n)
    const zones = placesAll().filter((z) => some.every((s) => offsetIn(z, s.at) === s.zone))
    if (zones.length) return [prefer, hereZone(), ...MAJOR].find((z) => z && zones.includes(z)) ?? zones[0]
  }
  return null
}

export function whereabouts(addresses: string[], now = Date.now()): Record<string, Whereabouts> {
  const learned = learnt()
  const wanted = [...new Set(addresses.map((a) => a.toLowerCase()))]
  const organized = organizersZones(wanted)
  const found: Record<string, Whereabouts> = {}
  for (const address of wanted) {
    const { outlook, meetings } = learned[address] ?? {}
    const meeting = [meetings, organized[address]].filter((m): m is Told => Boolean(m)).sort((a, b) => b.at - a.at)[0]
    const told: Whereabouts | null = outlook ? { zone: outlook.zone, by: 'outlook' } : meeting ? { zone: meeting.zone, by: 'meetings' } : null
    const sent = sentBy(address)
    const recent = sent.filter((s) => now - s.at < MAIL_OVERRIDES_FOR).slice(0, NEWEST)
    if (told && (recent.length < 2 || recent.every((s) => offsetIn(told.zone, s.at) === s.zone))) {
      found[address] = told
      continue
    }
    const zone = fitting(told ? recent : sent, told?.zone)
    if (zone) found[address] = { zone, by: 'mail' }
    else if (told) found[address] = told
  }
  return found
}
