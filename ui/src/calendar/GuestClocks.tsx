import { Globe } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call, displayName, type Person } from '../api'
import { t } from '../i18n'
import { clockIn, wallOf, zoneName } from './calendar'
import { useZones } from './zones'
import { ZonePicker } from './ZonePicker'

/**
 * What time it is for guests in other zones when an event starts at `at` in `zone`, beside its time: *Anna 23:30 Tokyo*,
 * muted where it is outside the hours people are up, and the days on or before where it is another day. A guest's zone is
 * the one chosen under *Guests' time zones*, kept by address as no provider keeps one for a contact, or else the one the
 * events they organize are in.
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

  return (
    <div className="guest-clocks">
      <div className="guest-clocks-line">
        {away.map((g) => {
          const there = zoneOf(g)
          const { text, up, days } = clockIn(at, there, zone)
          return (
            <span key={g.address} className={up ? 'guest-clocks-time' : 'guest-clocks-time guest-clocks-late'} title={g.address}>
              {displayName(g)} {text}
              {days !== 0 && <sup>{days > 0 ? `+${days}` : `−${-days}`}</sup>} {zoneName(there)}
            </span>
          )
        })}
        <button type="button" className="link small guest-clocks-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Globe size={12} /> {t('Guests’ time zones')}
        </button>
      </div>
      {open && (
        <div className="guest-clocks-zones">
          {guests.map((g) => (
            <div key={g.address} className="guest-clocks-guest">
              <span className="guest-clocks-name" title={g.address}>
                {displayName(g)}
              </span>
              <ZonePicker label={t('Time zone of {name}', { name: displayName(g) })} value={zoneOf(g)} onChange={(z) => setGuest(g.address, z === unchosen(g) ? null : z)} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
