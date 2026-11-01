/*
 * The names of shared documents, for their links pasted alone into the composer, which shows the name in the link's place,
 * as Outlook does: Google Docs, Sheets, Slides and Drive files through the Drive API, OneDrive and SharePoint files through
 * Graph's shares. Each takes the `files` permission signing in asks for (oauth.js); without it, or for a document none
 * of the accounts may see, the link stays as it was pasted. With the same permission, who may open them, so that sending
 * one to people who may not asks first.
 */
import { FILES_SCOPE } from '../accounts/graph.ts'
import * as log from '../log.ts'
import { accessToken, GOOGLE_DRIVE_SCOPE, hasScope } from '../accounts/oauth.ts'

const TIMEOUT = 10_000
const KEPT = 10 * 60_000
export type Account = import('../accounts/accounts.ts').Account

export type Document = { provider: 'google'; id: string } | { provider: 'microsoft'; id?: undefined }

export type Readers = { anyone: boolean; domains: string[]; people: string[]; unsure: boolean }

const known: Map<string, { name: string; at: number }> = new Map() // link → { name, at }

/**
 * Whose document a link is, Google's with the file's ID; null for any other link.
 */
export function documentOf(link: string): Document | null {
  let url
  try {
    url = new URL(link)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  const host = url.hostname.toLowerCase()
  if (host === 'docs.google.com' || host === 'drive.google.com') {
    const id = url.pathname.match(/\/(?:d|folders)\/([\w-]{10,})/)?.[1] ?? url.searchParams.get('id')
    return id ? { provider: 'google', id } : null
  }
  if (host === '1drv.ms' || host === 'onedrive.live.com' || host.endsWith('.sharepoint.com')) return { provider: 'microsoft' }
  return null
}

/** Graph's ID for a shared link: u! and the link in base64url (see "Accessing shared DriveItems"). */
export const shareId = (link: string) => `u!${Buffer.from(link).toString('base64url')}`

async function ask(url: string, token: string): Promise<string | null> {
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT) })
  if (!response.ok) return null
  return (await response.json()).name ?? null
}

/**
 * The name `account` sees the document by, or null where it may not see it, or has not allowed Dispatch to look.
 */
async function nameAs(account: Account, document: Document, link: string) {
  if (document.provider === 'google') {
    if (!(await hasScope(account, GOOGLE_DRIVE_SCOPE))) return null
    return ask(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(document.id)}?fields=name&supportsAllDrives=true`, await accessToken(account))
  }
  // Microsoft refuses a token for a scope the account hasn't allowed.
  const token = await accessToken(account, FILES_SCOPE).catch(() => null)
  return token && ask(`https://graph.microsoft.com/v1.0/shares/${shareId(link)}/driveItem?$select=name`, token)
}

/**
 * The name of the document `link` is to, as the first of `accounts` that may see it sees it: the one the message is from
 * first, then the others of the same provider. Null for a link to anything else.
 */
export async function documentName(link: string, accounts: Account[]) {
  const document = documentOf(link)
  if (!document) return null
  const kept = known.get(link)
  if (kept && kept.at > Date.now() - KEPT) return kept.name
  for (const account of accounts.filter((a) => a.kind === document.provider)) {
    const name = await nameAs(account, document, link).catch((error) => {
      log.warn('doclinks: could not ask for a document’s name', { account: account.id, provider: document.provider, error })
      return null
    })
    if (!name) continue
    known.set(link, { name, at: Date.now() })
    return name
  }
  return null
}

/**
 * Who may open the document, as `account` sees it: `{ name, anyone, domains, people, unsure }`, where `domains` are the
 * organisations whose people all may and `people` addresses, and `unsure` that some may whom an address can't be told by,
 * such as a group's members. Null where the account may not see who may.
 */
async function openersAs(account: Account, document: Document, link: string): Promise<(Readers & { name?: string }) | null> {
  const domain = (account.email.split('@').pop() as string).toLowerCase()
  const readers: Readers = { anyone: false, domains: [], people: [], unsure: false }
  if (document.provider === 'google') {
    if (!(await hasScope(account, GOOGLE_DRIVE_SCOPE))) return null
    const response = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(document.id)}?fields=name,permissions(type,emailAddress,domain)&supportsAllDrives=true`,
      { headers: { authorization: `Bearer ${await accessToken(account)}` }, signal: AbortSignal.timeout(TIMEOUT) },
    )
    if (!response.ok) return null
    const { name, permissions } = await response.json()
    // Drive shows who may only to those who may share it.
    if (!permissions) return null
    for (const p of permissions) {
      if (p.type === 'anyone') readers.anyone = true
      else if (p.type === 'domain') readers.domains.push(p.domain.toLowerCase())
      else if (p.type === 'user' && p.emailAddress) readers.people.push(p.emailAddress.toLowerCase())
      else readers.unsure = true
    }
    return { name, ...readers }
  }
  const token = await accessToken(account, FILES_SCOPE).catch(() => null)
  if (!token) return null
  const get = async (path: string) => {
    const response = await fetch(`https://graph.microsoft.com/v1.0/${path}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT) })
    return response.ok ? response.json() : null
  }
  const item = await get(`shares/${shareId(link)}/driveItem?$select=id,name,parentReference`)
  const permissions = item && (await get(`drives/${item.parentReference.driveId}/items/${item.id}/permissions`))?.value
  if (!permissions) return null
  for (const p of permissions) {
    if (p.link?.scope === 'anonymous') readers.anyone = true
    // The organisation's people: by the account's own domain, as the document is most likely its organisation's.
    else if (p.link?.scope === 'organization') readers.domains.push(domain)
    for (const granted of [p.grantedToV2, ...(p.grantedToIdentitiesV2 ?? [])].filter(Boolean)) {
      const email = granted.user?.email ?? granted.siteUser?.email
      if (email) readers.people.push(email.toLowerCase())
      else if (granted.group || granted.siteGroup) readers.unsure = true
    }
  }
  return { name: item.name, ...readers }
}

/**
 * The documents among `links` that some of `recipients` may not open, as the first of `accounts` able to tell sees them:
 * `[{ link, name, people }]`, `people` those recipients. A document whose readers can't all be told by address, or that
 * none of the accounts may see who may open, says nothing.
 */
export async function closedTo(links: string[], recipients: string[], accounts: Account[]) {
  const closed: { link: string; name: string | null; people: string[] }[] = []
  for (const link of new Set(links)) {
    const document = documentOf(link)
    if (!document) continue
    for (const account of accounts.filter((a) => a.kind === document.provider)) {
      const readers = await openersAs(account, document, link).catch((error) => {
        log.warn('doclinks: could not ask who may open a document', { account: account.id, provider: document.provider, error })
        return null
      })
      if (!readers) continue
      if (readers.anyone || readers.unsure) break
      const people = recipients.filter((r) => {
        const address = r.toLowerCase()
        return address !== account.email.toLowerCase() && !readers.people.includes(address) && !readers.domains.includes((address.split('@').pop() as string))
      })
      if (people.length) closed.push({ link, name: readers.name ?? null, people })
      break
    }
  }
  return closed
}
