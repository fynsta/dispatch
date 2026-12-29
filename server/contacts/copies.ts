import { findAccount, getAccount } from '../accounts/accounts.ts'
import type { Account } from '../accounts/accounts.ts'
import { storedSetting, updateSettings } from '../settings.ts'
import { t } from '../text/words.ts'
import { addressKey } from '../text/addresses.ts'
import * as log from '../log.ts'
import type { ContactRecord, Where } from '../api/people.ts'
import { link } from './links.ts'
import { forget, recordAt, savedContacts, savedRecords } from './saved.ts'
import { contactPicture, lineOf, mayChange, placeName } from './save-contact.ts'
import { sourceOf } from './sources.ts'
import type { Fields } from './sources.ts'
import { doer, say, told, wait, waitingOf } from './writing.ts'

type CopyAction = Fields & { place: { account: string }; from: Where; address: string }

const APART = 'keptApart'
const apart = () => storedSetting<string[]>(APART) ?? []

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

async function recordOf(address: string) {
  const from = (await savedContacts()).get(address)?.place
  return from?.contact ? recordAt(from) : undefined
}

const fieldsOf = ({ name, organization, title, addresses, labels, details }: ContactRecord): Fields => ({ name, organization: organization ?? '', title: title ?? '', addresses, labels, details })

export async function keepCopy(address: string, accountId: string) {
  address = addressKey(address)
  const record = await recordOf(address)
  if (!record) throw new Error(t('{name} isn’t among your saved contacts.', { name: address }))
  if (!(await copyPlaces(address, record.addresses, [accountId])).length) throw new Error(t('{place} has {name} already.', { place: placeName({ account: accountId }), name: record.name || address }))
  const place = { account: accountId }
  await mayChange(place, { addresses: record.addresses, details: record.details })
  wait({ kind: 'copy', line: lineOf(place), place, from: record.place, address, ...fieldsOf(record) })
  told()
}

export async function copyFromElsewhere(account: Account, address: string): Promise<string | undefined> {
  const record = await recordOf(address)
  return record && record.place.account !== account.id ? copyInto(account, record.place, fieldsOf(record)) : undefined
}

async function copyInto(account: Account, from: Where, fields: Fields) {
  const source = sourceOf(account)
  if (!source) throw new Error(t('Only Google and Microsoft accounts have contacts Dispatch can add to.'))
  const contact = await source.save(account, fields)
  link([from, { account: account.id, contact }])
  const picture = await contactPicture(from).catch(() => null)
  if (picture) await source.setPhoto(account, contact, picture).catch((error) => log.warn('contacts: made a copy without its picture', { account: account.id, error }))
  forget(account.id)
  log.info('contacts: kept a copy of a contact in another account', { account: account.id })
  return contact
}

export function keepApart(address: string, accounts: string[]) {
  address = addressKey(address)
  updateSettings({ [APART]: [...new Set([...apart(), ...accounts.map((id) => `${address} ${id}`)])] })
  told()
}

doer<CopyAction>('copy', {
  where: (action) => placeName(action.place),
  run: ({ place, from, ...fields }) => copyInto(getAccount(place.account), from, fields),
  refused: (action, error) => say(t('Couldn’t keep a copy of {name} in {place}: {error}', { name: action.name || action.address, place: placeName(action.place), error: error.message })),
})
