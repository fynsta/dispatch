import { randomUUID } from 'node:crypto'
import { readData, writeData } from '../files.ts'
import { forgetKept } from '../forget.ts'
import { getSecret, removeSecret, seal, setSealed } from '../secrets.ts'
import { handOverEach } from '../link.ts'
import { t } from '../text/words.ts'
import type { Account as ApiAccount, Server } from '../api/accounts.js'

export type Account = Omit<ApiAccount, 'calendar'> & { calendar?: { url: string } | null; username?: string; imap?: Server; smtp?: Server; sieve?: Server; contacts?: unknown }

export const listAccounts = (): Account[] => readData('accounts.json', [])

handOverEach(
  'accounts',
  () =>
    [...listAccounts().filter((account) => !account.via), ...listAccounts().filter((account) => account.via)].map((account) => ({
      id: account.id,
      body: () => (account.via ? { account } : { account, secret: getSecret(account.id) }),
    })),
  'accounts',
)

export const findAccount = (id: string | null | undefined): Account | undefined => listAccounts().find((candidate) => candidate.id === id)

export const firstOf = <A extends { id: string }>(accounts: A[], first: string | null | undefined) => accounts.toSorted((a, b) => Number(b.id === first) - Number(a.id === first))

export function getAccount(id: string): Account {
  const account = findAccount(id)
  if (!account) throw Object.assign(new Error(t('That account no longer exists.')), { code: 'NO_ACCOUNT' })
  return account
}

export function saveAccount(account: { id?: string; email: string } & Record<string, unknown>): Account {
  const accounts = listAccounts()
  const existing = accounts.find((candidate) => candidate.id === account.id || candidate.email === account.email)
  const saved = { label: existing?.label, color: existing?.color, calendar: existing?.calendar, tasks: existing?.tasks, contacts: existing?.contacts, ...account, id: existing?.id ?? account.id ?? randomUUID() } as unknown as Account
  writeData('accounts.json', existing ? accounts.map((candidate) => (candidate === existing ? saved : candidate)) : [...accounts, saved])
  return saved
}

export function saveAccountWithSecret(account: Parameters<typeof saveAccount>[0], secret?: string) {
  const sealed = secret === undefined ? undefined : seal(secret)
  const saved = saveAccount(account)
  if (sealed !== undefined) setSealed(saved.id, sealed)
  return saved
}

export function updateAccount(id: string, { label, color, name }: Partial<Pick<ApiAccount, 'label' | 'name' | 'color'>>) {
  const account = getAccount(id)
  const changes = {
    ...(typeof label === 'string' && { label: label.trim() }),
    ...(typeof name === 'string' && { name: name.trim() }),
    ...((color === null || (typeof color === 'number' && Number.isInteger(color) && color >= 0 && color < 360)) && { color }),
  }
  return saveAccount({ ...account, ...changes })
}

export function removeAccount(id: string) {
  writeData('accounts.json', listAccounts().filter((candidate) => candidate.id !== id))
  removeSecret(id)
  return forgetKept(id)
}

