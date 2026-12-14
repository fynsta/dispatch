import type { AddressLabels } from '../api/people.ts'

const SEPARATOR = ' - '

export const labelled = (name: string, label: string | undefined) => (label ? (name ? `${name}${SEPARATOR}${label}` : label) : name)

export const labelIn = (written: string, name: string) => {
  const text = written.trim()
  if (!text || text === name.trim()) return ''
  return name && text.startsWith(`${name.trim()}${SEPARATOR}`) ? text.slice(name.trim().length + SEPARATOR.length).trim() : text
}

export function cleanLabels(labels: AddressLabels | undefined, addresses: string[]): AddressLabels {
  return Object.fromEntries(addresses.flatMap((a) => (labels?.[a]?.trim() ? [[a, labels[a].trim()]] : [])))
}
