import { takesNoReplies } from '../mail/addresses.ts'
import type { Profile } from './pictures.ts'

/**
 * Groups saved contacts' addresses by person: a contact's addresses belong together, and contacts sharing an address are
 * one person. Excludes the user's own and no-reply addresses.
 */
export function together(saved: Map<string, Profile>, own: Set<string | undefined> = new Set()) {
  const groupOf = new Map<string, string[]>()
  for (const [address, profile] of saved) {
    const addresses = [address, ...(profile.addresses ?? [])].map((a) => a.toLowerCase()).filter((a) => !own.has(a) && !takesNoReplies(a))
    const found = [...new Set(addresses.map((a) => groupOf.get(a)).filter((g): g is string[] => Boolean(g)))]
    const group = [...new Set([...found.flat(), ...addresses])]
    for (const a of group) groupOf.set(a, group)
  }
  return [...new Set(groupOf.values())].filter((g) => g.length)
}
