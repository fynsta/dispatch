import type { Profile } from './pictures.ts'

// Addresses nobody reads, as GitHub's rubocop@noreply.github.com: no one's other address worth showing.
export const NO_REPLY = /(^|[.@_+-])(no-?reply|do-?not-?reply)([.@_+-]|$)/i

/**
 * The saved contacts' addresses, those of one person together: a contact's addresses are one person's, and two contacts
 * that share an address are one person too. Never the user's own.
 */
export function together(saved: Map<string, Profile>, own: Set<string | undefined> = new Set()) {
  const groupOf = new Map<string, string[]>()
  for (const [address, profile] of saved) {
    const addresses = [address, ...(profile.addresses ?? [])].map((a) => a.toLowerCase()).filter((a) => !own.has(a) && !NO_REPLY.test(a))
    const found = [...new Set(addresses.map((a) => groupOf.get(a)).filter((g): g is string[] => Boolean(g)))]
    const group = [...new Set([...found.flat(), ...addresses])]
    for (const a of group) groupOf.set(a, group)
  }
  return [...new Set(groupOf.values())].filter((g) => g.length)
}
