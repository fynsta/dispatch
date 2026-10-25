import { useEffect, useState } from 'react'
import { api, type BookingLink, type BookingState } from '../api'
import { locale, t } from '../i18n'
import { named, type Command } from '../components/Palette'
import type { Shared } from './shared'

/**
 * Booking time, once Dispatch has a server people book through (see AVAILABILITY.md); nothing of it shows before.
 * `bookable` is the state while booking is available; `shareRequest` counts ⌘K → Share availability, for the composer.
 */
export function useBooking({ notify, setOverlay, openSettings }: Pick<Shared, 'notify' | 'setOverlay' | 'openSettings'>) {
  const [booking, setBooking] = useState<BookingState | null>(null)
  const [shareRequest, setShareRequest] = useState(0)
  const refreshBooking = () =>
    api<BookingState>('booking')
      .then((state) => setBooking((was) => (JSON.stringify(was) === JSON.stringify(state) ? was : state)))
      .catch(() => {})
  useEffect(() => {
    refreshBooking()
  }, [])
  const bookable = booking?.available ? booking : null

  function copyBookingLink(url = bookable?.url) {
    if (!url) return
    navigator.clipboard
      .writeText(url)
      .then(() => notify(t('Copied your booking link')))
      .catch((e) => notify(e.message))
  }

  /** ⌘K → Booking links: the open links made from messages, whom they went to and until when, each to close. */
  async function showBookingLinks() {
    let links: BookingLink[]
    try {
      links = await api<BookingLink[]>('booking/links')
    } catch (e) {
      return notify((e as Error).message)
    }
    if (!links.length) return notify(t('No booking links made from messages are open.'))
    const until = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
    setOverlay({
      name: 'palette',
      placeholder: t('Close a booking link…'),
      commands: links.map((link) => ({
        id: `booking-link ${link.id}`,
        ...named('Close the link to {who}, open until {until}', { who: link.to.join(', ') || link.id }, { until: until(link.until) }),
        group: t('Booking links'),
        run: () =>
          api(`booking/links/${encodeURIComponent(link.id)}`, undefined, 'DELETE')
            .then(() => notify(t('Closed the booking link')))
            .catch((e) => notify(e.message)),
      })),
    })
  }

  /** ⌘K's booking commands, while booking is available; Share availability while a message is being written. */
  const bookingCommands = (composing: boolean): Command[] =>
    bookable
      ? [
          { id: 'copy-booking-link', label: t('Copy booking link'), group: t('Booking'), run: () => copyBookingLink() },
          { id: 'booking-link-new', label: t('Get a booking link'), group: t('Booking'), run: () => setOverlay({ name: 'booking-link' }) },
          { id: 'booking-links', label: t('Booking links'), group: t('Booking'), run: showBookingLinks },
          { id: 'booking-settings', label: t('Booking settings'), group: t('Settings'), run: () => openSettings('booking') },
          ...(composing && bookable.personal.open ? [{ id: 'share-availability', label: t('Share availability'), group: t('Booking'), run: () => setShareRequest((n) => n + 1) }] : []),
        ]
      : []

  return { bookable, refreshBooking, copyBookingLink, shareRequest, commands: bookingCommands }
}
