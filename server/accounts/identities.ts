import { onForget } from '../forget.ts'
import { settings, updateSettings } from '../settings.ts'
import { gmail } from './apis.ts'
import { isAddress } from '../mail/addresses.ts'
import * as cache from '../mail/cache.ts'
import { htmlToMarkdown, markdownToHtml } from '../mail/format.ts'
import * as log from '../log.ts'
import { t } from '../words.ts'

// An identity is a name and address an account sends from: { name, email, source: 'account' | 'google' | 'manual' }.
// The account's own comes first. Google accounts add Gmail's "Send mail as" addresses; any account adds addresses
// typed in by hand, kept in settings.identities as { [account id]: [{ name, email }] }, such as a Microsoft shared mailbox.

const SEND_AS_TTL = 10 * 60_000
// A list that could not be read is tried again after this, and at once by whatever sends from an address not in it.
const SEND_AS_RETRY = 30_000
export type Account = import('./accounts.ts').Account
export type Identity = import('../api/accounts.js').Identity

const sendAsLists: Map<string, { list: Identity[]; at: number; failed?: boolean }> = new Map() // account id → { list, at, failed? }

/**
 * The addresses typed in by hand for an account.
 */
const typedIn = (accountId: string): { name?: string; email: string }[] => settings().identities?.[accountId] ?? []

/**
 * The addresses of the mailboxes that share their inbox with the account, as a team's or a delegate's does, as the copy of
 * its folders knows them, where the mailbox's name on the server is its address: mail answered in their folders goes out
 * as them, once the server allows it. A colleague sharing a folder alone doesn't make their address the user's.
 */
const sharedBy = (account: Pick<Account, 'id'>) =>
  [...new Set((cache.folderList(account.id) ?? []).flatMap((f) => (f.shared?.inbox && f.shared.owner && isAddress(f.shared.owner) ? [f.shared.owner.trim().toLowerCase()] : [])))]

/**
 * Every identity of the account, its own first, each address once; with `retry`, a failed read of Gmail's is made again.
 */
export async function identities(account: Account, { retry = false } = {}): Promise<Identity[]> {
  const all: Identity[] = [
    { name: account.name, email: account.email, source: 'account' },
    ...(account.kind === 'google' ? await sendAs(account, { retry }) : []),
    ...typedIn(account.id).map(({ name, email }) => ({ name: name ?? '', email: email.trim().toLowerCase(), source: 'manual' } as Identity)),
    ...sharedBy(account).map((email) => ({ name: '', email, source: 'shared' }) as Identity),
  ]
  return all.filter((identity, i) => all.findIndex((other) => other.email === identity.email) === i)
}

/**
 * Every address of the account, lowercased, its own first: those typed in, and Gmail's "Send mail as" addresses as last
 * read. What it is invited at, as an invitation's ATTENDEE names it.
 */
export function addressesOf(account: Pick<Account, 'id' | 'email'>) {
  const all = [account.email, ...typedIn(account.id).map((i) => i.email), ...(sendAsLists.get(account.id)?.list ?? []).map((i) => i.email)]
  return [...new Set(all.filter(Boolean).map((a) => a.trim().toLowerCase()))]
}

/**
 * The name and address to send from: the identity with `address`, or with none the account's own.
 */
export async function sender(account: Account, address?: string) {
  if (!address || address.toLowerCase() === account.email.toLowerCase()) return { name: account.name, address: account.email }
  const identity = (await identities(account, { retry: true })).find((i) => i.email.toLowerCase() === address.toLowerCase())
  if (!identity) throw new Error(t('{address} is not an address {account} can send from.', { address, account: account.email }))
  return { name: identity.name, address: identity.email }
}

/**
 * Gmail's "Send mail as" addresses, verified ones only, kept a few minutes, and with them their signatures (see
 * `adoptSignatures`). Gmail's settings API reads them with the https://mail.google.com/ scope the account signed in with;
 * it needs the Gmail API turned on for the Google Cloud project. Without it the account has its own address and those typed in.
 */
async function sendAs(account: Account, { retry = false } = {}): Promise<Identity[]> {
  const known = sendAsLists.get(account.id)
  if (known && known.at > Date.now() - (known.failed ? SEND_AS_RETRY : SEND_AS_TTL) && !(retry && known.failed)) return known.list
  // What could not be read leaves the list as it was last read, rather than none.
  let list = known?.list ?? []
  let failed = false
  try {
    const found: SendAs[] = ((await gmail(account, 'settings/sendAs')).sendAs ?? []).filter((s: SendAs) => s.verificationStatus !== 'pending')
    adoptSignatures(account, found)
    list = found.map((s) => ({ name: s.displayName || (s.isPrimary ? account.name : ''), email: s.sendAsEmail.toLowerCase(), source: 'google' }))
  } catch (error) {
    failed = true
    log.warn('identities: could not read Gmail’s send-as addresses', { account: account.id, error })
  }
  sendAsLists.set(account.id, { list, at: Date.now(), ...(failed && { failed }) })
  return list
}

/**
 * Forgets an account's send-as addresses, so they are read again.
 */
export const forget = (accountId: string) => sendAsLists.delete(accountId)

// A removed account's addresses typed in by hand go with it.
onForget((id: string) => {
  forget(id)
  const { identities } = settings()
  if (!identities) return
  const { [id]: _, ...others } = identities
  updateSettings({ identities: others })
})

/*
 * Gmail's signatures and Dispatch's stay the same. settings.gmailSignatures keeps, by the key Dispatch keeps a signature
 * under (the account's ID, or its ID and an address), the signature as Gmail last had it, in Markdown. A signature Gmail
 * has changed since replaces Dispatch's; one Dispatch changes goes to Gmail (`pushSignatures`). The first time, Gmail's
 * fills in only where Dispatch has none, so neither one is lost.
 */

/**
 * A Gmail "Send mail as" address, as Gmail's settings API gives it.
 */
export type SendAs = { sendAsEmail: string; displayName?: string; isPrimary?: boolean; verificationStatus?: string; signature?: string }

const signatureKey = (account: Pick<Account, 'id' | 'email'>, email: string) => (email === account.email ? account.id : `${account.id} ${email}`)

function adoptSignatures(account: Account, sendAs: SendAs[]) {
  const { signatures = {}, gmailSignatures = {} }: { signatures?: Record<string, string>; gmailSignatures?: Record<string, string> } = settings()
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
export async function pushSignatures(account: Account, before: Record<string, string> = {}, after: Record<string, string> = {}) {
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
