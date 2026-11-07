import { folderFor } from './folders.ts'
import { inMailbox, opened, type MailAccount } from './imap.ts'
import { isRobot } from '../text/addresses.ts'
import type { MessageAddressObject } from 'imapflow'

export type Contact = { name: string; address: string; weight: number }
const contactCache: Map<string, { at: number; people: Contact[] }> = new Map() // account id → { at, people }

export const forgetCorrespondents = (accountId: string) => contactCache.delete(accountId)

/** People from the newest 500 messages of Sent (recipients) and of the inbox (senders), with how often each occurs. */
export async function contacts(account: MailAccount) {
  const cached = contactCache.get(account.id)
  if (cached && cached.at > Date.now() - 15 * 60_000) return cached.people
  const people: Map<string, Contact> = new Map()
  const count = (person: MessageAddressObject, weight: number) => {
    const address = person.address?.toLowerCase()
    if (!address || address === account.email || isRobot(address)) return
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
  contactCache.set(account.id, { at: Date.now(), people: list })
  return list
}
