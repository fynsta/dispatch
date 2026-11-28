import { randomUUID } from 'node:crypto'
import { readData, writeData } from '../files.ts'
import { forgetKept } from '../forget.ts'
import { getSecret, removeSecret, seal, setSealed } from '../secrets.ts'
import { handOverEach } from '../link.ts'
import { isPictogram } from './pictograms.ts'
import { isHue } from '../colors.ts'
import { t } from '../text/words.ts'
import type { Account as ApiAccount, Server } from '../api/accounts.js'

export type Account = Omit<ApiAccount, 'calendar'> & { calendar?: { url: string } | null; username?: string; imap?: Server; smtp?: Server; sieve?: Server; contacts?: unknown }

export const listAccounts = (): Account[] => readData('accounts.json', [])

handOverEach(
  'accounts',
  () =>
    listAccounts().toSorted((a, b) => Number(Boolean(a.via)) - Number(Boolean(b.via))).map((account) => ({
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

const SET_IN_DISPATCH = ['label', 'color', 'pictogram', 'calendar', 'tasks', 'contacts'] as const

export function saveAccount(account: { id?: string; email: string } & Record<string, unknown>): Account {
  const accounts = listAccounts()
  const existing = accounts.find((candidate) => candidate.id === account.id || candidate.email === account.email)
  const kept = Object.fromEntries(SET_IN_DISPATCH.map((key) => [key, existing?.[key]]))
  const saved = { ...kept, ...account, id: existing?.id ?? account.id ?? randomUUID() } as unknown as Account
  writeData('accounts.json', existing ? accounts.map((candidate) => (candidate === existing ? saved : candidate)) : [...accounts, saved])
  return saved
}

export function saveAccountWithSecret(account: Parameters<typeof saveAccount>[0], secret?: string) {
  const sealed = secret === undefined ? undefined : seal(secret)
  const saved = saveAccount(account)
  if (sealed !== undefined) setSealed(saved.id, sealed)
  return saved
}

export function updateAccount(id: string, { label, color, name, pictogram }: Partial<Pick<ApiAccount, 'label' | 'name' | 'color' | 'pictogram'>>) {
  const account = getAccount(id)
  const changes = {
    ...(typeof label === 'string' && { label: label.trim() }),
    ...(typeof name === 'string' && { name: name.trim() }),
    ...((color === null || isHue(color)) && { color }),
    ...((pictogram === null || isPictogram(pictogram)) && { pictogram }),
  }
  return saveAccount({ ...account, ...changes })
}

export function removeAccount(id: string) {
  writeData('accounts.json', listAccounts().filter((candidate) => candidate.id !== id))
  removeSecret(id)
  return forgetKept(id)
}

