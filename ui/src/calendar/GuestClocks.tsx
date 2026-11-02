import { Globe } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call, displayName, type Person, type Whereabouts } from '../api'
import { t } from '../i18n'
import { clockIn, placeName, wallOf } from './calendar'
import { placed, useZones, whyThere } from './zones'
import { ZonePicker } from './ZonePicker'

/**
 * What time it is for guests when an event starts at `at` in `zone`, for their chips: `clock(address)` is a guest's time
 * where they are in another zone, muted where it is outside the hours people are up and with the days on or before where
 * it is another day, or a globe where they aren't; either picks their zone. A guest's zone is the one picked, else where
 * Dispatch guesses they are (server/contacts/zones.js), which their time's tooltip says what of. `away` says whether a
 * guest is in another zone.
 */
export function useGuestClocks(guests: (Person & { address: string })[], at: Date, zone: string) {
  const { picked, pick } = useZones()
  const [found, setFound] = useState<Record<string, Whereabouts>>({})
  const addresses = guests.map((g) => g.address.toLowerCase()).join()

  useEffect(() => {
    let current = true
    if (addresses) call('GET /api/people/zones', { people: addresses }).then((zones) => current && setFound(zones), () => {})
    return () => {
      current = false
    }
  }, [addresses])

  const guessed = (address: string) => found[address.toLowerCase()]
  const whereOf = (address: string) => placed(picked, address, guessed(address))
  const zoneOf = (address: string) => whereOf(address)?.zone ?? zone
  const here = wallOf(at, zone)
  const away = (address: string) => {
    const wall = wallOf(at, zoneOf(address))
    return wall.date !== here.date || wall.time !== here.time
  }

  function clock(address: string) {
    const guest = guests.find((g) => g.address.toLowerCase() === address.toLowerCase())
    const there = zoneOf(address)
    // Picking where Dispatch guessed they are, or the event's zone with nothing guessed, picks nothing.
    const choose = (z: string) => pick(address, z === (guessed(address)?.zone ?? zone) ? null : z)
    const label = t('Time zone of {name}', { name: guest ? displayName(guest) : address })
    if (!away(address))
      return (
        <ZonePicker className="guest-clock guest-clock-none" label={label} value={there} onChange={choose}>
          <Globe size={11} />
        </ZonePicker>
      )
    const { text, up, days } = clockIn(at, there, zone)
    const where = whereOf(address)!
    const title = `${t('{time} in {zone}', { time: text, zone: placeName(where, at) })}\n${whyThere(where)}`
    return (
      <ZonePicker className={up ? 'guest-clock' : 'guest-clock guest-clock-late'} label={label} value={there} onChange={choose} title={title}>
        {text}
        {days !== 0 && <sup>{days > 0 ? `+${days}` : `−${-days}`}</sup>}
      </ZonePicker>
    )
  }

  return { clock, away }
}
