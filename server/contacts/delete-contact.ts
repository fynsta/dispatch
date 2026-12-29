import { addressKey } from '../text/addresses.ts'
import { t } from '../text/words.ts'
import type { Where } from '../api/people.ts'
import { recordId } from './duplicates.ts'
import { linkedWith } from './links.ts'
import { savedContacts, savedRecords } from './saved.ts'
import { lineOf, mayChange, placeName, removeAt } from './save-contact.ts'
import { callOff, callOffTogether, doer, say, told, UNDO_WINDOW, waitTogether } from './writing.ts'

type DeleteAction = { place: Where; addresses: string[]; name: string; after: number }

export async function deleteContact(address: string, hold = UNDO_WINDOW) {
  address = addressKey(address)
  for (const { place } of await contactAndCopies(address)) await mayChange(place)
  const deleting = await contactAndCopies(address)
  callOff((a) => a.kind === 'copy' && recordId(a.from) === recordId(deleting[0].place))
  const after = Date.now() + hold
  const id = waitTogether(deleting.map((part) => ({ kind: 'delete', line: lineOf(part.place), ...part, after })))
  told()
  return { id }
}

async function contactAndCopies(address: string) {
  const contact = (await savedContacts()).get(address)
  if (!contact?.place) throw new Error(t('{name} isn’t among your saved contacts.', { name: address }))
  const { place, addresses = [] } = contact
  const name = contact.name || address
  const records = new Map((await savedRecords()).map((r) => [r.id, r]))
  if (place.contact && !records.has(recordId(place))) throw new Error(t('{book} is read-only.', { book: placeName(place) }))
  const copies = linkedWith(recordId(place)).flatMap((copy) => records.get(recordId(copy)) ?? [])
  return [{ place, addresses: [address, ...addresses], name }, ...copies.map((copy) => ({ place: copy.place, addresses: copy.addresses, name }))]
}

export function undoDelete(id: string) {
  if (!callOffTogether(id)) throw new Error(t('That contact is deleted already.'))
  told()
}

doer<DeleteAction>('delete', {
  where: (action) => placeName(action.place),
  run: ({ place, addresses }) => removeAt(place, addresses[0]),
  refused: ({ place, name }, error) => say(t('Couldn’t delete {name} from {place}: {error}', { name, place: placeName(place), error: error.message })),
})
