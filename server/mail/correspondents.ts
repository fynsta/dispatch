import { folderFor } from './folders.ts'
import { inMailbox, opened, type MailAccount } from './imap.ts'
import type { MessageAddressObject } from 'imapflow'
import { expiring } from '../expiring.ts'
import { addressKey } from '../text/addresses.ts'
import { MINUTE_MS } from '../text/dates.ts'

export type Contact = { name: string; address: string; weight: number }
const contactCache = expiring<string, Contact[]>(15 * MINUTE_MS)

export const forgetCorrespondents = (accountId: string) => contactCache.delete(accountId)

export async function contacts(account: MailAccount) {
  const cached = contactCache.get(account.id)
  if (cached) return cached
  const people: Map<string, Contact> = new Map()
  const count = (person: MessageAddressObject, weight: number) => {
    const address = addressKey(person.address)
    if (!address) return
    const known = people.get(address) ?? { name: '', address, weight: 0 }
    known.name ||= person.name ?? ''
    known.weight += weight
    people.set(address, known)
  }
  const recent = async (path: string | undefined) =>
    path
      ? inMailbox(account, path, async (client) =>
          opened(client).exists ? client.fetchAll(`${Math.max(1, opened(client).exists - 499)}:*`, { envelope: true }) : [],
        )
      : []
  for (const m of await recent(await folderFor(account, 'sent'))) [...(m.envelope?.to ?? []), ...(m.envelope?.cc ?? [])].forEach((p) => count(p, 3))
  for (const m of await recent('INBOX')) (m.envelope?.from ?? []).forEach((p) => count(p, 1))
  const list = [...people.values()]
  contactCache.set(account.id, list)
  return list
}
