import { Globe } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call, displayName, type Person } from '../api'
import { t } from '../i18n'
import { clockIn, wallOf, zoneName } from './calendar'
import { useZones } from './zones'
import { ZonePicker } from './ZonePicker'

/**
 * What time it is for guests when an event starts at `at` in `zone`, for their chips: `clock(address)` is a guest's time
 * where they are in another zone, muted where it is outside the hours people are up and with the days on or before where
 * it is another day, or a globe where they aren't; either picks their zone. A guest's zone is the one picked, kept by
 * address as no provider keeps one for a contact, or else the one the events they organize are in. `away` says whether
 * a guest is in another zone.
 */
export function useGuestClocks(guests: (Person & { address: string })[], at: Date, zone: string) {
  const { guests: chosen, setGuest } = useZones()
  const [found, setFound] = useState<Record<string, string>>({})
  const addresses = guests.map((g) => g.address.toLowerCase()).join()

  useEffect(() => {
    let current = true
    if (addresses) call('GET /api/guest-zones', { guests: addresses }).then((zones) => current && setFound(zones), () => {})
    return () => {
      current = false
    }
  }, [addresses])

  const unchosen = (address: string) => found[address.toLowerCase()] ?? zone
  const zoneOf = (address: string) => chosen[address.toLowerCase()] ?? unchosen(address)
  const here = wallOf(at, zone)
  const away = (address: string) => {
    const wall = wallOf(at, zoneOf(address))
    return wall.date !== here.date || wall.time !== here.time
  }

  function clock(address: string) {
    const guest = guests.find((g) => g.address.toLowerCase() === address.toLowerCase())
    const there = zoneOf(address)
    const pick = (z: string) => setGuest(address, z === unchosen(address) ? null : z)
    const label = t('Time zone of {name}', { name: guest ? displayName(guest) : address })
    if (!away(address))
      return (
        <ZonePicker className="guest-clock guest-clock-none" label={label} value={there} onChange={pick}>
          <Globe size={11} />
        </ZonePicker>
      )
    const { text, up, days } = clockIn(at, there, zone)
    return (
      <ZonePicker className={up ? 'guest-clock' : 'guest-clock guest-clock-late'} label={label} value={there} onChange={pick} title={t('{time} in {zone}', { time: text, zone: zoneName(there) })}>
        {text}
        {days !== 0 && <sup>{days > 0 ? `+${days}` : `−${-days}`}</sup>}
      </ZonePicker>
    )
  }

  return { clock, away }
}
