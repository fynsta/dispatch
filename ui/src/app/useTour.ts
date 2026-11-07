import { useEffect, useRef, useState } from 'react'
import type { TourName } from '../components/Tour'
import { useData } from './data'
import type { Live } from './tours'

type Now = { [K in keyof Live]: ReturnType<Live[K]> }

/**
 * The tour being taken: the window tour (which starts with the first account's inbox), the AI tour, or one of a part of
 * the app; all are in ⌘K (`TOURS`). `now` is what its steps watch, as it is at this render.
 */
export function useTour(now: Now) {
  const { settings, saveSettings } = useData()
  const [touring, setTouring] = useState<TourName | null>(null)
  const latest = useRef(now)
  latest.current = now
  const live: Live = {
    calendars: () => latest.current.calendars,
    contacts: () => latest.current.contacts,
    contactFilter: () => latest.current.contactFilter,
    search: () => latest.current.search,
    searches: () => latest.current.searches,
  }

  // Record a taken tour so Settings stops offering it; ⌘K still lists it.
  useEffect(() => {
    if (touring && !settings.toursTaken?.includes(touring)) saveSettings({ toursTaken: [...(settings.toursTaken ?? []), touring] })
  }, [touring])

  return { touring, setTouring, live }
}
