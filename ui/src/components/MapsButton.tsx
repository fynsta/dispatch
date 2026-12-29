import type { ReactNode } from 'react'
import { call } from '../api'
import { useAbilities } from '../abilities'
import { browse } from '../browser'
import { t } from '../i18n'
import { mac } from '../platform'
import { googleMaps } from '../../../server/calendar/mapsLinks.ts'

export function MapsButton({ place, className, children }: { place: string; className?: string; children: ReactNode }) {
  const { tab } = useAbilities()
  const show = tab ? () => browse(googleMaps(place)) : () => void call('POST /api/maps', { place }).catch(() => {})
  return (
    <button type="button" className={className} title={mac && !tab ? t('Show in Maps') : t('Show on Google Maps')} onClick={show}>
      {children}
    </button>
  )
}
