import { randomUUID } from 'node:crypto'
import { listAccounts } from '../accounts/accounts.ts'
import type { Account } from '../accounts/accounts.ts'
import type { DuplicateGroup } from '../api/people.js'
import { settings, updateSettings } from '../settings.ts'
import { contentOf, duplicateGroups, inSync, mergedOf, planOf, recordId } from './duplicates.ts'
import type { ContactRecord } from './duplicates.ts'
import { savedRecords } from './pictures.ts'
import { contactPicture, lineOf, mayChange, nameOf } from './save-contact.ts'
import { NO_REPLY } from './together.ts'
import { link, linked, linkedWith, linksNow, putBack, syncLinks, unlink } from './links.ts'
import type { Link } from './links.ts'
import { callOff, told, wait, waitingOf } from './writing.ts'
import { t } from '../words.ts'

// Merge duplicate contacts: the same person saved twice, in one account or address book or in several. Copies in one
// account or book are merged into one there and the others deleted, handing it their groups; the one left in each is
// given everything all of them held (duplicates.ts) and a picture where it has none, and they are linked, to be kept in
// sync from then on (links.ts), so no account loses a contact for another. Like the other changes to contacts (see COPY-FIRST.md) it shows at once, laid over what
// the books have, and is done behind, but it waits a while first, as sending does, so that Undo only calls it off.
// Contacts that can't be written (LDAP, birthdays, subscribed ones, a CardDAV book without an address book to write to)
// are never listed, nor people the user said are different.

/** How long a merge waits, in milliseconds, for Undo. */
export const HOLD = 10_000

/** What waiting merges have done to the contacts as they were read: those they delete are gone, those they change have it all. */
function laidOver(records: ContactRecord[]): ContactRecord[] {
  const merging = waitingOf('edit').filter((a) => a.merge)
  const gone = new Set(merging.flatMap((a) => (a.remove ?? []).map(recordId)))
  return records
    .filter((r) => !gone.has(r.id))
    .map((r) => {
      const merge = merging.find((a) => recordId(a.place) === r.id)
      return merge ? { ...r, name: merge.name, organization: merge.organization || null, title: merge.title || null, addresses: merge.addresses, details: merge.details ?? r.details, photo: r.photo || Boolean(merge.picture) } : r
    })
}

const idOf = (ids: string[]) => ids.toSorted().join('\n')
const groupId = (records: ContactRecord[]) => idOf(records.map((r) => r.id))

/**
 * The saved contacts that are probably one person, as /api/contacts/duplicates lists them, each with where it is kept;
 * not those in sync already, nor those the user said are different people.
 */
export async function duplicates(): Promise<DuplicateGroup[]> {
  const own = new Set(listAccounts().map((a: Account) => a.email))
  const apart = new Set(settings().notDuplicates ?? [])
  const records = await savedRecords()
  void syncLinks(records).catch(() => {})
  return duplicateGroups(laidOver(records), (a) => own.has(a) || NO_REPLY.test(a))
    .filter((records) => !inSync(records) && !linked(records) && !apart.has(groupId(records)))
    .map((records) => ({ id: groupId(records), records: records.map((r) => ({ ...r, where: nameOf(r.place) })) }))
}

/**
 * Merges the contacts `others` with `keep`, all of one group `duplicates` lists, `keep` coming first where they differ.
 * Returns the merge's ID, which `undoMerge` takes back until it begins, `hold` milliseconds on.
 */
export async function mergeContacts(keep: string, others: string[], hold = HOLD) {
  const ids = [keep, ...others]
  if (!others.length || new Set(ids).size !== ids.length) throw new Error(t('Pick the contacts to merge.'))
  const group = (await duplicates()).find((g) => ids.every((id) => g.records.some((r) => r.id === id)))
  if (!group) throw new Error(t('These contacts have changed since; look at the duplicates again.'))
  const chosen = ids.map((id) => group.records.find((r) => r.id === id) as ContactRecord)
  const merged = mergedOf(chosen)
  const plan = planOf(chosen)
  for (const { stays, gone } of plan) {
    await mayChange(stays.place, { addresses: merged.addresses, details: merged.details })
    for (const other of gone) await mayChange(other.place)
  }
  // Read now, as the contact it is on may be deleted before another account is given it.
  const lacking = plan.some((p) => !p.stays.photo)
  const from = chosen.find((r) => r.photo)
  const picture = lacking && from ? await contactPicture(from.place) : null
  const merge = randomUUID()
  const after = Date.now() + hold
  // The copies left in several accounts are kept in sync from now on, unless Undo takes the merge back.
  undone.set(merge, linksNow())
  const linkId = plan.length > 1 ? link(plan.map((p) => p.stays.place)) : undefined
  for (const { stays, gone } of plan) {
    wait({
      kind: 'edit',
      merge,
      ...(linkId && { link: linkId }),
      line: lineOf(stays.place),
      place: stays.place,
      address: stays.addresses[0] ?? merged.addresses[0] ?? '',
      name: merged.name,
      organization: merged.organization,
      title: merged.title,
      addresses: merged.addresses,
      details: merged.details,
      remove: gone.map((r) => r.place),
      ...(picture && !stays.photo && { picture }),
      // What it held as you merged, for a change made to it while the merge waits for Undo to stay.
      was: contentOf(stays),
      at: new Date().toISOString(),
      after,
    })
  }
  told()
  return { id: merge }
}

/** Calls a merge off that hasn't begun; it is too late once it has. */
export function undoMerge(id: string) {
  if (!callOff((a) => a.merge === id).length) throw new Error(t('That merge is done already.'))
  const was = undone.get(id)
  if (was) putBack(was)
  told()
}

// The links as they were before each merge, by its ID, for Undo to put back.
const undone = new Map<string, Link[]>()

/**
 * Stops keeping the saved contact with `address` in sync with its copies in other accounts: each stays as it is, and they
 * aren't offered as duplicates again while they stay so.
 */
export async function stopSyncing(address: string) {
  address = address.trim().toLowerCase()
  const linkedOnes = (await savedRecords()).filter((r) => r.addresses.includes(address) && linkedWith(r.id).length)
  for (const r of linkedOnes) {
    const ids = unlink(r.id)
    if (ids) differentPeople(idOf(ids))
  }
  told()
}

/** Remembers that the contacts of a group are different people, so it is no longer listed while they stay as they are. */
export function differentPeople(id: string) {
  updateSettings({ notDuplicates: [...new Set([...(settings().notDuplicates ?? []), id])] })
  told()
}
