import { randomUUID } from 'node:crypto'
import { takesNoReplies } from '../text/addresses.ts'
import { listAccounts } from '../accounts/accounts.ts'
import type { Account } from '../accounts/accounts.ts'
import type { DuplicateGroup } from '../api/people.js'
import { settings, updateSettings } from '../settings.ts'
import { contentOf, duplicateGroups, inSync, mergedOf, planOf, recordId } from './duplicates.ts'
import type { ContactRecord } from './duplicates.ts'
import { savedRecords } from './pictures.ts'
import { contactPicture, lineOf, mayChange, nameOf } from './save-contact.ts'
import { contactLinks, link, linked, linkedWith, saveLinks, syncLinks, unlink } from './links.ts'
import type { Link } from './links.ts'
import { callOff, told, wait, waitingOf } from './writing.ts'
import { t } from '../text/words.ts'
import * as log from '../log.ts'

// Merges duplicate contacts: the same person saved twice, in one account or address book or in several. Copies within
// one account or book are merged into one and the others deleted, with their groups handed over. The survivor in each
// place receives everything all copies held (duplicates.ts) plus a picture if it has none, and the survivors are linked
// so links.ts keeps them in sync; no account loses a contact for another. Like other contact changes (see
// COPY-FIRST.md) a merge shows immediately, laid over the books' data, and is written later; it waits first, like
// sending, so Undo only has to call it off.
// Contacts that can't be written (LDAP, birthdays, subscribed ones, a CardDAV book without a writable address book) are
// never listed, nor are people the user marked as different.

/** How long a merge waits for Undo, in milliseconds. */
export const HOLD = 10_000

/** The contacts as they will be once waiting merges run: merged-away contacts are gone, survivors hold the merged data. */
function laidOver(records: ContactRecord[]): ContactRecord[] {
  const merging = waitingOf('edit').filter((a) => a.merge)
  const gone = new Set(merging.flatMap((a) => (a.remove ?? []).map(recordId)))
  return records
    .filter((r) => !gone.has(r.id))
    .map((r) => {
      const merge = merging.find((a) => recordId(a.place) === r.id)
      return merge ? { ...r, name: merge.name, organization: merge.organization || null, title: merge.title || null, addresses: merge.addresses, labels: merge.labels, details: merge.details ?? r.details, photo: r.photo || Boolean(merge.picture) } : r
    })
}

const idOf = (ids: string[]) => ids.toSorted().join('\n')
const groupId = (records: ContactRecord[]) => idOf(records.map((r) => r.id))

/** The groups of saved contacts that are probably one person (/api/contacts/duplicates), excluding those already in sync and those the user marked as different people. */
export async function duplicates(): Promise<DuplicateGroup[]> {
  const own = new Set(listAccounts().map((a: Account) => a.email))
  const apart = new Set(settings().notDuplicates ?? [])
  const records = await savedRecords()
  void syncLinks(records).catch(() => {})
  return duplicateGroups(laidOver(records), (a) => own.has(a) || takesNoReplies(a))
    .filter((records) => !inSync(records) && !linked(records) && !apart.has(groupId(records)))
    .map((records) => ({ id: groupId(records), records: records.map((r) => ({ ...r, where: nameOf(r.place) })) }))
}

/**
 * Merges the contacts `others` into `keep`, all from one group `duplicates` lists; `keep` wins where they differ.
 * Returns the merge id, which `undoMerge` can cancel until the merge starts, `hold` milliseconds later.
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
  // Fetched now, because the contact holding the picture may be deleted before another account receives it.
  const lacking = plan.some((p) => !p.stays.photo)
  const from = chosen.find((r) => r.photo)
  const picture = lacking && from ? await contactPicture(from.place).catch((error) => (log.warn('contacts: merging without the picture', { error }), null)) : null
  const merge = randomUUID()
  const after = Date.now() + hold
  // Survivors in several accounts are linked, unless Undo cancels the merge.
  undone.set(merge, contactLinks())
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
      labels: merged.labels,
      details: merged.details,
      remove: gone.map((r) => r.place),
      ...(picture && !stays.photo && { picture }),
      // The survivor's content at merge time, so a change made to it while the merge waits isn't lost.
      was: contentOf(stays),
      at: new Date().toISOString(),
      after,
    })
  }
  told()
  return { id: merge }
}

/** Cancels a merge that hasn't started; throws once it has. */
export function undoMerge(id: string) {
  if (!callOff((a) => a.merge === id).length) throw new Error(t('That merge is done already.'))
  const before = undone.get(id)
  if (before) saveLinks(before)
  told()
}

// The links as they were before each merge, by merge id, for Undo to restore.
const undone = new Map<string, Link[]>()

/** Stops syncing the saved contact with `address` with its copies in other accounts; they stay as they are and aren't offered as duplicates again. */
export async function stopSyncing(address: string) {
  address = address.trim().toLowerCase()
  const linkedOnes = (await savedRecords()).filter((r) => r.addresses.includes(address) && linkedWith(r.id).length)
  for (const r of linkedOnes) {
    const ids = unlink(r.id)
    if (ids) differentPeople(idOf(ids))
  }
  told()
}

/** Marks a duplicate group as different people, so it isn't listed again unless the contacts change. */
export function differentPeople(id: string) {
  updateSettings({ notDuplicates: [...new Set([...(settings().notDuplicates ?? []), id])] })
  told()
}
