import { askGoogle, askGraph, googleRefusal, graphRefusal, lacksScope, needsAccess, type Call, type Refusal } from '../accounts/apis.ts'
import { domainOf } from '../text/addresses.ts'
import { organisationOf } from '../net/hosts.ts'
import { safeName } from '../text/filenames.ts'
import { isPersonalMicrosoft } from '../accounts/discover.ts'
import { UPLOAD_SCOPE } from '../accounts/graph.ts'
import * as log from '../log.ts'
import { fetchFrom, UPLOADING } from '../net/reach.ts'
import { accessToken } from '../accounts/oauth.ts'
import { DRIVE, GOOGLE_UPLOAD_SCOPE } from '../accounts/google.ts'
import { providerOf } from './providers.ts'
import { t } from '../text/words.ts'
import type { Account } from '../accounts/accounts.ts'
import type { Shared } from '../api/compose.js'
import { phrase } from '../text/i18n.ts'

const FOLDER = 'Dispatch'
// OneDrive upload sessions take chunks that are a multiple of 320 KiB.
export const PIECE = 320 * 1024 * 32

const NO_DRIVE = phrase('Google hasn’t allowed Dispatch to put files in this account’s Drive.')
const NO_ONEDRIVE = phrase('Microsoft hasn’t allowed Dispatch to put files in this account’s OneDrive.')
const noDrive = () => needsAccess('google', NO_DRIVE, 'uploads')
const noOneDrive = () => needsAccess('microsoft', NO_ONEDRIVE, 'uploads')

export type File = { filename: string; contentType: string; content: Buffer<ArrayBuffer> }

async function uploadAnswer(response: Response) {
  const answer = await response.json().catch(() => ({}))
  if (response.ok) return answer
  const failed = googleRefusal('Drive', response.status, answer)
  throw lacksScope(failed) ? noDrive() : failed
}

async function toDrive(account: Account, { filename, contentType, content }: File): Promise<Shared> {
  const ask = (path: string, call: Call = {}) => askGoogle(account, `${DRIVE}${path}`, { name: 'Drive', scope: GOOGLE_UPLOAD_SCOPE, refused: noDrive, ...call })
  const q = `name = '${FOLDER}' and mimeType = 'application/vnd.google-apps.folder' and 'root' in parents and trashed = false`
  const { files } = await ask('files', { params: { q, fields: 'files(id)', spaces: 'drive' } })
  const folder = files?.[0]?.id ?? (await ask('files', { method: 'POST', params: { fields: 'id' }, body: { name: FOLDER, mimeType: 'application/vnd.google-apps.folder' } })).id
  const authorization = `Bearer ${await accessToken(account)}`
  const started = await fetchFrom('Drive', `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,webViewLink`, {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': contentType, 'x-upload-content-length': String(content.length) },
    body: JSON.stringify({ name: filename, parents: [folder] }),
  })
  if (!started.ok) await uploadAnswer(started)
  const file = await uploadAnswer(await fetchFrom('Drive', started.headers.get('location') as string, { method: 'PUT', headers: { authorization, 'content-type': contentType }, body: content }, UPLOADING))
  const share = (permission: Record<string, string>) => ask(`files/${file.id}/permissions`, { method: 'POST', params: { fields: 'id' }, body: { role: 'reader', ...permission } })
  let scope: Shared['scope'] = 'anyone'
  try {
    await share({ type: 'anyone' })
  } catch (error) {
    // A Workspace that disallows "anyone" links accepts only sharing with its own domain.
    const domain = domainOf(account.email)
    if ((error as Refusal).status !== 403 || !organisationOf(domain)) throw error
    await share({ type: 'domain', domain })
    scope = 'organization'
  }
  return { link: file.webViewLink, scope }
}

async function toOneDrive(account: Account, { filename, content }: File): Promise<Shared> {
  const path = `me/drive/root:/${FOLDER}/${encodeURIComponent(safeName(filename))}:/createUploadSession`
  const { uploadUrl } = await askGraph(account, path, { method: 'POST', scope: UPLOAD_SCOPE, refused: noOneDrive, body: { item: { '@microsoft.graph.conflictBehavior': 'rename' } } })
  let item: any
  // The upload URL is pre-authorized: a bearer token on the chunks is refused.
  for (let at = 0; at < content.length; at += PIECE) {
    const piece = content.subarray(at, at + PIECE)
    const response = await fetchFrom('OneDrive', uploadUrl, {
      method: 'PUT',
      headers: { 'content-length': String(piece.length), 'content-range': `bytes ${at}-${at + piece.length - 1}/${content.length}` },
      body: piece,
    }, UPLOADING)
    item = await response.json().catch(() => ({}))
    if (!response.ok) throw graphRefusal(response.status, item)
  }
  const link = (reach: string) => askGraph(account, `me/drive/items/${item.id}/createLink`, { method: 'POST', scope: UPLOAD_SCOPE, body: { type: 'view', scope: reach } })
  try {
    return { link: (await link('anonymous')).link.webUrl, scope: 'anyone' }
  } catch (error) {
    // An organisation that disallows anonymous links answers with an error; only an organization-only link works.
    if (isPersonalMicrosoft(account.email) || ![400, 403].includes((error as Refusal).status)) throw error
    return { link: (await link('organization')).link.webUrl, scope: 'organization' }
  }
}

export async function upload(account: Account, file: File) {
  const { cloud } = providerOf(account)
  if (!cloud) throw new Error(t('Only Google and Microsoft accounts can share files as links.'))
  const shared = await (cloud === 'Drive' ? toDrive : toOneDrive)(account, file)
  log.info('cloudfiles: shared a file as a link', { account: account.id, provider: account.kind, bytes: file.content.length, scope: shared.scope })
  return shared
}
