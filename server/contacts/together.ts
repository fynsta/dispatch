import { isRobot } from '../text/addresses.ts'
import type { Profile } from './sources.ts'

export const addressesOfProfile = (address: string, profile: Profile, own: Set<string | undefined>) =>
  [address, ...(profile.addresses ?? [])].map((a) => a.toLowerCase()).filter((a) => !own.has(a) && !isRobot(a))

export function together(saved: Map<string, Profile>, own: Set<string | undefined> = new Set()) {
  const groupOf = new Map<string, string[]>()
  for (const [address, profile] of saved) {
    const addresses = addressesOfProfile(address, profile, own)
    const found = [...new Set(addresses.map((a) => groupOf.get(a)).filter((g): g is string[] => Boolean(g)))]
    const group = [...new Set([...found.flat(), ...addresses])]
    for (const a of group) groupOf.set(a, group)
  }
  return [...new Set(groupOf.values())].filter((g) => g.length)
}
