/*
 * Files too large to send, put in the account's own Drive or OneDrive, in a folder named Dispatch, and linked to from the
 * message in their place, as Gmail and Outlook offer. Each takes the `uploads` permission signing in asks for (oauth.js):
 * Google's lets Dispatch see only the files it put there itself. The link opens for anyone who has it, or where the
 * organisation allows no such links, for the people in it alone, which `scope` says.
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
// OneDrive takes a file in pieces of a multiple of 320 KiB, up to 60 MiB each.
export const PIECE = 320 * 1024 * 32

const NO_DRIVE = phrase('Google hasn’t allowed Dispatch to put files in this account’s Drive.')
const NO_ONEDRIVE = phrase('Microsoft hasn’t allowed Dispatch to put files in this account’s OneDrive.')
// Gmail's own addresses, which belong to no organisation a link could be kept to.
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

/**
 * Google's: into the Dispatch folder Dispatch made, which drive.file lets it find again; made where there is none.
 */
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
    // A resumable upload, as Drive asks for files of any size: where to put it, then the whole of it there.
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
      // A Workspace that allows no links for anyone: the organisation's people, where it is one.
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

/**
 * Microsoft's: into OneDrive's Dispatch folder, which the path makes where there is none, under a name of its own.
 */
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
    // The upload's own address carries what it may do; the token goes with none of its pieces.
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
      // An organisation that allows no links for anyone: its people's.
      if (isPersonalMicrosoft(account.email) || ![400, 403].includes((error as Refused).status ?? 0)) throw error
      return { link: (await link('organization')).link.webUrl, scope: 'organization' }
    }
  } catch (caught) {
    const error = (caught as Refused)
    if (error.status === 401 || (error.status === 403 && error.body?.error?.code === 'accessDenied')) throw needsAccess('microsoft', NO_ONEDRIVE, 'uploads')
    throw error
  }
}

/**
 * Puts `file` ({ filename, contentType, content: a Buffer }) in the account's Drive or OneDrive and gives a link to it:
 * `{ link, scope }`, `scope` 'anyone' or 'organization'. Fails with `access` set where the account hasn't allowed it.
 */
export async function upload(account: Account, file: File) {
  if (account.kind !== 'google' && account.kind !== 'microsoft') throw new Error(t('Only Google and Microsoft accounts can share files as links.'))
  const put = account.kind === 'google' ? toDrive : toOneDrive
  const shared = await put(account, file)
  log.info('cloudfiles: shared a file as a link', { account: account.id, provider: account.kind, bytes: file.content.length, scope: shared.scope })
  return shared
}
