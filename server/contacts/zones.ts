import { listAccounts } from '../accounts/accounts.ts'
import { organizersZones } from '../calendar/zones.ts'
import { learnt, type Told } from './learnt-zones.ts'
import type { Whereabouts } from '../api/people.js'
import * as cachePages from '../mail/cachePages.ts'

/*
 * Guesses each person's time zone for the event editor's guests and the person panel, from: the zone Exchange gives for
 * their working hours and for invitations they sent (learnt-zones.ts), the meetings they organize (calendar cache), and the
 * UTC offsets their mail was sent at (mail cache). A zone the user picks for someone is stored in Settings and
 * overrides all of these in the window.
 */

// Mail this recent overrides the other sources when it consistently shows another zone: they moved or travel.
const RECENT = 30 * 86_400_000
const NEWEST = 3
// Maximum messages read for sent offsets.
const SAMPLE = 10
// For an offset shared by many zones, the zone with the most people, so its DST rules match. Includes the older names
// the system still uses for some zones, like Asia/Calcutta.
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
/** A zone's UTC offset at an instant in Date header form, e.g. "+0900". */
export function offsetIn(zone: string, at: number) {
  if (!formats.has(zone)) formats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }))
  const name = formats.get(zone)!.formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName')?.value ?? ''
  const [, sign = '+', hours = '00', minutes = '00'] = name.match(/GMT([+-])(\d\d):(\d\d)/) ?? []
  return `${sign}${hours}${minutes}`
}

let places: string[] | null = null
// Every geographic zone the system knows; UTC and Etc/GMT±n are only offsets.
const placesAll = () => (places ??= Intl.supportedValuesOf('timeZone').filter((z) => z !== 'UTC' && !z.startsWith('Etc/')))

/** The UTC offsets (`zone`, e.g. "+0900") of their recent mail, newest first. Skips bulk mail and +0000, which Exchange and many services write regardless of the sender's zone. */
function sentBy(address: string) {
  return listAccounts()
    .flatMap((account) => cachePages.withAddress(account.id, address))
    .filter((m) => m.from?.address?.toLowerCase() === address && m.zone && m.zone !== '+0000' && !m.bulk && !m.draft)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, SAMPLE)
    .map((m) => ({ at: Date.parse(m.date), zone: m.zone as string }))
}

/**
 * A zone whose clock produced the offset of every message in `sent`, else of the newest few, else of the newest.
 * Prefers `prefer`, then the system zone, then the most populous zone. Null when no zone fits.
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
 * Where each of `addresses` seems to be, keyed by lowercased address: the Exchange working-hours zone, else the zone of
 * the latest meeting they organize, unless their newest mail (from this month) was sent from another zone; else the zone
 * their mail was sent from, which gives their clock but not their place. Addresses with no evidence are omitted.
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
