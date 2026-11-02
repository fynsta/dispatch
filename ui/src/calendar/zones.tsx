import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { Settings, Whereabouts } from '../api'
import { phrase, t } from '../i18n'
import { hereZone } from './calendar'

/** The zones the user has set: the week's second one, and the one picked for each person, by lowercased address. */
type Zones = { gutter: string | null; picked: Record<string, string>; pick: (address: string, zone: string | null) => void }

const ZonesContext = createContext<Zones>({ gutter: null, picked: {}, pick: () => {} })

export const useZones = () => useContext(ZonesContext)

/** The week's second zone, where one is set and it isn't this Mac's. */
export function useGutterZone() {
  const { gutter } = useZones()
  return gutter && gutter !== hereZone() ? gutter : null
}

/** Where someone is: the zone picked for them, else where Dispatch guessed they are (`guessed`), else nowhere known. */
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
/** What says someone is where they are, as their time's tooltip gives it. */
export const whyThere = (where: Whereabouts) => t(WHY[where.by])

/** Gives the calendar's views, the editor, a proposed time and the person panel the zones in `settings`, and saves a person's. */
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
