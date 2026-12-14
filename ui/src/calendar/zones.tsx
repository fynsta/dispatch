import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { t } from '../i18n'
import { HOUR_LINES } from './calendar'
import { hourIn, placeName } from '../dates'
import { hereZone } from '../../../server/text/dates.ts'
import type { Settings, SettingsChange } from '../../../server/api/settings.ts'
import type { Whereabouts } from '../../../server/api/people.ts'
import { phrase } from '../../../server/text/i18n.ts'

type Zones = { gutter: string | null; picked: Record<string, string>; pick: (address: string, zone: string, unpicked?: string) => void }

const ZonesContext = createContext<Zones>({ gutter: null, picked: {}, pick: () => {} })

export const useZones = () => useContext(ZonesContext)

function useGutterZone() {
  const { gutter } = useZones()
  return gutter && gutter !== hereZone() ? gutter : null
}

export type ZoneHours = { zone: string; shared: string[]; apart: (string | null)[][] }

const mostOf = (values: string[]) => {
  const count = (v: string) => values.filter((x) => x === v).length
  return values.reduce((most, v) => (count(v) > count(most) ? v : most))
}

function zoneHours(days: Date[], zone: string): ZoneHours {
  const byDay = days.map((d) => HOUR_LINES.map((h) => hourIn(new Date(d.getFullYear(), d.getMonth(), d.getDate(), h), zone)))
  const shared = HOUR_LINES.map((_, i) => mostOf(byDay.map((labels) => labels[i])))
  return { zone, shared, apart: byDay.map((labels) => labels.map((label, i) => (label === shared[i] ? null : label))) }
}

export function useZoneHours(days: Date[]) {
  const zone = useGutterZone()
  return useMemo(() => (zone ? zoneHours(days, zone) : null), [zone, days.map((d) => d.getTime()).join()])
}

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
export const whereTip = (where: Whereabouts, at: Date) => `${placeName(where, at)}\n${t(WHY[where.by])}`

export function ZonesProvider({ settings, onSave, children }: { settings: Settings; onSave: (changes: SettingsChange) => void; children: ReactNode }) {
  const value = useMemo<Zones>(
    () => ({
      gutter: settings.calendarZone ?? null,
      picked: settings.peopleZones,
      pick: (address, zone, unpicked) => {
        const { [address.toLowerCase()]: _, ...rest } = settings.peopleZones
        onSave({ peopleZones: zone === unpicked ? rest : { ...rest, [address.toLowerCase()]: zone } })
      },
    }),
    [settings.calendarZone, settings.peopleZones],
  )
  return <ZonesContext.Provider value={value}>{children}</ZonesContext.Provider>
}
