import { useState, type ReactNode } from 'react'
import { locale, t } from '../i18n'
import { useCalled } from '../useCalled'
import type { Account, Storage } from '../../../server/api/accounts.ts'

// Mail hosts sell storage in 1024s: Google's 15 GB is 15 × 1024³ bytes.
const HOST_GB = 1024 ** 3

function inGB(bytes: number) {
  const n = bytes / HOST_GB
  return n.toLocaleString(locale(), { maximumFractionDigits: n < 1 ? 2 : 1 })
}

export function StorageUsed({ account, children }: { account: Account; children: ReactNode }) {
  const [storage, setStorage] = useState<Storage | null>(null)
  useCalled('GET /api/accounts/:id/storage', [{ id: account.id }], [account.id], (answer) => setStorage(answer.storage))
  if (!storage) return null
  return (
    <label className="storage-used">
      {children}
      <progress value={storage.used} max={storage.limit} />
      {t('{used} of {limit} GB', { used: inGB(storage.used), limit: inGB(storage.limit) })}
    </label>
  )
}
