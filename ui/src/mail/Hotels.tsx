import type { EventDraft, Hotel, Message, Summary } from '../api'
import { t, tx } from '../i18n'
import { at, BookedCard, BookedMail, Between, dayIn, dayOf, End, said, whenIn } from './Booked'
import { useBooked } from './Flights'

/** How many nights between the day in and the day out. */
const nightsOf = (stay: Hotel) => Math.round((dayOf(stay.checkOut).getTime() - dayOf(stay.checkIn).getTime()) / 86_400_000)

/** What an event of a stay says: the hotel, its days and the booking. */
export const stayText = (stay: Hotel) =>
  said([stay.name, stay.address, stay.phone], [`${t('Check-in')}: ${whenIn(stay.checkIn)}`, `${t('Check-out')}: ${whenIn(stay.checkOut)}`, stay.reference && t('Booking {codes}', { codes: stay.reference })])

/** A stay's event, titled as Gmail titles them, which is how it is found again. */
const draftOf = (stay: Hotel): Partial<EventDraft> => ({
  summary: t('Stay at {hotel}', { hotel: stay.name }),
  location: stay.address ?? '',
  description: stayText(stay),
  // Its nights, ending on the day out, as Gmail's do.
  start: stay.checkIn.slice(0, 10),
  end: stay.checkOut.slice(0, 10),
  allDay: true,
})

/**
 * One stay: the hotel and where it is, the days in and out either side of how many nights, and the booking's number; and
 * where it is called off, that it is, with the mail since that called it off.
 */
function Stay({ stay, gmailAdds, onShowEvent, onAddEvent, onOpenMail }: { stay: Hotel; gmailAdds?: string; onShowEvent?: (start: string, id: string) => void; onAddEvent?: (draft: Partial<EventDraft>) => void; onOpenMail?: (messageId: string) => void }) {
  const nights = nightsOf(stay)
  return (
    <BookedCard
      kind="hotels"
      label={t('Stay at {hotel}', { hotel: stay.name })}
      title={stay.name}
      sub={stay.address}
      cancelled={stay.cancelled || stay.change ? t('Booking cancelled') : undefined}
      told={stay.change && onOpenMail && <BookedMail label={t('Cancelled in')} mail={stay.change.mail} onOpen={onOpenMail} />}
      details={[stay.reference && tx('Booking {codes}', { codes: <b key="codes">{stay.reference}</b> }), stay.phone].filter(Boolean).flatMap((d, k) => (k ? [' · ', d] : [d]))}
      address={stay.address}
      event={stay.event}
      draft={() => draftOf(stay)}
      gmailAdds={gmailAdds}
      onShowEvent={onShowEvent}
      onAddEvent={onAddEvent}
    >
      <End label={t('Check-in')} main={dayIn(stay.checkIn)} sub={at(stay.checkIn) && t('from {time}', { time: at(stay.checkIn) })} />
      <Between>{nights === 1 ? t('1 night') : t('{n} nights', { n: nights })}</Between>
      <End label={t('Check-out')} main={dayIn(stay.checkOut)} sub={at(stay.checkOut) && t('by {time}', { time: at(stay.checkOut) })} out />
    </BookedCard>
  )
}

/**
 * The hotel stays a message books or calls off, a card each above it, as Gmail shows them, with Show in calendar for those
 * it put there.
 */
export function HotelsCard({ message, summary, version, onShowEvent, onAddEvent, onOpenMail }: { message: Message; summary: Summary; version: number; onShowEvent?: (start: string, id: string) => void; onAddEvent?: (draft: Partial<EventDraft>) => void; onOpenMail?: (messageId: string) => void }) {
  const hotels = useBooked('hotels', message, summary, version)
  if (!hotels.length) return null
  return (
    <section className="booked-cards" aria-label={hotels.length === 1 ? t('Hotel') : t('{n} hotels', { n: hotels.length })}>
      {hotels.map((stay) => (
        <Stay key={`${stay.name}${stay.checkIn}`} stay={stay} gmailAdds={message.gmailAdds} onShowEvent={onShowEvent} onAddEvent={onAddEvent} onOpenMail={onOpenMail} />
      ))}
    </section>
  )
}
