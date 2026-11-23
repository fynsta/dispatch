import type * as React from 'react'
import type { ChangeEvent } from 'react'
import { signatureOf, swapSignature } from './signatures'
import type { Account, Identity } from '../../../server/api/accounts.js'
import type { Draft } from '../../../server/api/compose.js'

type Scope = {
  accounts: Account[]
  identities: Record<string, Identity[]>
  signatures: Record<string, string>
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
}

/** The From select: it lists every account's identities, and picking one sets both the account and the from address. */
export function senderChoices({ accounts, identities, signatures, setDraft }: Scope) {
  const senders = accounts.flatMap((a) => (identities[a.id]?.length ? identities[a.id] : [{ name: a.name, email: a.email }]).map((i) => ({ account: a, ...i })))
  const senderKey = (accountId: string, email?: string) => (email && email !== accounts.find((a) => a.id === accountId)?.email ? `${accountId} ${email}` : accountId)
  const setSender = (e: ChangeEvent<HTMLSelectElement>) => {
    const { account, email } = senders.find((s) => senderKey(s.account.id, s.email) === e.target.value)!
    const from = email === account.email ? undefined : email
    setDraft(({ from: before, ...d }) => ({
      ...d,
      accountId: account.id,
      ...(from && { from }),
      text: swapSignature(d.text, signatureOf(signatures, d.accountId, before), signatureOf(signatures, account.id, from)),
    }))
  }
  return { senders, senderKey, setSender }
}
