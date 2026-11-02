import type { ReactNode } from 'react'
import { t } from '../i18n'
import { computer } from '../platform'
import { hereZone, zoneName } from './calendar'

let zones: string[] | null = null
const allZones = () => (zones ??= (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [hereZone()])

/** Every zone to pick from, as [zone, its name], this Mac's first, and `also` among them where the system doesn't list it. */
export const zoneChoices = (also?: string): [string, string][] =>
  [...new Set([hereZone(), ...(also ? [also] : []), ...allZones()])].map((z) => {
    const named = z.replace(/_/g, ' ')
    return [z, z === hereZone() ? computer(t('{zone} (this Mac)', { zone: named })) : named]
  })

/** A zone to pick from all there are, shown by its city, or as `children` show it, such as a guest's time there. */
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
