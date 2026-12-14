import { Globe } from 'lucide-react'
import { useState } from 'react'
import { addressKey, displayName } from '../../../server/text/addresses.ts'
import { useCalled } from '../useCalled'
import { t } from '../i18n'
import { clockIn } from '../dates'
import { placed, useZones, whereTip } from './zones'
import { ZonePicker } from './ZonePicker'
import type { Person } from '../../../server/api/person.ts'
import type { Whereabouts } from '../../../server/api/people.ts'

export function useGuestClocks(guests: (Person & { address: string })[], at: Date, zone: string) {
  const { picked, pick } = useZones()
  const [found, setFound] = useState<Record<string, Whereabouts>>({})
  const addresses = guests.map((g) => addressKey(g.address)).join()

  useCalled('GET /api/people/zones', addresses ? [{ people: addresses }] : null, [addresses], setFound)

  const guessed = (address: string) => found[addressKey(address)]
  const whereOf = (address: string) => placed(picked, address, guessed(address))
  const zoneOf = (address: string) => whereOf(address)?.zone ?? zone
  const away = (address: string) => !clockIn(at, zoneOf(address), zone).same

  function clock(address: string) {
    const guest = guests.find((g) => addressKey(g.address) === addressKey(address))
    const there = zoneOf(address)
    const choose = (z: string) => pick(address, z, guessed(address)?.zone ?? zone)
    const label = t('Time zone of {name}', { name: guest ? displayName(guest) : address })
    const { text, up, days, same } = clockIn(at, there, zone)
    if (same)
      return (
        <ZonePicker className="guest-clock guest-clock-none" label={label} value={there} onChange={choose}>
          <Globe size={11} />
        </ZonePicker>
      )
    return (
      <ZonePicker className={up ? 'guest-clock' : 'guest-clock guest-clock-late'} label={label} value={there} onChange={choose} title={whereTip(whereOf(address)!, at)}>
        {text}
        {days !== 0 && <sup>{days > 0 ? `+${days}` : `−${-days}`}</sup>}
      </ZonePicker>
    )
  }

  return { clock, away }
}
