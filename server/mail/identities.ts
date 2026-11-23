import { onForget, onSignedInAgain } from '../forget.ts'
import { settings, updateSettings } from '../settings.ts'
import { gmail } from '../accounts/apis.ts'
import { answeringAs, isAddress } from '../text/addresses.ts'
import * as cached from './cacheReading.ts'
import { htmlToMarkdown } from '../text/html.ts'
import * as log from '../log.ts'
import { expiring } from '../expiring.ts'
import { t } from '../text/words.ts'
import { accountName } from '../accounts/names.ts'
import { listAccounts, type Account } from '../accounts/accounts.ts'
import type { Identity } from '../api/accounts.js'
import { markdownToHtml } from './markdown.ts'
import { providerOf } from './providers.ts'

// An identity is a name and address an account sends from: { name, email, source: 'account' | 'google' | 'manual' }.
// The account's own comes first. Google accounts add Gmail's "Send mail as" addresses; any account may add addresses typed
// in by hand (e.g. a Microsoft shared mailbox), stored in settings.identities as { [account id]: [{ name, email }] }.

const SEND_AS_TTL = 10 * 60_000
// A list that failed to load is retried after this, or immediately by anything sending from an address not in it.
const SEND_AS_RETRY = 30_000

// account id → the send-as list, and whether reading it failed; the list as last read stands in until a read succeeds.
const sendAsLists = expiring<string, { list: Identity[]; failed?: boolean }>(({ failed }) => (failed ? SEND_AS_RETRY : SEND_AS_TTL), { stale: true })

/** The addresses typed in by hand for an account. */
const typedIn = (accountId: string): { name?: string; email: string }[] => settings().identities?.[accountId] ?? []

/**
 * Addresses of mailboxes that share their inbox with the account (a team's or a delegate's), as known from the folder
 * copy, where the mailbox's server name is its address. Mail answered in their folders goes out as them once the server
 * allows it. A colleague merely sharing a folder doesn't make their address the user's.
 */
const sharedBy = (account: Pick<Account, 'id'>) =>
  [...new Set((cached.folderList(account.id) ?? []).flatMap((folder) => (folder.shared?.inbox && folder.shared.owner && isAddress(folder.shared.owner) ? [folder.shared.owner.trim().toLowerCase()] : [])))]

/** The account's identities with Gmail's send-as list `google`, its own first, each address once and lower-cased. */
function identitiesWith(account: Pick<Account, 'id' | 'email'> & { name?: string }, google: Identity[]): Identity[] {
  const listed: Identity[] = [
    { name: account.name ?? '', email: account.email, source: 'account' },
    ...google,
    ...typedIn(account.id).map(({ name, email }) => ({ name: name ?? '', email, source: 'manual' }) as Identity),
    ...sharedBy(account).map((email) => ({ name: '', email, source: 'shared' }) as Identity),
  ]
  const all = listed.map((identity) => ({ ...identity, email: identity.email.trim().toLowerCase() }))
  return all.filter((identity, i) => identity.email && all.findIndex((other) => other.email === identity.email) === i)
}

/** Every identity of the account, its own first, each address once; with `retry`, a failed read of Gmail's list is retried. */
export async function identities(account: Account, { retry = false } = {}): Promise<Identity[]> {
  return identitiesWith(account, providerOf(account).sendAs ? await sendAs(account, { retry }) : [])
}

/**
 * Every address of the account, lowercased, its own first, with Gmail's "Send mail as" addresses as last read: mail
 * from or to one of them is the user's own, and an invitation's ATTENDEE may name the account by any of them.
 */
export const addressesOf = (account: Pick<Account, 'id' | 'email'>) => identitiesWith(account, sendAsLists.last(account.id)?.list ?? []).map((identity) => identity.email)

/** Every address of every account, as `addressesOf` knows them without asking Gmail. */
export const ownAddresses = () => listAccounts().flatMap(addressesOf)

/** Every address of every account, once Gmail's send-as lists are read. */
export async function everyOwnAddress() {
  await Promise.all(listAccounts().map((account) => identities(account).catch(() => [])))
  return new Set(ownAddresses())
}

/**
 * The identity to answer mail from: the first of `people` (sender, then recipients) that is one of the account's
 * addresses, else the account's own.
 */
export async function addressedAs(account: Account, people: { address?: string | null }[]) {
  const own = await identities(account).catch(() => [])
  const named = answeringAs(people, own)
  return named ? { name: named.name || account.name, address: named.email } : { name: account.name, address: account.email }
}

/** The name and address to send from: the identity with `address`, or the account's own when none is given. */
export async function sender(account: Account, address?: string) {
  if (!address || address.toLowerCase() === account.email.toLowerCase()) return { name: account.name, address: account.email }
  const identity = (await identities(account, { retry: true })).find((candidate) => candidate.email.toLowerCase() === address.toLowerCase())
  if (!identity) throw new Error(t('{address} is not an address {account} can send from.', { address, account: accountName(account) }))
  return { name: identity.name, address: identity.email }
}

