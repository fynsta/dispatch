import { findAccount, listAccounts } from '../accounts/accounts.ts'
import { settings, updateSettings } from '../settings.ts'
import { bookable, handOver, publicAddress } from '../link.ts'
import type { BookingChanges, BookingHanded, BookingState } from '../api/link.js'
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

/** The writable calendar bookings from the account's mail go into: its default, else its first; null if none. */
export function mainCalendar(accountId: string, writable = writing.writable()) {
  const own = writable.filter((calendar) => calendar.source === accountId)
  return (own.find((calendar) => calendar.main) ?? own[0])?.id ?? null
}

/** Default Settings → Booking, on top of availability.ts's DEFAULTS: the first account's name and its main calendar. */
export function bookingDefaults() {
  const first = listAccounts()[0]
  const name = first?.name || ''
  const writable = writing.writable()
  const into = writable.find((calendar) => calendar.id === (first && mainCalendar(first.id, writable))) ?? writable[0]
  const kind = findAccount(into?.source)?.kind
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

/**
 * Settings → Booking as the window shows it: the settings with defaults, the user's own link, and each account's main
 * calendar, which a link from its mail books into. Not available without a server with a public address, or with
 * calendars off.
 */
export function bookingShown(): BookingState {
  if (!bookable()) return { available: false }
  const { settings: own = {}, personal } = bookingSettings()
  const writable = writing.writable()
  const main = Object.fromEntries(listAccounts().map((account) => [account.id, mainCalendar(account.id, writable)]).filter(([, id]) => id))
  return { available: true, settings: { ...bookingDefaults(), ...own }, personal, url: `${publicAddress()}/book/${personal.id}`, main }
}

/** Changes Settings → Booking, and whether the user's own link is open. */
export function changeBooking({ personal, ...own }: BookingChanges) {
  const kept = bookingSettings()
  const open = typeof personal?.open === 'boolean' ? personal.open : kept.personal.open
  updateSettings({ booking: { settings: { ...kept.settings, ...own }, personal: { ...kept.personal, open } } })
}

/** Replaces the user's own link; the old one stops working. */
export function renewBookingLink() {
  const kept = bookingSettings()
  const name = kept.settings?.name || bookingDefaults().name
  updateSettings({ booking: { ...kept, personal: { id: linkId(name), open: true } } })
}

/** What the server receives of Settings → Booking: settings with defaults and this Mac's time zone, the link and the address. */
function bookingHanded(): BookingHanded {
  if (!bookable()) return { settings: null }
  const { settings: own = {}, personal } = bookingSettings()
  const zone = hereZone()
  return { settings: { ...bookingDefaults(), ...own, zone }, personal, address: publicAddress() }
}

handOver('booking', bookingHanded, { settings: null })
