import { findAccount, listAccounts } from '../accounts/accounts.ts'
import { storedSetting, updateSettings } from '../settings.ts'
import { bookable, handOver, publicAddress } from '../link.ts'
import type { BookingChange, BookingHanded, BookingSettings, BookingState } from '../api/link.ts'
import { hereZone } from '../text/dates.ts'
import { DEFAULTS } from './availability.ts'
import { linkId } from './booking.ts'
import { writableCalendars } from './sources.ts'
import { t } from '../text/words.ts'

type KeptBooking = { settings?: Partial<BookingSettings>; personal?: { id: string; open: boolean } }

export const keptBooking = () => storedSetting<KeptBooking>('booking') ?? {}

export function bookingSettings() {
  const { personal, ...kept } = keptBooking()
  if (personal?.id) return { ...kept, personal }
  const name = kept.settings?.name || listAccounts()[0]?.name || ''
  const made = { ...kept, personal: { id: linkId(name), open: true } }
  updateSettings({ booking: made })
  return made
}

export function mainCalendar(accountId: string, writable = writableCalendars()) {
  const own = writable.filter((calendar) => calendar.source === accountId)
  return (own.find((calendar) => calendar.main) ?? own[0])?.id ?? null
}

export function bookingDefaults() {
  const first = listAccounts()[0]
  const name = first?.name || ''
  const writable = writableCalendars()
  const into = writable.find((calendar) => calendar.id === (first && mainCalendar(first.id, writable))) ?? writable[0]
  const kind = findAccount(into?.source)?.kind
  return {
    ...DEFAULTS,
    busy: {},
    bookedIn: into?.id ?? null,
    title: name ? t('{name} and {host}', { host: name.split(' ')[0] }) : '{name}',
    place: ['google', 'microsoft'].includes(kind ?? '') ? 'meeting' : '',
    notes: '',
    name,
    line: t('Pick a time for a call.'),
  }
}

export function bookingShown(): BookingState {
  if (!bookable()) return { available: false }
  const { settings: own = {}, personal } = bookingSettings()
  const writable = writableCalendars()
  const main = Object.fromEntries(listAccounts().map((account) => [account.id, mainCalendar(account.id, writable)]).filter(([, id]) => id))
  return { available: true, settings: { ...bookingDefaults(), ...own }, personal, url: `${publicAddress()}/book/${personal.id}`, main }
}

export function changeBooking({ personal, ...own }: BookingChange) {
  const kept = bookingSettings()
  const open = typeof personal?.open === 'boolean' ? personal.open : kept.personal.open
  updateSettings({ booking: { settings: { ...kept.settings, ...own }, personal: { ...kept.personal, open } } })
}

export function renewBookingLink() {
  const kept = bookingSettings()
  const name = kept.settings?.name || bookingDefaults().name
  updateSettings({ booking: { ...kept, personal: { id: linkId(name), open: true } } })
}

function bookingHanded(): BookingHanded {
  if (!bookable()) return { settings: null }
  const { settings: own = {}, personal } = bookingSettings()
  const zone = hereZone()
  return { settings: { ...bookingDefaults(), ...own, zone }, personal, address: publicAddress() }
}

handOver('booking', bookingHanded, { settings: null })
