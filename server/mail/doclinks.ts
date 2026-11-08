/*
 * Document names for links pasted alone into the composer, which shows the name in place of the link (like Outlook):
 * Google Docs, Sheets, Slides and Drive files via the Drive API; OneDrive and SharePoint files via Graph shares. Needs
 * the `files` permission requested at sign-in (accounts/oauth.ts); without it, or for a document none of the accounts
 * can see, the link stays as pasted. The same permission gives who may open a document, so sending a link to people
 * who can't open it can ask first.
 */
import { FILES_SCOPE, GRAPH } from '../accounts/graph.ts'
import * as log from '../log.ts'
import { domainOf } from '../text/addresses.ts'
import { accessToken, GOOGLE_DRIVE_SCOPE, hasScope } from '../accounts/oauth.ts'
import type { Account } from '../accounts/accounts.ts'
import type { ClosedLink } from '../api/compose.js'

const TIMEOUT = 10_000
const KEPT = 10 * 60_000

export type Document = { provider: 'google'; id: string } | { provider: 'microsoft'; id?: undefined }

export type Readers = { anyone: boolean; domains: string[]; people: string[]; unsure: boolean }

const known: Map<string, { name: string; at: number }> = new Map() // link → { name, at }

/** The provider of the document a link points to (with the file ID for Google); null for other links. */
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

/** The document's name as `account` sees it; null if the account can't see it or hasn't granted the permission. */
async function nameAs(account: Account, document: Document, link: string) {
  if (document.provider === 'google') {
    if (!(await hasScope(account, GOOGLE_DRIVE_SCOPE))) return null
    return ask(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(document.id)}?fields=name&supportsAllDrives=true`, await accessToken(account))
  }
  // Microsoft refuses to issue a token for a scope the account hasn't granted.
  const token = await accessToken(account, FILES_SCOPE).catch(() => null)
  return token && ask(`${GRAPH}shares/${shareId(link)}/driveItem?$select=name`, token)
}

/**
 * The name of the linked document as seen by the first of `accounts` that can see it (callers put the message's own
 * account first; other accounts of the same provider follow). Null for any other link.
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
 * Who may open the document as `account` sees it: `{ name, anyone, domains, people, unsure }`. `domains` are
 * organisations whose members all may open it, `people` individual addresses, and `unsure` means some readers (e.g.
 * group members) can't be identified by address. `{ name }` alone where the account sees the document but not who may
 * open it; null where it can't see the document.
 */
async function openersAs(account: Account, document: Document, link: string): Promise<(Readers & { name?: string }) | { name: string } | null> {
  const domain = domainOf(account.email)
  const readers: Readers = { anyone: false, domains: [], people: [], unsure: false }
  if (document.provider === 'google') {
    if (!(await hasScope(account, GOOGLE_DRIVE_SCOPE))) return null
    const response = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(document.id)}?fields=name,permissions(type,emailAddress,domain)&supportsAllDrives=true`,
      { headers: { authorization: `Bearer ${await accessToken(account)}` }, signal: AbortSignal.timeout(TIMEOUT) },
    )
    if (!response.ok) return null
    const { name, permissions } = await response.json()
    // Drive reveals permissions only to users who can share the file, and never for a file in a shared drive.
    if (!permissions) return { name }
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
    const response = await fetch(`${GRAPH}${path}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT) })
    return response.ok ? response.json() : null
  }
  const item = await get(`shares/${shareId(link)}/driveItem?$select=id,name,parentReference`)
  const permissions = item && (await get(`drives/${item.parentReference.driveId}/items/${item.id}/permissions`))?.value
  if (!permissions) return null
  for (const p of permissions) {
    if (p.link?.scope === 'anonymous') readers.anyone = true
    // Organization-wide link: assume the account's own domain, as the document most likely belongs to its organization.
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
 * The linked documents that some `recipients` can't open, judged by the first of `accounts` that can see the permissions:
 * `[{ link, name, people }]` where `people` are those recipients, or null for a document an account sees but none can
 * see who may open. Documents whose readers can't all be identified by address, or that no account sees, are left out.
 */
export async function closedTo(links: string[], recipients: string[], accounts: Account[]) {
  const closed: ClosedLink[] = []
  for (const link of new Set(links)) {
    const document = documentOf(link)
    if (!document) continue
    let unseen: ClosedLink | null = null
    for (const account of accounts.filter((a) => a.kind === document.provider)) {
      const readers = await openersAs(account, document, link).catch((error) => {
        log.warn('doclinks: could not ask who may open a document', { account: account.id, provider: document.provider, error })
        return null
      })
      if (!readers) continue
      if (!('anyone' in readers)) {
        unseen ??= { link, name: readers.name, people: null }
        continue
      }
      unseen = null
      if (readers.anyone || readers.unsure) break
      const people = recipients.filter((r) => {
        const address = r.toLowerCase()
        return address !== account.email.toLowerCase() && !readers.people.includes(address) && !readers.domains.includes((address.split('@').pop() as string))
      })
      if (people.length) closed.push({ link, name: readers.name ?? null, people })
      break
    }
    if (unseen) closed.push(unseen)
  }
  return closed
}
