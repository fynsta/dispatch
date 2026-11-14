import { BedDouble, BusFront, Cake, CalendarCheck, Plane, Ticket, TrainFront, UtensilsCrossed, type LucideIcon } from 'lucide-react'
import { t } from '../i18n'
import type { EventKind } from '../../../server/api/calendar.js'
import { phrase } from '../../../server/text/i18n.ts'

/** Icon and name per event kind, shared by calendar events and booking cards. */
const KINDS: Record<EventKind, { icon: LucideIcon; name: string }> = {
  birthday: { icon: Cake, name: phrase('Birthday') },
  flights: { icon: Plane, name: phrase('Flight') },
  hotels: { icon: BedDouble, name: phrase('Hotel') },
  trains: { icon: TrainFront, name: phrase('Train') },
  buses: { icon: BusFront, name: phrase('Bus') },
  restaurants: { icon: UtensilsCrossed, name: phrase('Restaurant') },
  tickets: { icon: Ticket, name: phrase('Ticket') },
  appointments: { icon: CalendarCheck, name: phrase('Appointment') },
}

export function EventKindIcon({ kind, size = 12, className }: { kind: EventKind; size?: number; className?: string }) {
  const { icon: Icon, name } = KINDS[kind]
  return <Icon className={className} size={size} aria-label={t(name)} />
}
