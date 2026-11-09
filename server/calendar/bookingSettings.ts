import { listAccounts, type Account } from '../accounts/accounts.ts'
import { settings, updateSettings } from '../settings.ts'
import { bookable, handOver, publicAddress } from '../link.ts'
import type { BookingHanded } from '../api/link.js'
import { hereZone } from '../text/dates.ts'
import { DEFAULTS } from './availability.ts'
import { linkId } from './booking.ts'
import * as writing from './writing.ts'

// Settings → Booking, kept in settings.json as { booking: { settings, personal: { id, open } } }, which link.ts hands
// over to the user's Dispatch server.

/** The saved Settings → Booking, creating the user's own link the first time it is requested. */
export function bookingSettings() {
  const kept = settings().booking ?? {}
  if (kept.personal?.id) return kept
  const name = kept.settings?.name || listAccounts()[0]?.name || ''
  const made = { ...kept, personal: { id: linkId(name), open: true } }
  updateSettings({ booking: made })
  return made
}

/**
 * The account's main writable calendar, where bookings from its mail go: the one named after the account's address
 * (Google's own), else Outlook's or iCloud's default ("Calendar", "Kalender", "Home"), else the first; null if none.
 */
export function mainCalendar(accountId: string, writable = writing.writable()) {
  const account = listAccounts().find((candidate: Account) => candidate.id === accountId)
  const own = writable.filter((calendar) => calendar.source === accountId)
  if (!account || !own.length) return null
  return (
    own.find((calendar) => calendar.name.toLowerCase() === account.email.toLowerCase()) ??
    own.find((calendar) => /^(calendar|kalender|home|default|personal calendar)$/i.test(calendar.name)) ??
    own[0]
  ).id
}

/** Default Settings → Booking, on top of availability.ts's DEFAULTS: the first account's name and its main calendar. */
export function bookingDefaults() {
  const first = listAccounts()[0]
  const name = first?.name || ''
  const writable = writing.writable()
  const into = writable.find((calendar) => calendar.id === (first && mainCalendar(first.id, writable))) ?? writable[0]
  const kind = listAccounts().find((candidate: Account) => candidate.id === into?.source)?.kind
  return {
    ...DEFAULTS,
    busy: {},
    bookedIn: into?.id ?? null,
    title: name ? `{name} and ${name.split(' ')[0]}` : '{name}',
    place: ['google', 'microsoft'].includes(kind ?? '') ? 'meeting' : '',
    notes: '',
    name,
    line: 'Pick a time for a call.',
  }
}

/** What the server receives of Settings → Booking: settings with defaults and this Mac's time zone, the link and the address. */
function bookingHanded(): BookingHanded {
  if (!bookable()) return { settings: null }
  const { settings: own = {}, personal } = bookingSettings()
  const zone = hereZone()
  return { settings: { ...bookingDefaults(), ...own, zone }, personal, address: publicAddress() }
}

handOver('booking', bookingHanded, { settings: null })
