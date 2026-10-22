/*
 * The names of shared documents, for their links pasted alone into the composer, which shows the name in the link's place,
 * as Outlook does: Google Docs, Sheets, Slides and Drive files through the Drive API, OneDrive and SharePoint files through
 * Graph's shares. Each takes the `files` permission signing in asks for (oauth.js); without it, or for a document none
 * of the accounts may see, the link stays as it was pasted.
 */
import { FILES_SCOPE } from './graph.js'
import * as log from './log.js'
import { accessToken, GOOGLE_DRIVE_SCOPE, hasScope } from './oauth.js'

const TIMEOUT = 10_000
const KEPT = 10 * 60_000
const known = new Map() // link → { name, at }

/** Whose document a link is, Google's with the file's ID; null for any other link. */
export function documentOf(link) {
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
export const shareId = (link) => `u!${Buffer.from(link).toString('base64url')}`

async function ask(url, token) {
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT) })
  if (!response.ok) return null
  return (await response.json()).name ?? null
}

/** The name `account` sees the document by, or null where it may not see it, or has not allowed Dispatch to look. */
async function nameAs(account, document, link) {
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
export async function documentName(link, accounts) {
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
