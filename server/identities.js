import { settings, updateSettings } from './accounts.js'
import { gmail } from './apis.js'
import { htmlToMarkdown, markdownToHtml } from './format.js'
import * as log from './log.js'
import { t } from './words.js'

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

/**
 * Every address of the account, lowercased, its own first: those typed in, and Gmail's "Send mail as" addresses as last
 * read. What it is invited at, as an invitation's ATTENDEE names it.
 */
export function addressesOf(account) {
  const all = [account.email, ...(settings().identities?.[account.id] ?? []).map((i) => i.email), ...(sendAsLists.get(account.id)?.list ?? []).map((i) => i.email)]
  return [...new Set(all.filter(Boolean).map((a) => a.trim().toLowerCase()))]
}

/** The name and address to send from: the identity with `address`, or with none the account's own. */
export async function sender(account, address) {
  if (!address || address.toLowerCase() === account.email.toLowerCase()) return { name: account.name, address: account.email }
  const identity = (await identities(account)).find((i) => i.email.toLowerCase() === address.toLowerCase())
  if (!identity) throw new Error(t('{address} is not an address {account} can send from.', { address, account: account.email }))
  return { name: identity.name, address: identity.email }
}

/**
 * Gmail's "Send mail as" addresses, verified ones only, kept a few minutes, and with them their signatures (see
 * `adoptSignatures`). Gmail's settings API reads them with the https://mail.google.com/ scope the account signed in with;
 * it needs the Gmail API turned on for the Google Cloud project. Without it the account has its own address and those typed in.
 */
async function sendAs(account) {
  const known = sendAsLists.get(account.id)
  if (known && known.at > Date.now() - SEND_AS_TTL) return known.list
  let list = []
  try {
    const found = ((await gmail(account, 'settings/sendAs')).sendAs ?? []).filter((s) => s.verificationStatus !== 'pending')
    adoptSignatures(account, found)
    list = found.map((s) => ({ name: s.displayName || (s.isPrimary ? account.name : ''), email: s.sendAsEmail.toLowerCase(), source: 'google' }))
  } catch (error) {
    log.warn('identities: could not read Gmail’s send-as addresses', { account: account.id, error })
  }
  sendAsLists.set(account.id, { list, at: Date.now() })
  return list
}

/** Forgets an account's send-as addresses, so they are read again. */
export const forget = (accountId) => sendAsLists.delete(accountId)

/*
 * Gmail's signatures and Dispatch's stay the same. settings.gmailSignatures keeps, by the key Dispatch keeps a signature
 * under (the account's ID, or its ID and an address), the signature as Gmail last had it, in Markdown. A signature Gmail
 * has changed since replaces Dispatch's; one Dispatch changes goes to Gmail (`pushSignatures`). The first time, Gmail's
 * fills in only where Dispatch has none, so neither one is lost.
 */

const signatureKey = (account, email) => (email === account.email ? account.id : `${account.id} ${email}`)

function adoptSignatures(account, sendAs) {
  const { signatures = {}, gmailSignatures = {} } = settings()
  const nextSignatures = { ...signatures }
  const nextGmail = { ...gmailSignatures }
  for (const s of sendAs) {
    const key = signatureKey(account, s.sendAsEmail.toLowerCase())
    const theirs = htmlToMarkdown(s.signature ?? '')
    if (gmailSignatures[key] === theirs) continue
    if (gmailSignatures[key] !== undefined || !signatures[key]?.trim()) nextSignatures[key] = theirs
    nextGmail[key] = theirs
  }
  if (JSON.stringify(nextGmail) === JSON.stringify(gmailSignatures)) return
  updateSettings({ signatures: nextSignatures, gmailSignatures: nextGmail })
  log.info('identities: took signatures from Gmail', { account: account.id })
}

/**
 * Gives Gmail the signatures of the account's that changed from `before` to `after` (settings.signatures as the UI saved
 * them). Resolves to the error of the first Gmail refused, which may need access to settings (see apis.js).
 */
export async function pushSignatures(account, before = {}, after = {}) {
  if (account.kind !== 'google') return null
  const own = await sendAs(account)
  const emails = [account.email, ...own.map((i) => i.email)].filter((e, i, all) => all.indexOf(e) === i)
  let failed = null
  for (const email of emails) {
    const key = signatureKey(account, email)
    if ((before[key] ?? '') === (after[key] ?? '')) continue
    try {
      const saved = await gmail(account, `settings/sendAs/${encodeURIComponent(email)}`, { method: 'PATCH', settings: true, body: { signature: after[key]?.trim() ? markdownToHtml(after[key]) : '' } })
      updateSettings({ gmailSignatures: { ...settings().gmailSignatures, [key]: htmlToMarkdown(saved?.signature ?? '') } })
      log.info('identities: gave Gmail a signature', { account: account.id })
    } catch (error) {
      log.warn('identities: Gmail would not take a signature', { account: account.id, error })
      failed ??= error
    }
  }
  return failed
}
