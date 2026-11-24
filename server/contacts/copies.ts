import { findAccount, getAccount } from '../accounts/accounts.ts'
import { settings, updateSettings } from '../settings.ts'
import { t } from '../text/words.ts'
import { addressKey } from '../text/addresses.ts'
import * as log from '../log.ts'
import type { Where } from './duplicates.ts'
import { link } from './links.ts'
import { forget, recordAt, savedContacts, savedRecords } from './saved.ts'
import { contactPicture, lineOf, mayChange, placeName } from './save-contact.ts'
import { sourceOf } from './sources.ts'
import type { Fields } from './sources.ts'
import { doer, say, told, wait, waitingOf } from './writing.ts'

type CopyAction = Fields & { place: { account: string }; from: Where; address: string }

const APART = 'keptApart'
const apart = (): string[] => settings()[APART] ?? []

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
  const account = findAccount(accountId)
  return Boolean(account && sourceOf(account))
}

export async function keepCopy(address: string, accountId: string) {
  address = addressKey(address)
  const from =(await savedContacts()).get(address)?.place
  const record = from?.contact ? await recordAt(from) : undefined
  if (!from || !record) throw new Error(t('{name} isn’t among your saved contacts.', { name: address }))
  if (!(await copyPlaces(address, record.addresses, [accountId])).length) throw new Error(t('{place} has {name} already.', { place: placeName({ account: accountId }), name: record.name || address }))
  const place = { account: accountId }
  await mayChange(place, { addresses: record.addresses, details: record.details })
  const { name, organization, title, addresses, labels, details } = record
  wait({ kind: 'copy', line: lineOf(place), place, from, address, name, organization: organization ?? '', title: title ?? '', addresses, labels, details })
  told()
}

export function keepApart(address: string, accounts: string[]) {
  address = addressKey(address)
  updateSettings({ [APART]: [...new Set([...apart(), ...accounts.map((id) => `${address} ${id}`)])] })
  told()
}

doer<CopyAction>('copy', {
  where: (action) => placeName(action.place),
  async run({ place, from, address, ...fields }) {
    const account = getAccount(place.account)
    const source = sourceOf(account)
    if (!source) throw new Error(t('Only Google and Microsoft accounts have contacts Dispatch can add to.'))
    const contact = await source.save(account, { address, name: fields.name, organization: fields.organization })
    link([from, { account: account.id, contact }])
    await source.edit(account, contact, fields)
    const picture = await contactPicture(from).catch(() => null)
    if (picture) await source.setPhoto(account, contact, picture)
    forget(account.id)
    log.info('contacts: kept a copy of a contact in another account', { account: account.id })
  },
  refused: (action, error) => say(t('Couldn’t keep a copy of {name} in {place}: {error}', { name: action.name || action.address, place: placeName(action.place), error: error.message })),
})
