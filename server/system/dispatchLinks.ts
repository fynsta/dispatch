import type { Account, Identity } from '../api/accounts.js'

/*
 * Building dispatch: links, which ui/src/links.ts reads, for the server and the window alike. The `dispatch` command
 * (cli.ts) runs this module outside the app's asar, so only types may be imported.
 */

/** An address's query of the params that are set and not empty, as the window's calls and dispatch: links write it. */
export const queryOf = (params: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(params).flatMap(([name, value]) => (value === undefined || value === '' ? [] : [[name, String(value)]]))).toString()

/** The dispatch: link to `action`, with the params that are set. */
export function dispatchLink(action: string, params: Record<string, string | undefined> = {}) {
  const query = queryOf(params)
  return `dispatch://${action}${query ? `?${query}` : ''}`
}

/** The link that opens the conversation of the message with `messageId` in the account with `address`. */
export const messageLink = (messageId: string, address: string) => dispatchLink('message', { id: messageId, account: address })

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Finds the account a link names: by address, then by label or name. */
export function accountNamed<A extends Pick<Account, 'email' | 'label' | 'name'>>(accounts: A[], name: string) {
  return accounts.find((account) => same(account.email, name)) ?? accounts.find((account) => same(account.label ?? '', name) || same(account.name ?? '', name))
}

/**
 * What to write from when a link or the command line names `name`: an account (`from` unset), else the account with an
 * identity at that address and the address; null for neither.
 */
export function senderNamed<A extends Pick<Account, 'id' | 'email' | 'label' | 'name'>>(accounts: A[], identities: Record<string, Pick<Identity, 'email'>[]>, name: string) {
  const account = accountNamed(accounts, name)
  if (account) return { account }
  const owner = accounts.find((a) => identities[a.id]?.some((i) => same(i.email, name)))
  return owner ? { account: owner, from: name.toLowerCase() } : null
}
