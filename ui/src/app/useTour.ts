import { useEffect, useRef, useState } from 'react'
import { useData } from './data'
import type { Live, TourName } from './tours'

type Now = { [K in keyof Live]: ReturnType<Live[K]> }

export function useTour(now: Now) {
  const { settings, addToSetting } = useData()
  const [touring, setTouring] = useState<TourName | null>(null)
  const latest = useRef(now)
  latest.current = now
  const live: Live = {
    calendars: () => latest.current.calendars,
    contacts: () => latest.current.contacts,
    search: () => latest.current.search,
    searches: () => latest.current.searches,
    listing: () => latest.current.listing,
  }

  useEffect(() => {
    if (touring && !settings.toursTaken?.includes(touring)) addToSetting('toursTaken', touring)
  }, [touring])

  return { touring, setTouring, live }
}
