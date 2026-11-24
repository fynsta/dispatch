import { addressKey, named } from '../text/addresses.ts'
import { labelled } from './address-labels.ts'
import type { AddressLabels } from './address-labels.ts'

// The names the user saved people under, by address, as the last read of the saved contacts (saved.ts) had them.
let saved: Map<string, string> = new Map()
let changed = () => {}

/** Calls `then` whenever a read finds the saved names changed, so mail already shown can be named again. */
export const onSavedNamesChanged = (then: () => void) => void (changed = then)

/** Takes the names of saved contacts, keyed by address, from a read of them; an address's label follows its name. */
export function keepSavedNames(contacts: Map<string, { name?: string | null; labels?: AddressLabels }>) {
  const was = saved
  saved = new Map(
    [...contacts].flatMap(([address, { name, labels }]) => {
      const shown = labelled(name?.trim() ?? '', labels?.[addressKey(address)])
      return shown ? [[addressKey(address), shown]] : []
    }),
  )
  if (saved.size !== was.size || [...saved].some(([address, name]) => was.get(address) !== name)) changed()
}

/** Someone a mail header names, by the name the user saved them under, else by the header's name tidied (`named`). */
export function fromMail<P extends { name?: string; address?: string }>(person: P): P {
  const name = person.address && saved.get(addressKey(person.address))
  return name ? (name === person.name ? person : { ...person, name }) : named(person)
}
