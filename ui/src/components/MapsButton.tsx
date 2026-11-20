import type { ReactNode } from 'react'
import { call } from '../api'
import { t } from '../i18n'
import { mac } from '../platform'

/** A button that shows `place` in Maps on a Mac, else on Google Maps. */
export function MapsButton({ place, className, children }: { place: string; className?: string; children: ReactNode }) {
  return (
    <button type="button" className={className} title={mac ? t('Show in Maps') : t('Show on Google Maps')} onClick={() => call('POST /api/maps', { place }).catch(() => {})}>
      {children}
    </button>
  )
}
