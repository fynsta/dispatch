import type { Account } from '../../server/api/accounts.js'
import { ownedColor } from '../../server/colors.ts'

/** A calendar's or task list's color: its own, else its account's, else the accent. */
export const colorOf = (owned: Parameters<typeof ownedColor>[0], accounts: Account[] | null) => ownedColor(owned, accounts) ?? 'var(--accent)'

/**
 * Where something new goes among the calendars or task lists that can take it: the `preferred` one, else the one used
 * `last`, else the first; among the shown ones while there are any.
 */
export function placeFor<P extends { id: string; hidden?: boolean }>(places: P[], preferred: (place: P) => boolean, last: string | null | undefined) {
  const shown = places.filter((p) => !p.hidden)
  const among = shown.length ? shown : places
  return among.find(preferred) ?? among.find((p) => p.id === last) ?? among[0] ?? null
}
