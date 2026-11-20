import { t, tx } from '../i18n'
import { at, BookedCard, Between, Changed, ChangedMail, dayIn, dayOf, End, useBooked, type BookedCardProps } from './Booked'
import { hotelNumbers, stayText } from './bookingText'
import { daysBetween, nextDay } from '../../../server/text/dates.ts'
import type { EventDraft } from '../../../server/api/calendar.js'
import type { Hotel } from '../../../server/api/mail.js'

const nightsOf = (stay: Hotel) => daysBetween(dayOf(stay.checkIn), dayOf(stay.checkOut))

/** A stay's calendar event. The title matches Gmail's, which is how an existing event is found again. */
const draftOf = (stay: Hotel): Partial<EventDraft> => ({
  summary: t('Stay at {hotel}', { hotel: stay.name }),
  location: stay.address ?? '',
  description: stayText(stay),
  // All day through the check-out day, like Gmail's events.
  start: stay.checkIn.slice(0, 10),
  end: nextDay(stay.checkOut.slice(0, 10)),
  allDay: true,
})

/**
 * One stay: hotel and address, check-in and check-out around the night count, the booking's and the hotel's numbers;
 * links the mail that changed or cancelled it since, and the mail it changed from.
 */
function Stay({ stay, gmailAdds, onShowEvent, onAddEvents, onOpenMail }: { stay: Hotel; gmailAdds?: string } & Pick<BookedCardProps, 'onShowEvent' | 'onAddEvents' | 'onOpenMail'>) {
  const nights = nightsOf(stay)
  const [was, hotelReference] = hotelNumbers(stay)
  return (
    <BookedCard
      kind="hotels"
      label={t('Stay at {hotel}', { hotel: stay.name })}
      title={stay.name}
      sub={stay.address}
      cancelled={stay.cancelled || stay.change?.cancelled ? t('Booking cancelled') : undefined}
      told={(stay.change || stay.was) && onOpenMail && <ChangedMail before={stay.was && [stay.was.mail]} since={stay.change && [stay.change]} onOpen={onOpenMail} />}
      details={[
        stay.reference && tx('Booking {codes}', { codes: <b key="codes">{stay.reference}</b> }),
        hotelReference && tx('Hotel confirmation {code}', { code: <b key="code"><Changed was={was} now={hotelReference} /></b> }),
        stay.phone,
      ].filter(Boolean).flatMap((d, k) => (k ? [' · ', d] : [d]))}
      address={stay.address}
      event={stay.event}
      draft={() => draftOf(stay)}
      gmailAdds={gmailAdds}
      onShowEvent={onShowEvent}
      onAddEvents={onAddEvents}
    >
      <End label={t('Check-in')} main={dayIn(stay.checkIn)} sub={at(stay.checkIn) && t('from {time}', { time: at(stay.checkIn) })} />
      <Between>{nights === 1 ? t('1 night') : t('{n} nights', { n: nights })}</Between>
      <End label={t('Check-out')} main={dayIn(stay.checkOut)} sub={at(stay.checkOut) && t('by {time}', { time: at(stay.checkOut) })} out />
    </BookedCard>
  )
}

/** A card above the message for each hotel stay it books or cancels, with Show in calendar for stays already added. */
export function HotelsCard({ message, summary, version, onShowEvent, onAddEvents, onOpenMail }: BookedCardProps) {
  const hotels = useBooked('hotels', message, summary, version)
  if (!hotels.length) return null
  return (
    <section className="booked-cards" aria-label={hotels.length === 1 ? t('Hotel') : t('{n} hotels', { n: hotels.length })}>
      {hotels.map((stay) => (
        <Stay key={`${stay.name}${stay.checkIn}`} stay={stay} gmailAdds={message.gmailAdds} onShowEvent={onShowEvent} onAddEvents={onAddEvents} onOpenMail={onOpenMail} />
      ))}
    </section>
  )
}
