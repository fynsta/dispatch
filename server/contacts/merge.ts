import { listAccounts } from '../accounts/accounts.ts'
import type { Account } from '../accounts/accounts.ts'
import type { DuplicateGroup } from '../api/people.js'
import { duplicateGroups, mergedOf, recordId } from './duplicates.ts'
import type { ContactRecord } from './duplicates.ts'
import { savedRecords } from './pictures.ts'
import { lineOf, mayChange, nameOf } from './save-contact.ts'
import { NO_REPLY } from './together.ts'
import { callOff, told, wait, waitingOf } from './writing.ts'
import { t } from '../words.ts'

// Merge duplicate contacts: the same person saved twice, in one account or address book or in several. One of them is kept
// and written everything the others held (duplicates.ts), and the others are deleted once it is. Like the other changes to
// contacts (see COPY-FIRST.md) it shows at once, laid over what the books have, and is done behind, but it waits a while
// first, as sending does, so that Undo only calls it off. Contacts that can't be written (LDAP, birthdays, subscribed
// ones, a CardDAV book without an address book to write to) are never listed.

/** How long a merge waits, in milliseconds, for Undo. */
export const HOLD = 10_000

/** What waiting merges have done to the contacts as they were read: those they delete are gone, the one they keep has it all. */
function laidOver(records: ContactRecord[]): ContactRecord[] {
  const merging = waitingOf('edit').filter((a) => a.remove?.length)
  const gone = new Set(merging.flatMap((a) => a.remove.map(recordId)))
  return records
    .filter((r) => !gone.has(r.id))
    .map((r) => {
      const merge = merging.find((a) => recordId(a.place) === r.id)
      return merge ? { ...r, name: merge.name, organization: merge.organization || null, title: merge.title || null, addresses: merge.addresses, details: merge.details ?? r.details } : r
    })
}

/** The saved contacts that are probably one person, as /api/contacts/duplicates lists them, each with where it is kept. */
export async function duplicates(): Promise<DuplicateGroup[]> {
  const own = new Set(listAccounts().map((a: Account) => a.email))
  const groups = duplicateGroups(laidOver(await savedRecords()), (a) => own.has(a) || NO_REPLY.test(a))
  return groups.map((records) => ({ id: records.map((r) => r.id).toSorted().join('\n'), records: records.map((r) => ({ ...r, where: nameOf(r.place) })) }))
}

/**
 * Keeps the contact `keep` and merges the contacts `others` into it, all of them of one group `duplicates` lists. Returns
 * the ID of the merge, which `undoMerge` takes back until it is done, `hold` milliseconds on.
 */
export async function mergeContacts(keep: string, others: string[], hold = HOLD) {
  const ids = [keep, ...others]
  if (!others.length || new Set(ids).size !== ids.length) throw new Error(t('Pick the contacts to merge.'))
  const group = (await duplicates()).find((g) => ids.every((id) => g.records.some((r) => r.id === id)))
  if (!group) throw new Error(t('These contacts have changed since; look at the duplicates again.'))
  const [kept, ...going] = ids.map((id) => group.records.find((r) => r.id === id) as ContactRecord)
  const merged = mergedOf([kept, ...going])
  await mayChange(kept.place, { addresses: merged.addresses, details: merged.details })
  for (const other of going) await mayChange(other.place)
  const id = wait({
    kind: 'edit',
    line: lineOf(kept.place),
    place: kept.place,
    address: kept.addresses[0] ?? merged.addresses[0] ?? '',
    name: merged.name,
    organization: merged.organization,
    title: merged.title,
    addresses: merged.addresses,
    details: merged.details,
    remove: going.map((r) => r.place),
    after: Date.now() + hold,
  })
  told()
  return { id }
}

/** Calls a merge off that hasn't begun; it is too late once it has. */
export function undoMerge(id: string) {
  if (!callOff((a) => a.id === id).length) throw new Error(t('That merge is done already.'))
  told()
}
