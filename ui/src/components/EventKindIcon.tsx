import { BedDouble, Cake, CalendarCheck, Plane, Ticket, TrainFront, UtensilsCrossed, type LucideIcon } from 'lucide-react'
import type { EventKind } from '../api'
import { phrase, t } from '../i18n'

/** Each kind of event's icon and name, alike on its event in the calendar and on a booking's card in a message. */
const KINDS: Record<EventKind, { icon: LucideIcon; name: string }> = {
  birthday: { icon: Cake, name: phrase('Birthday') },
  flights: { icon: Plane, name: phrase('Flight') },
  hotels: { icon: BedDouble, name: phrase('Hotel') },
  trains: { icon: TrainFront, name: phrase('Train') },
  restaurants: { icon: UtensilsCrossed, name: phrase('Restaurant') },
  tickets: { icon: Ticket, name: phrase('Ticket') },
  appointments: { icon: CalendarCheck, name: phrase('Appointment') },
}

export function EventKindIcon({ kind, size = 12, className }: { kind: EventKind; size?: number; className?: string }) {
  const { icon: Icon, name } = KINDS[kind]
  return <Icon className={className} size={size} aria-label={t(name)} />
}