/**
 * Gmail's verified "Send mail as" addresses, cached for a few minutes, together with their signatures
 * (`adoptSignatures`). Gmail's settings API reads them with the https://mail.google.com/ scope the account signed in
 * with, and needs the Gmail API enabled for the Google Cloud project. Without it the account has only its own address
 * and those typed in.
 */
async function sendAs(account: Account, { retry = false } = {}): Promise<Identity[]> {
  const known = sendAsLists.get(account.id)
  if (known && !(retry && known.failed)) return known.list
  let list = sendAsLists.last(account.id)?.list ?? []
  let failed = false
  try {
    const found: SendAs[] = ((await gmail(account, 'settings/sendAs')).sendAs ?? []).filter((entry: SendAs) => entry.verificationStatus !== 'pending')
    adoptSignatures(account, found)
    list = found.map((entry) => ({ name: entry.displayName || (entry.isPrimary ? account.name : ''), email: entry.sendAsEmail.toLowerCase(), source: 'google' }))
  } catch (error) {
    failed = true
    log.warn('identities: could not read Gmail’s send-as addresses', { account: account.id, error })
  }
  sendAsLists.set(account.id, { list, ...(failed && { failed }) })
  return list
}

/** Drops the cached send-as addresses so they are read again. */
export const forget = (accountId: string) => sendAsLists.delete(accountId)
onSignedInAgain(forget)

// Remove the hand-typed addresses of a removed account.
onForget((id: string) => {
  forget(id)
  const { identities } = settings()
  if (!identities) return
  const { [id]: _, ...others } = identities
  updateSettings({ identities: others })
})

/*
 * Gmail's signatures and Dispatch's are kept in sync. settings.gmailSignatures stores each signature as Gmail last had it
 * (Markdown), under the same key Dispatch uses (the account's ID, or its ID plus an address). A signature changed in
 * Gmail replaces Dispatch's; one changed in Dispatch is pushed to Gmail (`pushSignatures`). On first sync Gmail's fills
 * in only where Dispatch has none, so neither is lost.
 */

/** A Gmail "Send mail as" address as the Gmail settings API returns it. */
type SendAs = { sendAsEmail: string; displayName?: string; isPrimary?: boolean; verificationStatus?: string; signature?: string }

const signatureKey = (account: Pick<Account, 'id' | 'email'>, email: string) => (email === account.email ? account.id : `${account.id} ${email}`)

function adoptSignatures(account: Account, sendAs: SendAs[]) {
  const { signatures = {}, gmailSignatures = {} }: { signatures?: Record<string, string>; gmailSignatures?: Record<string, string> } = settings()
  const nextSignatures = { ...signatures }
  const nextGmail = { ...gmailSignatures }
  for (const entry of sendAs) {
    const key = signatureKey(account, entry.sendAsEmail.toLowerCase())
    const theirs = htmlToMarkdown(entry.signature ?? '')
    if (gmailSignatures[key] === theirs) continue
    if (gmailSignatures[key] !== undefined || !signatures[key]?.trim()) nextSignatures[key] = theirs
    nextGmail[key] = theirs
  }
  if (JSON.stringify(nextGmail) === JSON.stringify(gmailSignatures)) return
  updateSettings({ signatures: nextSignatures, gmailSignatures: nextGmail })
  log.info('identities: took signatures from Gmail', { account: account.id })
}

/**
 * Pushes to Gmail the account's signatures that differ between `before` and `after` (settings.signatures as the UI saved
 * them). Resolves to the first error Gmail returned, which may mean settings access is missing (apis.ts), or null.
 */
export async function pushSignatures(account: Account, before: Record<string, string> = {}, after: Record<string, string> = {}) {
  if (!providerOf(account).sendAs) return null
  const own = await sendAs(account)
  const emails = [account.email, ...own.map((identity) => identity.email)].filter((email, index, all) => all.indexOf(email) === index)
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

/** Pushes changed signatures to every Gmail account, calling `refused` with a sentence for each one whose signature stays in Dispatch. */
export function pushSignaturesEverywhere(before: Record<string, string> | undefined, after: Record<string, string>, refused: (text: string) => void) {
  for (const account of listAccounts()) {
    pushSignatures(account, before, after).then((result) => {
      const error = result as (Error & { access?: unknown }) | null
      if (!error) return
      const why = error.access ? t('Google hasn’t allowed Dispatch to change Gmail’s settings; the account’s settings ask again.') : error.message
      refused(t('{account}’s signature is saved in Dispatch, not in Gmail. {why}', { account: accountName(account), why }))
    })
  }
}
