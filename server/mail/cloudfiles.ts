/*
 * Attachments too large to send are uploaded to the account's Drive or OneDrive, in a folder named Dispatch, and linked
 * in the message instead. Needs the `uploads` permission requested at sign-in (accounts/oauth.ts); Google's grants access
 * only to files Dispatch created. The link works for anyone who has it, or only for the organisation's members where
 * the organisation disallows public links (`scope`).
 */
import { needsAccess } from '../accounts/apis.ts'
import { isPersonalMicrosoft } from '../accounts/discover.ts'
import { UPLOAD_SCOPE } from '../accounts/graph.ts'
import * as log from '../log.ts'
import { accessToken, GOOGLE_UPLOAD_SCOPE, hasScope } from '../accounts/oauth.ts'
import { phrase, t } from '../words.ts'

const FOLDER = 'Dispatch'
const DRIVE = 'https://www.googleapis.com/drive/v3/'
const GRAPH = 'https://graph.microsoft.com/v1.0/'
// OneDrive upload sessions take chunks that are a multiple of 320 KiB, at most 60 MiB.
export const PIECE = 320 * 1024 * 32

const NO_DRIVE = phrase('Google hasn’t allowed Dispatch to put files in this account’s Drive.')
const NO_ONEDRIVE = phrase('Microsoft hasn’t allowed Dispatch to put files in this account’s OneDrive.')
// Consumer Gmail domains, which have no organisation to restrict a link to.
const FREE = new Set(['gmail.com', 'googlemail.com'])

export type Account = import('../accounts/accounts.ts').Account

export type File = { filename: string; contentType: string; content: Buffer<ArrayBuffer> }

export type Refused = Error & { status?: number; body?: any }

const domainOf = (address: string) => (address.split('@').pop() as string).toLowerCase()

async function answered(response: Response, what: string): Promise<any> {
  const body = await response.json().catch(() => ({}))
  if (response.ok) return body
  throw Object.assign(new Error(body.error?.message ?? t('{name} answered {status}.', { name: what, status: response.status })), { status: response.status, body })
}

const scopeShort = (error: Refused) =>
  error.status === 403 &&
  (error.body?.error?.details ?? error.body?.error?.errors ?? []).some((d: { reason?: string }) => ['ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'insufficientPermissions'].includes(d.reason ?? ''))

/** Uploads to Drive, into the Dispatch folder (created if missing; the drive.file scope lets Dispatch find its own folder again). */
async function toDrive(account: Account, { filename, contentType, content }: File): Promise<import('../api/compose.js').Shared> {
  if (!(await hasScope(account, GOOGLE_UPLOAD_SCOPE))) throw needsAccess('google', NO_DRIVE, 'uploads')
  const token = await accessToken(account)
  const ask = (path: string, init: RequestInit = {}) =>
    fetch(path.startsWith('https:') ? path : `${DRIVE}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, ...(init.body && typeof init.body === 'string' && { 'content-type': 'application/json' }), ...init.headers },
    }).then((r) => answered(r, 'Drive'))
  try {
    const q = `name = '${FOLDER}' and mimeType = 'application/vnd.google-apps.folder' and 'root' in parents and trashed = false`
    const { files } = await ask(`files?${new URLSearchParams({ q, fields: 'files(id)', spaces: 'drive' })}`)
    const folder = files?.[0]?.id ?? (await ask('files?fields=id', { method: 'POST', body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' }) })).id
    // Resumable upload (works for any size): first get the session location, then PUT the whole content there.
    const started = await fetch(`https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,webViewLink`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': contentType, 'x-upload-content-length': String(content.length) },
      body: JSON.stringify({ name: filename, parents: [folder] }),
    })
    if (!started.ok) await answered(started, 'Drive')
    const file = await ask((started.headers.get('location') as string), { method: 'PUT', headers: { 'content-type': contentType }, body: content })
    const share = (permission: Record<string, string>) => ask(`files/${file.id}/permissions?fields=id`, { method: 'POST', body: JSON.stringify({ role: 'reader', ...permission }) })
    let scope: import('../api/compose.js').Shared['scope'] = 'anyone'
    try {
      await share({ type: 'anyone' })
    } catch (error) {
      // A Workspace that disallows "anyone" links: fall back to sharing with the organisation's domain.
      const domain = domainOf(account.email)
      if ((error as Refused).status !== 403 || FREE.has(domain)) throw error
      await share({ type: 'domain', domain })
      scope = 'organization'
    }
    return { link: file.webViewLink, scope }
  } catch (error) {
    if (scopeShort((error as Refused))) throw needsAccess('google', NO_DRIVE, 'uploads')
    throw error
  }
}

/** Uploads to OneDrive's Dispatch folder (the path creates it if missing); a name clash gets a renamed file. */
async function toOneDrive(account: Account, { filename, content }: File): Promise<import('../api/compose.js').Shared> {
  const token = await accessToken(account, UPLOAD_SCOPE).catch((error: Error) => {
    if (/AADSTS\d+/.test(error.message)) throw needsAccess('microsoft', NO_ONEDRIVE, 'uploads')
    throw error
  })
  const ask = (path: string, body: unknown) =>
    fetch(`${GRAPH}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) =>
      answered(r, 'OneDrive'),
    )
  try {
    const path = `me/drive/root:/${FOLDER}/${encodeURIComponent(filename.replace(/[\\/:*?"<>|]/g, '_'))}:/createUploadSession`
    const { uploadUrl } = await ask(path, { item: { '@microsoft.graph.conflictBehavior': 'rename' } })
    let item: any
    // The upload URL is pre-authorized, so no bearer token is sent with the chunks.
    for (let at = 0; at < content.length; at += PIECE) {
      const piece = content.subarray(at, at + PIECE)
      const response = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'content-length': String(piece.length), 'content-range': `bytes ${at}-${at + piece.length - 1}/${content.length}` },
        body: piece,
      })
      item = await answered(response, 'OneDrive')
    }
    const link = (scope: string) => ask(`me/drive/items/${item.id}/createLink`, { type: 'view', scope })
    try {
      return { link: (await link('anonymous')).link.webUrl, scope: 'anyone' }
    } catch (error) {
      // An organisation that disallows anonymous links: fall back to an organization-only link.
      if (isPersonalMicrosoft(account.email) || ![400, 403].includes((error as Refused).status ?? 0)) throw error
      return { link: (await link('organization')).link.webUrl, scope: 'organization' }
    }
  } catch (caught) {
    const error = (caught as Refused)
    if (error.status === 401 || (error.status === 403 && error.body?.error?.code === 'accessDenied')) throw needsAccess('microsoft', NO_ONEDRIVE, 'uploads')
    throw error
  }
}

/** Uploads `file` to the account's Drive or OneDrive; returns `{ link, scope }` with scope 'anyone' or 'organization'. Fails with `access` set if the account hasn't granted permission. */
export async function upload(account: Account, file: File) {
  if (account.kind !== 'google' && account.kind !== 'microsoft') throw new Error(t('Only Google and Microsoft accounts can share files as links.'))
  const put = account.kind === 'google' ? toDrive : toOneDrive
  const shared = await put(account, file)
  log.info('cloudfiles: shared a file as a link', { account: account.id, provider: account.kind, bytes: file.content.length, scope: shared.scope })
  return shared
}
