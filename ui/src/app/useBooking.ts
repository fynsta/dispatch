import { useEffect, useState } from 'react'
import { call } from '../api'
import { t } from '../i18n'
import { dayText } from '../times'
import { named, type Command } from '../components/Palette'
import { useData } from './data'
import { useScreen } from './screen'
import { toClipboard } from '../clipboard'
import type { BookingLink, BookingState } from '../../../server/api/link.js'

export function useBooking() {
  const { notify } = useData()
  const { setOverlay, openSettings } = useScreen()
  const [booking, setBooking] = useState<BookingState | null>(null)
  const [shareRequest, setShareRequest] = useState(0)
  const refreshBooking = () =>
    call('GET /api/booking')
      .then((state) => setBooking((was) => (JSON.stringify(was) === JSON.stringify(state) ? was : state)))
      .catch(() => {})
  useEffect(() => {
    refreshBooking()
  }, [])
  const bookable = booking?.available ? booking : null

  function copyBookingLink(url = bookable?.url) {
    if (!url) return
    void toClipboard(url, t('Copied your booking link'))
  }

  async function showBookingLinks() {
    let links: BookingLink[]
    try {
      links = await call('GET /api/booking/links')
    } catch (e) {
      return notify((e as Error).message)
    }
    if (!links.length) return notify(t('No booking links made from messages are open.'))
    const until = (iso: string) => dayText(new Date(iso), new Date(), { inSentence: true })
    setOverlay({
      name: 'palette',
      placeholder: t('Close a booking link…'),
      commands: links.map((link) => ({
        id: `booking-link ${link.id}`,
        ...named('Close the link to {who}, open until {until}', { who: link.to.join(', ') || link.id }, { until: until(link.until) }),
        group: t('Booking links'),
        run: () =>
          call('DELETE /api/booking/links/:id', { id: link.id })
            .then(() => notify(t('Closed the booking link')))
            .catch((e) => notify(e.message)),
      })),
    })
  }

  const bookingCommands = (composing: boolean): Command[] =>
    bookable
      ? [
          { id: 'copy-booking-link', label: t('Copy booking link'), group: t('Booking'), run: () => copyBookingLink() },
          { id: 'booking-link-new', label: t('Get a booking link…'), group: t('Booking'), run: () => setOverlay({ name: 'booking-link' }) },
          { id: 'booking-links', label: t('Booking links…'), group: t('Booking'), run: showBookingLinks },
          { id: 'booking-settings', label: t('Booking settings'), group: t('Settings'), run: () => openSettings('booking') },
          ...(composing && bookable.personal.open ? [{ id: 'share-availability', label: t('Share availability…'), group: t('Booking'), run: () => setShareRequest((n) => n + 1) }] : []),
        ]
      : []

  return { bookable, refreshBooking, copyBookingLink, shareRequest, commands: bookingCommands }
}
