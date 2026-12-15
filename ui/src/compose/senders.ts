import type * as React from 'react'
import type { ChangeEvent } from 'react'
import { signatureOf, swapSignature } from './signatures'
import type { Account, Identity } from '../../../server/api/accounts.ts'
import type { Draft } from '../../../server/api/compose.ts'

type Scope = {
  accounts: Account[]
  identities: Record<string, Identity[]>
  signatures: Record<string, string>
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
}

export type Sender = { account: Account; name: string; email: string }

export function senderChoices({ accounts, identities, signatures, setDraft }: Scope) {
  const senders: Sender[] = accounts.flatMap((a) => (identities[a.id]?.length ? identities[a.id] : [{ name: a.name, email: a.email }]).map((i) => ({ account: a, ...i })))
  const senderKey = (accountId: string, email?: string) => (email && email !== accounts.find((a) => a.id === accountId)?.email ? `${accountId} ${email}` : accountId)
  const setSender = (e: ChangeEvent<HTMLSelectElement>) => sendAs(senders.find((s) => senderKey(s.account.id, s.email) === e.target.value)!)
  const sendAs = ({ account, email }: Sender) => {
    const from = email === account.email ? undefined : email
    setDraft(({ from: before, ...d }) => ({
      ...d,
      accountId: account.id,
      ...(from && { from }),
      text: swapSignature(d.text, signatureOf(signatures, d.accountId, before), signatureOf(signatures, account.id, from)),
    }))
  }
  const senderFor = (address: string) => senders.find((s) => s.email.toLowerCase() === address)
  return { senders, senderKey, setSender, sendAs, senderFor }
}
