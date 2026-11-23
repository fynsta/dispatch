import type * as React from 'react'
import { useEffect, useState } from 'react'
import { call } from '../api'
import { listed, t } from '../i18n'
import { useCalled } from '../useCalled'
import { addressedTo } from '../../../server/text/addresses.ts'
import type { Account } from '../../../server/api/accounts.js'
import { useCopied } from '../clipboard'
import type { Draft } from '../../../server/api/compose.js'

/** Whether the account has a certificate or PGP key for the draft's from address, which lets it sign and encrypt. */
export function certified(accounts: Account[], d: Draft) {
  const account = accounts.find((a) => a.id === d.accountId)
  const from = (d.from ?? account?.email ?? '').toLowerCase()
  return Boolean(account?.smime?.addresses.includes(from) || account?.pgp?.addresses.includes(from))
}

type Scope = {
  accounts: Account[]
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  setStatus: (status: string) => void
}

/** Signing, encrypting and password-protecting the message, and attaching the account's PGP key. */
export function useMessageSecurity({ accounts, draft, setDraft, setStatus }: Scope) {
  // Mail from an address covered by the account's certificate or PGP key is signed unless the account settings or the
  // user opt out (the certificate's setting wins when both exist), and encrypted when the user asks.
  const own = accounts.find((a) => a.id === draft.accountId)
  const fromAddress = (draft.from ?? own?.email ?? '').toLowerCase()
  const canSign = certified(accounts, draft)
  const signing = canSign && (draft.sign ?? (own?.smime ?? own?.pgp)!.sign)
  const toggleSign = () => canSign && setDraft((d) => ({ ...d, sign: !signing }))
  const encrypting = canSign && Boolean(draft.encrypt)
  const toggleEncrypt = () => canSign && setDraft(({ protect, ...d }) => ({ ...d, encrypt: !encrypting }))

  // For recipients encryption can't reach, the message can be password-protected instead, with a generated password.
  const protecting = Boolean(draft.protect) && !encrypting
  const toggleProtect = () => setDraft(({ protect, ...d }) => (protecting ? d : { ...d, encrypt: false, protect: { password: newPassword() } }))
  const { copied, copy } = useCopied(draft.protect?.password)
  const copyPassword = () => draft.protect && copy(draft.protect.password)

  // While encrypting, asks the server (once the recipients stop changing) why some recipients can't be encrypted for;
  // with a PGP key, the composer can look up their keys.
  const [unencryptable, setUnencryptable] = useState<{ problem: string; missing: string[] } | null>(null)
  const [looked, setLooked] = useState<'looking' | number>(0)
  const lockedTo = encrypting ? addressedTo(draft).join(',') : ''
  useEffect(() => setUnencryptable(null), [lockedTo, draft.accountId, looked])
  useCalled(
    'GET /api/encryption',
    lockedTo && looked !== 'looking' ? [{ account: draft.accountId, addresses: lockedTo }] : null,
    [lockedTo, draft.accountId, looked],
    ({ problem, missing }) => setUnencryptable(problem ? { problem, missing } : null),
    { delay: 300 },
  )

  async function lookForKeys() {
    if (!unencryptable) return
    setLooked('looking')
    const { found } = await call('POST /api/keys/lookup', { addresses: unencryptable.missing }).catch(() => ({ found: [] as string[] }))
    setStatus(found.length ? t('Found the key of {addresses}', { addresses: listed(found) }) : t('Found no key for them'))
    setLooked(Date.now())
  }

  // The account's PGP public key can be attached as a .asc file for recipients whose apps don't read the Autocrypt header.
  const keyHere = Boolean(own?.pgp?.addresses.includes(fromAddress))
  const attachedKey = draft.attachments.find((a) => a.contentType === 'application/pgp-keys')
  async function toggleKey() {
    if (attachedKey) return setDraft((d) => ({ ...d, attachments: d.attachments.filter((a) => a !== attachedKey) }))
    const { key } = await call('GET /api/accounts/:id/pgp/public', { id: draft.accountId }).catch(() => ({ key: null }))
    if (key) setDraft((d) => ({ ...d, attachments: [...d.attachments, { filename: `${fromAddress}.asc`, contentType: 'application/pgp-keys', size: key.length, content: btoa(key) }] }))
  }

  /** What the message is sent with: signed, encrypted or protected as set here. */
  const sealing: Partial<Draft> = { ...(canSign && { sign: signing }), encrypt: encrypting || undefined, protect: protecting ? draft.protect : undefined }

  return {
    own, fromAddress, canSign, signing, toggleSign, encrypting, toggleEncrypt, protecting, toggleProtect, copied, copyPassword,
    unencryptable, looked, lookForKeys, keyHere, attachedKey, toggleKey, sealing,
  }
}

const UNMISTAKABLE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** A password that is easy to read out or type: 16 unambiguous letters and digits in groups of four. */
function newPassword() {
  const characters = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => UNMISTAKABLE[b % UNMISTAKABLE.length]).join('')
  return characters.match(/.{4}/g)!.join('-')
}
