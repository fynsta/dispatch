import type { Account, Identity } from '../api/accounts.js'

export const queryOf = (params: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(params).flatMap(([name, value]) => (value === undefined || value === '' ? [] : [[name, String(value)]]))).toString()

export function dispatchLink(action: string, params: Record<string, string | undefined> = {}) {
  const query = queryOf(params)
  return `dispatch://${action}${query ? `?${query}` : ''}`
}

export const messageLink = (messageId: string, address: string) => dispatchLink('message', { id: messageId, account: address })

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export function accountNamed<A extends Pick<Account, 'email' | 'label' | 'name'>>(accounts: A[], name: string) {
  return accounts.find((account) => same(account.email, name)) ?? accounts.find((account) => same(account.label ?? '', name) || same(account.name ?? '', name))
}

export function senderNamed<A extends Pick<Account, 'id' | 'email' | 'label' | 'name'>>(accounts: A[], identities: Record<string, Pick<Identity, 'email'>[]>, name: string) {
  const account = accountNamed(accounts, name)
  if (account) return { account }
  const owner = accounts.find((a) => identities[a.id]?.some((i) => same(i.email, name)))
  return owner ? { account: owner, from: name.toLowerCase() } : null
}
