import { Globe } from 'lucide-react'
import { useState } from 'react'
import { displayName } from '../api'
import { useCalled } from '../useCalled'
import { t } from '../i18n'
import { clockIn, placeName, wallOf } from './calendar'
import { placed, useZones, whyThere } from './zones'
import { ZonePicker } from './ZonePicker'
import type { Person } from '../../../server/api/mail.js'
import type { Whereabouts } from '../../../server/api/people.js'

/**
 * Guest chip clocks: the local time for each guest when an event starts at `at` in `zone`. `clock(address)` renders the
 * guest's time when they are in another zone (muted outside waking hours, with a day offset when it is another day), or a
 * globe icon otherwise; either lets the user pick their zone. A guest's zone is the picked one, else Dispatch's guess
 * (server/contacts/zones.js), whose basis the tooltip states. `away` reports whether a guest is in another zone.
 */
export function useGuestClocks(guests: (Person & { address: string })[], at: Date, zone: string) {
  const { picked, pick } = useZones()
  const [found, setFound] = useState<Record<string, Whereabouts>>({})
  const addresses = guests.map((g) => g.address.toLowerCase()).join()

  useCalled('GET /api/people/zones', addresses ? [{ people: addresses }] : null, [addresses], setFound)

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
    // Picking the guessed zone (or the event's zone when nothing is guessed) clears the pick.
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
