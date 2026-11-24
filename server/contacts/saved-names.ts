import { addressKey, named } from '../text/addresses.ts'
import { labelled } from './address-labels.ts'
import type { AddressLabels } from './address-labels.ts'

let saved: Map<string, string> = new Map()
let changed = () => {}

export const onSavedNamesChanged = (then: () => void) => void (changed = then)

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

export function fromMail<P extends { name?: string; address?: string }>(person: P): P {
  const name = person.address && saved.get(addressKey(person.address))
  return name ? (name === person.name ? person : { ...person, name }) : named(person)
}
