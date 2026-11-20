import type { Account } from '../api/accounts.js'

/*
 * Building dispatch: links, which ui/src/links.ts reads, for the server and the window alike. The `dispatch` command
 * (cli.ts) runs this module outside the app's asar, so only types may be imported.
 */

/** The dispatch: link to `action`, with the params that are set. */
export function dispatchLink(action: string, params: Record<string, string | undefined> = {}) {
  const query = new URLSearchParams(Object.entries(params).filter((param): param is [string, string] => param[1] !== undefined)).toString()
  return `dispatch://${action}${query ? `?${query}` : ''}`
}

/** The link that opens the conversation of the message with `messageId` in the account with `address`. */
export const messageLink = (messageId: string, address: string) => dispatchLink('message', { id: messageId, account: address })

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Finds the account a link names: by address, then by label or name. */
export function accountNamed<A extends Pick<Account, 'email' | 'label' | 'name'>>(accounts: A[], name: string) {
  return accounts.find((account) => same(account.email, name)) ?? accounts.find((account) => same(account.label ?? '', name) || same(account.name ?? '', name))
}
