import { listAccounts } from '../accounts/accounts.ts'
import { organizersZones } from '../calendar/zones.ts'
import * as cache from '../mail/cache.ts'
import { learnt, type Told } from './learnt-zones.ts'

/*
 * Where people seem to be, for the time it is there: the best guess from what Dispatch learns of them, for the event
 * editor's guests and the person panel alike: the zone Exchange gives for their working hours and that of invitations
 * they sent, as learnt-zones.js keeps them, the meetings they organize, from the calendars' copy, and the offsets their
 * mail was sent at, from the mail's. A zone the user picks for someone is in Settings, and outweighs all of these in the
 * window.
 */

type Whereabouts = import('../api/people.js').Whereabouts

// Mail from them this recent outweighs what else says where they are, when it agrees on another zone: they moved, or travel.
const RECENT = 30 * 86_400_000
const NEWEST = 3
// The most of their messages read for the offsets they were sent at.
const SAMPLE = 10
// Where mail gives an offset many zones keep, the zone most people with it are in, as its clock changes with theirs.
// The system lists some by their older names, as Asia/Calcutta.
const MAJOR = [
  'America/Los_Angeles', 'America/Denver', 'America/Phoenix', 'America/Chicago', 'America/Mexico_City', 'America/New_York', 'America/Bogota',
  'America/Halifax', 'America/Sao_Paulo', 'America/Argentina/Buenos_Aires', 'America/Buenos_Aires', 'America/Anchorage', 'Pacific/Honolulu',
  'Europe/London', 'Europe/Lisbon', 'Europe/Berlin', 'Africa/Lagos', 'Europe/Athens', 'Africa/Cairo', 'Africa/Johannesburg', 'Europe/Istanbul',
  'Europe/Moscow', 'Asia/Dubai', 'Asia/Karachi', 'Asia/Kolkata', 'Asia/Calcutta', 'Asia/Kathmandu', 'Asia/Katmandu', 'Asia/Dhaka', 'Asia/Bangkok',
  'Asia/Jakarta', 'Asia/Shanghai', 'Asia/Singapore', 'Asia/Tokyo', 'Asia/Seoul', 'Australia/Perth', 'Australia/Brisbane', 'Australia/Adelaide',
  'Australia/Sydney', 'Pacific/Auckland',
]

const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone

const formats = new Map<string, Intl.DateTimeFormat>()
/** A zone's offset from UTC at an instant, as a Date header gives it: "+0900". */
export function offsetIn(zone: string, at: number) {
  if (!formats.has(zone)) formats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }))
  const name = formats.get(zone)!.formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName')?.value ?? ''
  const [, sign = '+', hours = '00', minutes = '00'] = name.match(/GMT([+-])(\d\d):(\d\d)/) ?? []
  return `${sign}${hours}${minutes}`
}

let places: string[] | null = null
// Every zone of a place the system knows: UTC and Etc/GMT±n name only an offset.
const placesAll = () => (places ??= Intl.supportedValuesOf('timeZone').filter((z) => z !== 'UTC' && !z.startsWith('Etc/')))

/**
 * The offsets their mail was sent at, newest first, { at, zone: "+0900" }; mail from a list or a machine left out, and
 * +0000, which Exchange and many a service write whatever the sender's zone.
 */
function sentBy(address: string) {
  return listAccounts()
    .flatMap((account) => cache.withAddress(account.id, address))
    .filter((m) => m.from?.address?.toLowerCase() === address && m.zone && m.zone !== '+0000' && !m.bulk && !m.draft)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, SAMPLE)
    .map((m) => ({ at: Date.parse(m.date), zone: m.zone as string }))
}

/**
 * The zone whose clock gave each of `sent` its offset, or else each of the newest few, or the newest: `prefer`'s where it
 * did, then this Mac's, then the one most people with that offset are in. Null where no zone did.
 */
function fitting(sent: { at: number; zone: string }[], prefer?: string) {
  if (!sent.length) return null
  for (const n of [sent.length, NEWEST, 1]) {
    const some = sent.slice(0, n)
    const zones = placesAll().filter((z) => some.every((s) => offsetIn(z, s.at) === s.zone))
    if (zones.length) return [prefer, here(), ...MAJOR].find((z) => z && zones.includes(z)) ?? zones[0]
  }
  return null
}

/**
 * Where each of `addresses` seems to be, by lowercased address: the zone Exchange gives for their working hours, else
 * that of the latest meeting they organize, unless their newest mail, this month's, was sent from another zone; else the
 * zone their mail was sent from, which gives their clock but not where it is. Those nothing says anything of are left out.
 */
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
    const recent = sent.filter((s) => now - s.at < RECENT).slice(0, NEWEST)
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
