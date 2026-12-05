import { windowsZones } from './data/windows-zones.js'
import { knownZone } from '../text/zones.ts'

export const ianaZone = (name: string | null | undefined) => (!name ? null : knownZone(name) ? name : ((windowsZones as Record<string, string>)[name] ?? null))
