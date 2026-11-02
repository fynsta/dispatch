import { t } from '../i18n'
import { computer } from '../platform'
import { hereZone, zoneName } from './calendar'

let zones: string[] | null = null
export const allZones = () => (zones ??= (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [hereZone()])

/** A zone to pick from all there are, shown by its city; this Mac's is first. */
export function ZonePicker({ label, value, onChange }: { label: string; value: string; onChange: (zone: string) => void }) {
  const named = (z: string) => z.replace(/_/g, ' ')
  return (
    <label className={value === hereZone() ? 'event-zone event-zone-here' : 'event-zone'} title={`${label}: ${named(value)}`}>
      <span className="event-zone-name" aria-hidden>
        {zoneName(value)}
      </span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {[...new Set([hereZone(), value, ...allZones()])].map((z) => (
          <option key={z} value={z}>
            {z === hereZone() ? computer(t('{zone} (this Mac)', { zone: named(z) })) : named(z)}
          </option>
        ))}
      </select>
    </label>
  )
}
