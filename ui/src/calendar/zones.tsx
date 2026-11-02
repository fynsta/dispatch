import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { Settings } from '../api'
import { hereZone } from './calendar'

/** The zones the user has set: the week's second one, and each guest's by address. */
type Zones = { gutter: string | null; guests: Record<string, string>; setGuest: (address: string, zone: string | null) => void }

const ZonesContext = createContext<Zones>({ gutter: null, guests: {}, setGuest: () => {} })

export const useZones = () => useContext(ZonesContext)

/** The week's second zone, where one is set and it isn't this Mac's. */
export function useGutterZone() {
  const { gutter } = useZones()
  return gutter && gutter !== hereZone() ? gutter : null
}

/** Gives the calendar's views, the editor and a proposed time the zones in `settings`, and saves a guest's. */
export function ZonesProvider({ settings, onSave, children }: { settings: Settings; onSave: (changes: Partial<Settings>) => void; children: ReactNode }) {
  const value = useMemo<Zones>(
    () => ({
      gutter: settings.calendarZone ?? null,
      guests: settings.guestZones ?? {},
      setGuest: (address, zone) => {
        const { [address.toLowerCase()]: _, ...rest } = settings.guestZones ?? {}
        onSave({ guestZones: zone ? { ...rest, [address.toLowerCase()]: zone } : rest })
      },
    }),
    [settings.calendarZone, settings.guestZones],
  )
  return <ZonesContext.Provider value={value}>{children}</ZonesContext.Provider>
}
