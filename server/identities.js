import { settings } from './accounts.js'
import * as log from './log.js'
import { accessToken } from './oauth.js'

// An identity is a name and address an account sends from: { name, email, source: 'account' | 'google' | 'manual' }.
// The account's own comes first. Google accounts add Gmail's "Send mail as" addresses; any account adds addresses
// typed in by hand, kept in settings.identities as { [account id]: [{ name, email }] }, such as a Microsoft shared mailbox.

const SEND_AS_TTL = 10 * 60_000
const sendAsLists = new Map() // account id → { list, at }

/** Every identity of the account, its own first, each address once. */
export async function identities(account) {
  const all = [
    { name: account.name, email: account.email, source: 'account' },
    ...(account.kind === 'google' ? await sendAs(account) : []),
    ...(settings().identities?.[account.id] ?? []).map(({ name, email }) => ({ name: name ?? '', email: email.trim().toLowerCase(), source: 'manual' })),
  ]
  return all.filter((identity, i) => all.findIndex((other) => other.email === identity.email) === i)
}

/** The name and address to send from: the identity with `address`, or with none the account's own. */
export async function sender(account, address) {
  if (!address || address.toLowerCase() === account.email) return { name: account.name, address: account.email }
  const identity = (await identities(account)).find((i) => i.email === address.toLowerCase())
  if (!identity) throw new Error(`${address} is not an address ${account.email} can send from.`)
  return { name: identity.name, address: identity.email }
}

/**
 * Gmail's "Send mail as" addresses, verified ones only, kept a few minutes. Gmail's settings API takes the
 * https://mail.google.com/ scope the account signed in with; it needs the Gmail API turned on for the Google Cloud project.
 * Without it the account has its own address and those typed in.
 */
async function sendAs(account) {
  const known = sendAsLists.get(account.id)
  if (known && known.at > Date.now() - SEND_AS_TTL) return known.list
  let list = []
  try {
    const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs', {
      headers: { authorization: `Bearer ${await accessToken(account)}` },
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error?.message ?? `Gmail answered ${response.status}.`)
    list = (body.sendAs ?? [])
      .filter((s) => s.verificationStatus !== 'pending')
      .map((s) => ({ name: s.displayName || (s.isPrimary ? account.name : ''), email: s.sendAsEmail.toLowerCase(), source: 'google' }))
  } catch (error) {
    log.warn('identities: could not read Gmail’s send-as addresses', { account: account.id, error })
  }
  sendAsLists.set(account.id, { list, at: Date.now() })
  return list
}

/** Forgets an account's send-as addresses, so they are read again. */
export const forget = (accountId) => sendAsLists.delete(accountId)
