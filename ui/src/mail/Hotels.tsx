
import { t, tx } from '../i18n'
import { at, BookedCard, Between, Changed, ChangedMail, dayIn, dayOf, End, said, whenIn } from './Booked'
import { useBooked } from './Flights'
import { nextDay } from '../../../server/text/dates.ts'
import type { EventDraft } from '../../../server/api/calendar.js'
import type { Hotel, Message, Summary } from '../../../server/api/mail.js'

const nightsOf = (stay: Hotel) => Math.round((dayOf(stay.checkOut).getTime() - dayOf(stay.checkIn).getTime()) / 86_400_000)

/** The hotel's number as this mail gives it and as other mail does in its place: [was, now], `was` undefined where none differs. */
const hotelNumbers = ({ hotelReference, change, was }: Hotel): [string | undefined, string | undefined] =>
  change?.hotelReference ? [hotelReference ?? '', change.hotelReference] : was ? [was.hotelReference ?? '', hotelReference] : [undefined, hotelReference]

/** The calendar event description for a stay: hotel details, check-in and check-out, and the booking's and the hotel's numbers. */
export const stayText = (stay: Hotel) => {
  const hotelReference = hotelNumbers(stay)[1]
  return said([stay.name, stay.address, stay.phone], [
    `${t('Check-in')}: ${whenIn(stay.checkIn)}`,
    `${t('Check-out')}: ${whenIn(stay.checkOut)}`,
    stay.reference && t('Booking {codes}', { codes: stay.reference }),
    hotelReference && t('Hotel confirmation {code}', { code: hotelReference }),
  ])
}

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
function Stay({ stay, gmailAdds, onShowEvent, onAddEvents, onOpenMail }: { stay: Hotel; gmailAdds?: string; onShowEvent?: (start: string, id: string) => void; onAddEvents?: (drafts: Partial<EventDraft>[]) => void; onOpenMail?: (messageId: string) => void }) {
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
export function HotelsCard({ message, summary, version, onShowEvent, onAddEvents, onOpenMail }: { message: Message; summary: Summary; version: number; onShowEvent?: (start: string, id: string) => void; onAddEvents?: (drafts: Partial<EventDraft>[]) => void; onOpenMail?: (messageId: string) => void }) {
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
