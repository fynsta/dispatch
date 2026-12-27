import { MessageInvite } from '../calendar/Invite'
import { BookingsCard } from './Bookings'
import { BounceCard } from './Bounce'
import { CodeCard } from './Code'
import { FlightsCard } from './Flights'
import { HotelsCard } from './Hotels'
import type { Props } from './Reader'
import { ReceiptAsk, ReceiptCard } from './Receipt'
import type { EventDraft } from '../../../server/api/calendar.ts'
import type { Message, Summary } from '../../../server/api/mail.ts'

export type CardProps = { summary: Summary } & Pick<
  Props,
  'isOwn' | 'cardsVersion' | 'onShowInvite' | 'onInvite' | 'onRemoveInvite' | 'onAnsweredInvite' | 'onOpenMail' | 'onShowEvent' | 'onAddEvents' | 'onImportEvents'
>

export function MessageCards({ summary, message, isOwn, cardsVersion = 0, onShowInvite, onInvite, onRemoveInvite, onAnsweredInvite, onOpenMail, onShowEvent, onAddEvents, onImportEvents }: CardProps & { message: Message }) {
  const { messageId } = summary
  const addEvents = onAddEvents && messageId ? (drafts: Partial<EventDraft>[]) => onAddEvents(drafts.map((draft) => ({ ...draft, mail: { messageId, subject: summary.subject || null } }))) : onAddEvents
  const booked = { message, summary, version: cardsVersion, onShowEvent, onAddEvents: addEvents, onOpenMail }
  return (
    <>
      <MessageInvite message={message} summary={summary} isOwn={isOwn} onShow={onShowInvite} onFound={onInvite} onRemove={onRemoveInvite} onAnswered={onAnsweredInvite} onOpenMail={onOpenMail} onAddEvents={addEvents} onImportEvents={onImportEvents} version={cardsVersion} />
      {!summary.draft && (
        <>
          {message.code && <CodeCard code={message.code} />}
          {message.flights && <FlightsCard {...booked} />}
          {message.hotels && <HotelsCard {...booked} />}
          <BookingsCard {...booked} />
        </>
      )}
      {message.bounce && <BounceCard bounce={message.bounce} at={message.date} onFind={onOpenMail} onShowEvent={onShowEvent} />}
      {message.receipt && <ReceiptCard receipt={message.receipt} onFind={onOpenMail} />}
      {message.asksReceipt && !summary.draft && <ReceiptAsk summary={summary} message={message} />}
    </>
  )
}
