import type { ReactNode } from 'react'
import { t } from '../i18n'
import { computer } from '../platform'
import { zoneName } from './calendar'
import { hereZone } from '../../../server/text/dates.ts'

let zones: string[] | null = null
const allZones = () => (zones ??= (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [hereZone()])

/** All selectable zones as [zone, name]: the local zone first, then `also` (in case the system doesn't list it), then the rest. */
export const zoneChoices = (also?: string): [string, string][] =>
  [...new Set([hereZone(), ...(also ? [also] : []), ...allZones()])].map((z) => {
    const named = z.replace(/_/g, ' ')
    return [z, z === hereZone() ? computer(t('{zone} (this Mac)', { zone: named })) : named]
  })

/** A zone select showing city names, or `children` (such as a guest's local time) in place of the label. */
export function ZonePicker({ label, value, onChange, className, title, children }: { label: string; value: string; onChange: (zone: string) => void; className?: string; title?: string; children?: ReactNode }) {
  return (
    <label className={`zone-pick ${className ?? (value === hereZone() ? 'event-zone event-zone-here' : 'event-zone')}`} title={title ?? `${label}: ${value.replace(/_/g, ' ')}`}>
      <span className="event-zone-name" aria-hidden>
        {children ?? zoneName(value)}
      </span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {zoneChoices(value).map(([z, named]) => (
          <option key={z} value={z}>
            {named}
          </option>
        ))}
      </select>
    </label>
  )
}
