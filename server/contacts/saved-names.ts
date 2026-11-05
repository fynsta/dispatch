import { named } from '../mail/addresses.ts'

// The names the user saved people under, by address, as the last read of the saved contacts (pictures.ts) had them.
let saved: Map<string, string> = new Map()

/** Takes the names of saved contacts, keyed by address, from a read of them. */
export function keepSavedNames(contacts: Map<string, { name?: string | null }>) {
  saved = new Map([...contacts].flatMap(([address, { name }]) => (name?.trim() ? [[address.toLowerCase(), name.trim()]] : [])))
}

/** Someone a mail header names, by the name the user saved them under, else by the header's name tidied (`named`). */
export function fromMail<P extends { name?: string; address?: string }>(person: P): P {
  const name = person.address && saved.get(person.address.toLowerCase())
  return name ? (name === person.name ? person : { ...person, name }) : named(person)
}
