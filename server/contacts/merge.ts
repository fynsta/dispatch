import { randomUUID } from 'node:crypto'
import { addressKey, isRobot } from '../text/addresses.ts'
import { listAccounts } from '../accounts/accounts.ts'
import type { Account } from '../accounts/accounts.ts'
import type { DuplicateGroup } from '../api/people.ts'
import { storedSetting, updateSettings } from '../settings.ts'
import { contentOf, duplicateGroups, inSync, mergedOf, planOf, recordId } from './duplicates.ts'
import type { ContactRecord } from '../api/people.ts'
import { savedRecords } from './saved.ts'
import { contactPicture, lineOf, mayChange, placeName } from './save-contact.ts'
import { contactLinks, link, linked, linkedWith, saveLinks, syncLinks, unlink } from './links.ts'
import type { Link } from './links.ts'
import { callOff, told, wait, waitingOf } from './writing.ts'
import { t } from '../text/words.ts'
import * as log from '../log.ts'
import { SECOND_MS } from '../text/dates.ts'

const UNDO_WINDOW = 10 * SECOND_MS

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
const notDuplicates = () => storedSetting<string[]>('notDuplicates') ?? []

export async function duplicates(): Promise<DuplicateGroup[]> {
  const own = new Set(listAccounts().map((a: Account) => a.email))
  const apart = new Set(notDuplicates())
  const records = await savedRecords()
  void syncLinks(records).catch(() => {})
  return duplicateGroups(laidOver(records), (a) => own.has(a) || isRobot(a))
    .filter((records) => !inSync(records) && !linked(records) && !apart.has(groupId(records)))
    .map((records) => ({ id: groupId(records), records: records.map((r) => ({ ...r, where: placeName(r.place) })) }))
}

export async function mergeContacts(keep: string, others: string[], hold = UNDO_WINDOW) {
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
  const lacking = plan.some((p) => !p.stays.photo)
  const from = chosen.find((r) => r.photo)
  const picture = lacking && from ? await contactPicture(from.place).catch((error) => (log.warn('contacts: merging without the picture', { error }), null)) : null
  const merge = randomUUID()
  const after = Date.now() + hold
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
      was: contentOf(stays),
      at: new Date().toISOString(),
      after,
    })
  }
  told()
  return { id: merge }
}

export function undoMerge(id: string) {
  if (!callOff((a) => a.merge === id).length) throw new Error(t('That merge is done already.'))
  const before = undone.get(id)
  if (before) saveLinks(before)
  told()
}

const undone = new Map<string, Link[]>()

export async function stopSyncing(address: string) {
  address = addressKey(address)
  const linkedOnes = (await savedRecords()).filter((r) => r.addresses.includes(address) && linkedWith(r.id).length)
  for (const r of linkedOnes) {
    const ids = unlink(r.id)
    if (ids) differentPeople(idOf(ids))
  }
  told()
}

export function differentPeople(id: string) {
  updateSettings({ notDuplicates: [...new Set([...notDuplicates(), id])] })
  told()
}
