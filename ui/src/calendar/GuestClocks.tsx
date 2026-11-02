import { Globe } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call, displayName, type Person } from '../api'
import { t } from '../i18n'
import { clockIn, wallOf } from './calendar'
import { useZones } from './zones'
import { ZonePicker } from './ZonePicker'

/**
 * What time it is for guests in other zones when an event starts at `at` in `zone`, under them: a row each with their
 * time, muted where it is outside the hours people are up and with the days on or before where it is another day, and
 * their zone, which picks another. A guest's zone is the one picked, kept by address as no provider keeps one for a
 * contact, or else the one the events they organize are in. *Guests' time zones* gives the others a row, to pick theirs.
 */
export function GuestClocks({ guests, at, zone }: { guests: (Person & { address: string })[]; at: Date; zone: string }) {
  const { guests: chosen, setGuest } = useZones()
  const [found, setFound] = useState<Record<string, string>>({})
  const [open, setOpen] = useState(false)
  const addresses = guests.map((g) => g.address.toLowerCase()).join()

  useEffect(() => {
    let current = true
    if (addresses) call('GET /api/guest-zones', { guests: addresses }).then((zones) => current && setFound(zones), () => {})
    return () => {
      current = false
    }
  }, [addresses])

  const unchosen = (g: Person & { address: string }) => found[g.address.toLowerCase()] ?? zone
  const zoneOf = (g: Person & { address: string }) => chosen[g.address.toLowerCase()] ?? unchosen(g)
  const here = wallOf(at, zone)
  const away = guests.filter((g) => {
    const wall = wallOf(at, zoneOf(g))
    return wall.date !== here.date || wall.time !== here.time
  })
  // Opened, every guest has a row, to set theirs.
  const shown = open ? guests : away

  return (
    <div className="guest-clocks">
      {shown.length > 0 && (
        <div className="guest-clocks-grid">
          {shown.map((g) => {
            const there = zoneOf(g)
            const { text, up, days } = clockIn(at, there, zone)
            return (
              <div key={g.address} className="guest-clocks-row">
                <span className="guest-clocks-name" title={g.address}>
                  {displayName(g)}
                </span>
                <span className={up ? 'guest-clocks-time' : 'guest-clocks-time guest-clocks-late'}>
                  {text}
                  {days !== 0 && <sup>{days > 0 ? `+${days}` : `−${-days}`}</sup>}
                </span>
                <ZonePicker label={t('Time zone of {name}', { name: displayName(g) })} value={there} onChange={(z) => setGuest(g.address, z === unchosen(g) ? null : z)} />
              </div>
            )
          })}
        </div>
      )}
      {shown.length < guests.length && (
        <button type="button" className="link small guest-clocks-more" onClick={() => setOpen(true)}>
          <Globe size={12} /> {t('Guests’ time zones')}
        </button>
      )}
    </div>
  )
}
