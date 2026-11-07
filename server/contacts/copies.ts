import { getAccount, listAccounts } from '../accounts/accounts.ts'
import { settings, updateSettings } from '../settings.ts'
import { t } from '../text/words.ts'
import * as log from '../log.ts'
import type { Where } from './duplicates.ts'
import { link } from './links.ts'
import { forget, recordAt, savedContacts, savedRecords } from './pictures.ts'
import { contactPicture, lineOf, mayChange, nameOf } from './save-contact.ts'
import { sourceOf } from './sources.ts'
import type { Fields } from './sources.ts'
import { doer, say, told, wait, waitingOf } from './writing.ts'

// Keep a copy: someone saved in one place whose mail also comes to an account with contacts of its own, which has no
// contact for them, is offered a copy there. The copy is linked to the contact, so links.ts keeps the two in sync.
// Keep apart turns the offer down for good for that account.

type CopyAction = Fields & { place: { account: string }; from: Where; address: string }

/** Settings key of the offers turned down, each `${address} ${account id}`. */
const APART = 'keptApart'
const apart = (): string[] => settings()[APART] ?? []

/**
 * The accounts among `mailIn` (where mail with them is) that are offered a copy of the saved contact with `address`:
 * those with contacts of their own that hold no contact with any of `addresses`, aren't being copied to, and weren't
 * turned down. None while the contact itself waits to be written, as a copy is linked to it by its id.
 */
export async function copyPlaces(address: string, addresses: string[], mailIn: string[]): Promise<string[]> {
  const contact = (await savedContacts()).get(address)
  if (!contact?.place?.contact) return []
  const theirs = new Set(addresses)
  const holding = new Set((await savedRecords()).filter((r) => r.addresses.some((a) => theirs.has(a))).flatMap((r) => r.place.account ?? []))
  if (contact.place.account) holding.add(contact.place.account)
  const copying = new Set(waitingOf('copy').filter((a) => theirs.has(a.address)).map((a) => a.place.account))
  const declined = new Set(apart().filter((k) => k.startsWith(`${address} `)).map((k) => k.slice(address.length + 1)))
  return mailIn.filter((id) => !holding.has(id) && !copying.has(id) && !declined.has(id) && hasContacts(id))
}

const hasContacts = (accountId: string) => {
  const account = listAccounts().find((a) => a.id === accountId)
  return Boolean(account && sourceOf(account))
}

/** Queues a copy of the saved contact with `address` in the account, linked to it. Throws at once when the account lacks the permission, so it can be requested. */
export async function keepCopy(address: string, accountId: string) {
  address = String(address ?? '').trim().toLowerCase()
  const from = (await savedContacts()).get(address)?.place
  const record = from?.contact ? await recordAt(from) : undefined
  if (!from || !record) throw new Error(t('{name} isn’t among your saved contacts.', { name: address }))
  if (!(await copyPlaces(address, record.addresses, [accountId])).length) throw new Error(t('{place} has {name} already.', { place: nameOf({ account: accountId }), name: record.name || address }))
  const place = { account: accountId }
  await mayChange(place, { addresses: record.addresses, details: record.details })
  const { name, organization, title, addresses, labels, details } = record
  wait({ kind: 'copy', line: lineOf(place), place, from, address, name, organization: organization ?? '', title: title ?? '', addresses, labels, details })
  told()
}

/** Turns down copying the contact with `address` to each of `accounts`; they aren't offered again. */
export function keepApart(address: string, accounts: string[]) {
  address = String(address ?? '').trim().toLowerCase()
  updateSettings({ [APART]: [...new Set([...apart(), ...accounts.map((id) => `${address} ${id}`)])] })
  told()
}

doer<CopyAction>('copy', {
  where: (action) => nameOf(action.place),
  async run({ place, from, address, ...fields }) {
    const account = getAccount(place.account)
    const source = sourceOf(account)
    if (!source) throw new Error(t('Only Google and Microsoft accounts have contacts Dispatch can add to.'))
    const contact = await source.save(account, { address, name: fields.name, organization: fields.organization })
    // Linked before it is read again, so it is never offered as a duplicate.
    link([from, { account: account.id, contact }])
    await source.edit(account, contact, fields)
    const picture = await contactPicture(from).catch(() => null)
    if (picture) await source.setPhoto(account, contact, picture)
    forget(account.id)
    log.info('contacts: kept a copy of a contact in another account', { account: account.id })
  },
  refused: (action, error) => say(t('Could not keep a copy of {name} in {place}: {error}', { name: action.name || action.address, place: nameOf(action.place), error: error.message })),
})
