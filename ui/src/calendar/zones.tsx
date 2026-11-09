import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { t } from '../i18n'
import { zoneHours } from './calendar'
import { hereZone } from '../../../server/text/dates.ts'
import type { Settings } from '../../../server/api/settings.js'
import type { Whereabouts } from '../../../server/api/people.js'
import { phrase } from '../../../server/text/i18n.ts'

/** The user's zone settings: the week view's second zone, and the zone picked per person (keyed by lowercased address). */
type Zones = { gutter: string | null; picked: Record<string, string>; pick: (address: string, zone: string | null) => void }

const ZonesContext = createContext<Zones>({ gutter: null, picked: {}, pick: () => {} })

export const useZones = () => useContext(ZonesContext)

/** The week's second zone, if set and different from the local zone. */
function useGutterZone() {
  const { gutter } = useZones()
  return gutter && gutter !== hereZone() ? gutter : null
}

/** The second zone's time at the hour lines of `days` (see zoneHours), or null without a second zone. */
export function useZoneHours(days: Date[]) {
  const zone = useGutterZone()
  return useMemo(() => (zone ? zoneHours(days, zone) : null), [zone, days.map((d) => d.getTime()).join()])
}

/** A person's location: the picked zone, else Dispatch's guess (`guessed`), else null. */
export const placed = (picked: Record<string, string>, address: string, guessed?: Whereabouts | null): Whereabouts | null => {
  const zone = picked[address.toLowerCase()]
  return zone ? { zone, by: 'you' } : (guessed ?? null)
}

const WHY: Record<Whereabouts['by'], string> = {
  you: phrase('Picked by you'),
  outlook: phrase('By their working hours in Outlook'),
  meetings: phrase('By the meetings they organize'),
  mail: phrase('By when their mail was sent'),
}
/** The reason for a person's location, for the time tooltip. */
export const whyThere = (where: Whereabouts) => t(WHY[where.by])

/** Provides the zones in `settings` to the calendar views, editor, proposed times and person panel, and saves a person's pick. */
export function ZonesProvider({ settings, onSave, children }: { settings: Settings; onSave: (changes: Partial<Settings>) => void; children: ReactNode }) {
  const value = useMemo<Zones>(
    () => ({
      gutter: settings.calendarZone ?? null,
      picked: settings.peopleZones ?? {},
      pick: (address, zone) => {
        const { [address.toLowerCase()]: _, ...rest } = settings.peopleZones ?? {}
        onSave({ peopleZones: zone ? { ...rest, [address.toLowerCase()]: zone } : rest })
      },
    }),
    [settings.calendarZone, settings.peopleZones],
  )
  return <ZonesContext.Provider value={value}>{children}</ZonesContext.Provider>
}
