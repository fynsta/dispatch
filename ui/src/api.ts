import * as v from 'valibot'
import { contracts } from '../../server/api/routes.ts'
import { byLine } from '../../server/text/lines.ts'
import { queryOf } from '../../server/system/dispatchLinks.ts'
import type { Account } from '../../server/api/accounts.ts'
import type { StreamPart } from '../../server/api/ai.ts'
import type { Summary } from '../../server/api/mail.ts'
import type { All, Answer, Args, At, Body, Lines, Params, Streams } from '../../server/api/routes.ts'

const token = new URLSearchParams(location.search).get('token') ?? sessionStorage.getItem('token') ?? ''
sessionStorage.setItem('token', token)
export const draftWindow = new URLSearchParams(location.search).get('window')
export const menubarWindow = new URLSearchParams(location.search).get('menubar') === '1'
const appWindow = new URLSearchParams(location.search).get('main')
export const poppedOut = Boolean(appWindow) && new URLSearchParams(location.search).get('poppedOut') === '1'
// crypto.randomUUID is missing on a page that isn't served securely.
const mainWindow = appWindow ?? (draftWindow || menubarWindow ? null : Math.random().toString(36).slice(2))
const page = crypto.getRandomValues(new Uint32Array(4)).join('-')
export const mailtoAsked = new URLSearchParams(location.search).get('mailto') ?? sessionStorage.getItem('mailto')
if (mailtoAsked) sessionStorage.setItem('mailto', mailtoAsked)
export const signedInByToken = token !== ''
let signedInByCookie = false
history.replaceState(
  null,
  '',
  draftWindow
    ? `${location.pathname}?window=${encodeURIComponent(draftWindow)}`
    : menubarWindow
      ? `${location.pathname}?menubar=1`
    : appWindow
      ? `${location.pathname}?main=${encodeURIComponent(appWindow)}${poppedOut ? '&poppedOut=1' : ''}`
      : location.pathname,
)

async function request(route: keyof All, url: string, { json, bytes, signal }: { json?: unknown; bytes?: BodyInit; signal?: AbortSignal } = {}): Promise<Response> {
  const response = await fetch(url, {
    method: route.split(' ')[0],
    headers: { 'x-dispatch-token': token, 'x-dispatch-page': page, 'content-type': bytes === undefined ? 'application/json' : 'application/octet-stream' },
    body: bytes ?? (json === undefined ? undefined : JSON.stringify(json)),
    signal,
  })
  if (response.ok) return response
  if (response.status === 401 && signedInByCookie && (await sessionStatus()) === 401) location.reload()
  const data = await response.json().catch(() => ({}))
  const fields: Omit<ServerError, keyof Error> = {
    status: response.status,
    access: data.access,
    permission: data.permission,
    accountId: data.accountId,
    servers: data.servers,
    privacy: data.privacy,
    needs: data.needs,
  }
  throw Object.assign(new Error(data.error ?? `${response.status} ${response.statusText}`), fields)
}

export type ServerError = Error & { status?: number; access?: Account['kind']; permission?: string; accountId?: string; servers?: boolean; privacy?: boolean; needs?: string }

function address(route: keyof All, params: Record<string, string> = {}, asked?: Record<string, string | number | undefined>) {
  const path = route.split(' ')[1].replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name]))
  return asked ? `${path}?${queryOf(asked)}` : path
}

const partsOf = (route: keyof All, args: unknown[]) => (/:\w/.test(route) ? args : [{}, ...args]) as [Record<string, string>, unknown?]

export function urlOf<K extends keyof All>(route: K, ...args: At<K>): string {
  const [params, asked] = partsOf(route, args)
  return address(route, params, asked as Record<string, string | undefined> | undefined)
}

export async function call<K extends keyof All>(route: K, ...args: Args<K>): Promise<Answer<K>> {
  const [params, given] = partsOf(route, args)
  const response = route.startsWith('GET ')
    ? await request(route, address(route, params, given as Record<string, string | undefined> | undefined))
    : await request(route, address(route, params), { json: given ?? {} })
  return answerOf(route, response)
}

async function answerOf<K extends keyof All>(route: K, response: Response): Promise<Answer<K>> {
  return v.parse(contracts[route].answer, await response.json().catch(() => ({}))) as Answer<K>
}

