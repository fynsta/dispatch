import { Globe } from 'lucide-react'
import { useState } from 'react'
import { displayName, type Person } from '../api'
import { t } from '../i18n'
import { clockIn, wallOf, zoneName } from './calendar'
import { useZones } from './zones'
import { ZonePicker } from './ZonePicker'

/**
 * What time it is for guests in other zones when an event starts at `at` in `zone`, beside its time: *Anna 23:30 Tokyo*,
 * muted where it is outside the hours people are up, and a day on or before where it is another day. A guest's zone is
 * chosen here, under *Guests' time zones*, and kept by address, as no provider keeps one for a contact; those in the
 * event's zone have none.
 */
export function GuestClocks({ guests, at, zone }: { guests: (Person & { address: string })[]; at: Date; zone: string }) {
  const { guests: zones, setGuest } = useZones()
  const [open, setOpen] = useState(false)
  const here = wallOf(at, zone)
  const away = guests.filter((g) => {
    const there = zones[g.address.toLowerCase()]
    const wall = there && wallOf(at, there)
    return wall && (wall.date !== here.date || wall.time !== here.time)
  })

  return (
    <div className="guest-clocks">
      <div className="guest-clocks-line">
        {away.map((g) => {
          const there = zones[g.address.toLowerCase()]
          const { text, up, days } = clockIn(at, there, zone)
          return (
            <span key={g.address} className={up ? 'guest-clocks-time' : 'guest-clocks-time guest-clocks-late'} title={g.address}>
              {displayName(g)} {text}
              {days !== 0 && <sup>{days > 0 ? '+1' : '−1'}</sup>} {zoneName(there)}
            </span>
          )
        })}
        <button type="button" className="link small guest-clocks-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Globe size={12} /> {away.length ? t('Time zones') : t('Guests’ time zones')}
        </button>
      </div>
      {open && (
        <div className="guest-clocks-zones">
          {guests.map((g) => (
            <div key={g.address} className="guest-clocks-guest">
              <span className="guest-clocks-name" title={g.address}>
                {displayName(g)}
              </span>
              <ZonePicker label={t('Time zone of {name}', { name: displayName(g) })} value={zones[g.address.toLowerCase()] ?? zone} onChange={(z) => setGuest(g.address, z === zone ? null : z)} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
