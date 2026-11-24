import type { Account } from '../../server/api/accounts.js'
import { ownedColor } from '../../server/colors.ts'

export const colorOf = (owned: Parameters<typeof ownedColor>[0], accounts: Account[] | null) => ownedColor(owned, accounts) ?? 'var(--accent)'

export function placeFor<P extends { id: string; hidden?: boolean }>(places: P[], preferred: (place: P) => boolean, last: string | null | undefined) {
  const shown = places.filter((p) => !p.hidden)
  const among = shown.length ? shown : places
  return among.find(preferred) ?? among.find((p) => p.id === last) ?? among[0] ?? null
}
