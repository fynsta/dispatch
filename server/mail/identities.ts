import { onForget, onSignedInAgain } from '../forget.ts'
import { settings, updateSettings } from '../settings.ts'
import { gmail } from '../accounts/apis.ts'
import { answeringAs, isAddress } from '../text/addresses.ts'
import * as cached from './cacheReading.ts'
import { htmlToMarkdown } from '../text/htmlToMarkdown.ts'
import * as log from '../log.ts'
import { expiring } from '../expiring.ts'
import { t } from '../text/words.ts'
import { accountName } from '../accounts/names.ts'
import { listAccounts, type Account } from '../accounts/accounts.ts'
import type { Identity } from '../api/accounts.js'
import { markdownToHtml } from './markdown.ts'
import { providerOf } from './providers.ts'

const SEND_AS_TTL = 10 * 60_000
const SEND_AS_RETRY = 30_000

const sendAsLists = expiring<string, { list: Identity[]; failed?: boolean }>(({ failed }) => (failed ? SEND_AS_RETRY : SEND_AS_TTL), { stale: true })

const typedIn = (accountId: string): { name?: string; email: string }[] => settings().identities?.[accountId] ?? []

const sharedBy = (account: Pick<Account, 'id'>) =>
  [...new Set((cached.folderList(account.id) ?? []).flatMap((folder) => (folder.shared?.inbox && folder.shared.owner && isAddress(folder.shared.owner) ? [folder.shared.owner.trim().toLowerCase()] : [])))]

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

export async function identities(account: Account, { retry = false } = {}): Promise<Identity[]> {
  return identitiesWith(account, providerOf(account).sendAs ? await sendAs(account, { retry }) : [])
}

export const addressesOf = (account: Pick<Account, 'id' | 'email'>) => identitiesWith(account, sendAsLists.last(account.id)?.list ?? []).map((identity) => identity.email)

export const ownAddresses = () => listAccounts().flatMap(addressesOf)

export async function everyOwnAddress() {
  await Promise.all(listAccounts().map((account) => identities(account).catch(() => [])))
  return new Set(ownAddresses())
}

export async function addressedAs(account: Account, people: { address?: string | null }[]) {
  const own = await identities(account).catch(() => [])
  const named = answeringAs(people, own)
  return named ? { name: named.name || account.name, address: named.email } : { name: account.name, address: account.email }
}

export async function sender(account: Account, address?: string) {
  if (!address || address.toLowerCase() === account.email.toLowerCase()) return { name: account.name, address: account.email }
  const identity = (await identities(account, { retry: true })).find((candidate) => candidate.email.toLowerCase() === address.toLowerCase())
  if (!identity) throw new Error(t('{address} is not an address {account} can send from.', { address, account: accountName(account) }))
  return { name: identity.name, address: identity.email }
}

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

export const forget = (accountId: string) => sendAsLists.delete(accountId)
onSignedInAgain(forget)

onForget((id: string) => {
  forget(id)
  const { identities } = settings()
  if (!identities) return
  const { [id]: _, ...others } = identities
  updateSettings({ identities: others })
})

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

export function pushSignaturesEverywhere(before: Record<string, string> | undefined, after: Record<string, string>, refused: (text: string) => void) {
  for (const account of listAccounts()) {
    pushSignatures(account, before, after).then((result) => {
      const error = result as (Error & { access?: unknown }) | null
      if (!error) return
      const why = error.access ? t('Google hasn’t allowed Dispatch to change Gmail’s settings. Allow it in the account’s settings.') : error.message
      refused(t('{account}’s signature is saved in Dispatch, not in Gmail. {why}', { account: accountName(account), why }))
    })
  }
}
