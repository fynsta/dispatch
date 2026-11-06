// A saved contact's addresses may each carry a label, such as "Buchhaltung" for a company's accounts address. Mail,
// suggestions and the person panel name someone at such an address "Prestige - Buchhaltung". Shared by the server and
// the window.

/** Labels by lowercased address. */
export type AddressLabels = Record<string, string>

const SEPARATOR = ' - '

/** How someone is named at an address: the contact's name, then the address's label. */
export const labelled = (name: string, label: string | undefined) => (label ? (name ? `${name}${SEPARATOR}${label}` : label) : name)

/** The label in a name written by `labelled` for `name`; any other name is taken whole as the label. */
export const labelIn = (written: string, name: string) => {
  const text = written.trim()
  if (!text || text === name.trim()) return ''
  return name && text.startsWith(`${name.trim()}${SEPARATOR}`) ? text.slice(name.trim().length + SEPARATOR.length).trim() : text
}

/** `labels` trimmed, keeping only those of `addresses` that aren't empty. */
export function cleanLabels(labels: AddressLabels | undefined, addresses: string[]): AddressLabels {
  return Object.fromEntries(addresses.flatMap((a) => (labels?.[a]?.trim() ? [[a, labels[a].trim()]] : [])))
}