export async function apiLines<K extends Streams>(route: K, body: Body<K>, signal: AbortSignal, onLine: (line: Lines<K>) => void): Promise<void> {
  const reader = (await request(route, address(route), { json: body, signal })).body!.getReader()
  const take = byLine((line) => line.trim() && onLine(v.parse(contracts[route].lines!, JSON.parse(line)) as Lines<K>))
  for (;;) {
    const { value, done } = await reader.read()
    if (signal.aborted) return
    take(done ? undefined : value)
    if (done) return
  }
}

export async function apiStream<K extends Streams>(route: K, body: Body<K>, signal: AbortSignal, onText: (text: string, part: Lines<K>) => void): Promise<void> {
  await apiLines(route, body, signal, (line) => {
    const part = line as StreamPart
    if (part.error) throw Object.assign(new Error(part.error), { part })
    onText(part.text ?? '', line)
  })
}

export async function apiBytes<K extends keyof All>(route: K, params: Params<K>, bytes: ArrayBuffer): Promise<void> {
  await request(route, address(route, params), { bytes })
}

export async function apiFile<K extends keyof All>(route: K, body: Body<K>): Promise<Blob> {
  return (await request(route, address(route), { json: body })).blob()
}


const sessionStatus = () =>
  fetch(address('POST /api/session'), { method: 'POST', headers: { 'x-dispatch-token': token } }).then(
    (response) => response.status,
    () => undefined,
  )

export async function openSession() {
  const status = await sessionStatus()
  signedInByCookie = !signedInByToken && status !== 401 && status !== 429
  const signedIn = signedInByToken || signedInByCookie
  if (signedIn) sessionStorage.removeItem('mailto')
  return signedIn
}

export const signOut = () => call('POST /api/sign-out').then(() => location.reload())

export const eventFileUrl = (id: string) => urlOf('GET /api/event/ics', { id })

export const taskFileUrl = (id: string) => urlOf('GET /api/tasks/files/:file', { file: id })

export const attachmentUrl = (m: Summary, index: number) =>
  urlOf('GET /api/attachment', { ...messageAsked(m), index: String(index) })

export const thumbnailUrl = (m: Summary, index: number) =>
  urlOf('GET /api/thumbnail', { ...messageAsked(m), index: String(index) })

export async function emlFile(m: Summary): Promise<{ blob: Blob; name: string }> {
  const response = await request('GET /api/eml', urlOf('GET /api/eml', messageAsked(m)))
  const disposition = response.headers.get('content-disposition') ?? ''
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
  const name = encoded ? decodeURIComponent(encoded) : (/filename="([^"]*)"/i.exec(disposition)?.[1] ?? 'Message.eml')
  return { blob: await response.blob(), name }
}
export const mboxUrl = (folder: { account: string; folder: string; name: string }) => urlOf('GET /api/mbox', folder)

export function handOver(messages: Summary[], name: string, { eml = false } = {}) {
  const selection = crypto.randomUUID()
  const ready = call('POST /api/mbox', { selection, items: messages.map((m) => ({ accountId: m.accountId, folder: m.folder, uid: m.uid })) })
  return { url: `${location.origin}${eml ? urlOf('GET /api/eml', { selection }) : urlOf('GET /api/mbox', { selection, name })}`, ready }
}

export async function importMail(account: string, folder: string, file: File): Promise<Answer<'POST /api/import'>> {
  return answerOf('POST /api/import', await request('POST /api/import', urlOf('POST /api/import', { account, folder, name: file.name }), { bytes: file }))
}

export const pictureUrl = (address: string) => urlOf('GET /api/picture', { address })
export const feedIconUrl = (id: string, version: string) => urlOf('GET /api/feeds/:id/icon', { id }, { v: version })
export const feedPageIconUrl = (uid: number) => urlOf('GET /api/feeds/items/:uid/icon', { uid: String(uid) })
export const opmlUrl = () => urlOf('GET /api/feeds/opml')
export const settingsFileUrl = () => urlOf('GET /api/settings/file')

export const events = (window?: string) => new EventSource(urlOf('GET /api/events', { page, ...(window ? { window } : mainWindow && { main: mainWindow }) }))

export const itemOf = (m: Pick<Summary, 'accountId' | 'folder' | 'uid' | 'messageId'>) => ({ accountId: m.accountId, folder: m.folder, uid: m.uid, messageId: m.messageId })

export const messageAsked = (m: Pick<Summary, 'accountId' | 'folder' | 'uid'>) => ({ account: m.accountId, folder: m.folder, uid: String(m.uid) })
