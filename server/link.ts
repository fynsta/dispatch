import { createHmac, randomBytes } from 'node:crypto'
import * as v from 'valibot'
import { BlockList, isIPv4 } from 'node:net'
import { hostIn, hostOf, typedUrl } from './net/hosts.ts'
import { isLoopback, isPrivateAddress } from './net/public-only.ts'
import { fetchFrom } from './net/reach.ts'
import { getSecret, hasSecret, removeSecret, setSecret } from './secrets.ts'
import { refusal } from './refusal.ts'
import { readData, writeData } from './files.ts'
import { alwaysOn } from './platform.ts'
import { isOn, storedSetting, updateSettings } from './settings.ts'
import * as log from './log.ts'
import { during } from './stalls.ts'
import * as scheduler from './scheduler.ts'
import { computer } from './text/system.ts'
import { eventData } from './text/lines.ts'
import { t } from './text/words.ts'
import type { Broadcast, ServerEvent } from './events.ts'
import { serverCaller, type Caller } from './net/serverCall.ts'
import type { ServerState } from './api/link.ts'
import type { Called } from './api/contract.ts'
import { routes } from './api/handing.ts'
import { MINUTE_MS, SECOND_MS } from './text/dates.ts'

const TOKEN = 'dispatch-server'
const HASH_KEY = 'dispatch-server-hashes'
const EVERY = 20 * SECOND_MS

export type Part = {
  hand(): Promise<unknown>
  takeBack?(): Promise<unknown>
  hear?(event: ServerEvent): unknown
  status?(): Partial<ServerState & { linked: true }>
}

const STAGES = ['settings', 'accounts', 'jobs'] as const
const parts: Record<(typeof STAGES)[number], Part[]> = { settings: [], accounts: [], jobs: [] }

export const addPart = (stage: (typeof STAGES)[number], part: Part) => void parts[stage].push(part)

const inOrder = () => STAGES.flatMap((stage) => parts[stage])

type Handed = { pieces?: Record<string, string>; each?: Record<string, Record<string, string>> }

const handedOver = (): Handed => readData('link.json', {})
const saveHandedOver = (state: Handed) => writeData('link.json', state)

function hashKey() {
  if (!hasSecret(HASH_KEY)) setSecret(HASH_KEY, randomBytes(32).toString('base64url'))
  return getSecret(HASH_KEY)
}

const hash = (value: unknown) => createHmac('sha256', hashKey()).update(JSON.stringify(value)).digest('base64url')

type Handing = Called<typeof routes>
type Body<N> = N extends keyof Handing ? (Handing[N] extends { body: infer B } ? B : never) : never
type Single = { [N in keyof Handing]: N extends `PUT /api/link/${infer K}` ? (K extends `${string}/${string}` ? never : K) : never }[keyof Handing]
type Each = { [N in keyof Handing]: N extends `PUT /api/link/${infer K}/:id` ? K : never }[keyof Handing]

const byName = (name: string, input?: unknown, params?: Record<string, string>) => (call as unknown as Caller<Record<string, { body: unknown; answer: unknown }>>)(name, input, { params })

export function handOver<K extends Single>(key: K, read: () => Body<`PUT /api/link/${K}`> | null, none?: Body<`PUT /api/link/${K}`>) {
  addPart('settings', {
    async hand() {
      const body = read()
      if (!body || hash(body) === handedOver().pieces?.[key]) return
      await byName(`PUT /api/link/${key}`, body)
      const handed = handedOver()
      saveHandedOver({ ...handed, pieces: { ...handed.pieces, [key]: hash(body) } })
    },
    ...(none && { takeBack: () => byName(`PUT /api/link/${key}`, none) }),
  })
}

export function handOverEach<K extends Each>(key: K, items: () => { id: string; body: () => Body<`PUT /api/link/${K}/:id`> }[], counted?: 'accounts') {
  const kept = () => handedOver().each?.[key] ?? {}
  const remove = (id: string) => byName(`DELETE /api/link/${key}/:id`, undefined, { id })
  const keep = (sums: Record<string, string>) => {
    const handed = handedOver()
    saveHandedOver({ ...handed, each: { ...handed.each, [key]: sums } })
  }
  addPart('accounts', {
    async hand() {
      const sums = { ...kept() }
      const listed = items()
      let failure: unknown = null
      try {
        for (const item of listed) {
          let body
          try {
            body = item.body()
          } catch (error) {
            failure ??= error
            log.warn(`link: could not read one of ${key} to hand over`, { id: item.id, error })
            continue
          }
          if (sums[item.id] === hash(body)) continue
          try {
            await byName(`PUT /api/link/${key}/:id`, body, { id: item.id })
          } catch (error) {
            if (!(error as { status?: number }).status) throw error
            failure ??= error
            log.warn(`link: the Dispatch server refused one of ${key}`, { id: item.id, error })
            continue
          }
          sums[item.id] = hash(body)
          log.info(`link: handed one of ${key} to the Dispatch server`, { id: item.id })
        }
        for (const id of Object.keys(sums)) {
          if (listed.some((item) => item.id === id)) continue
          await remove(id)
          delete sums[id]
        }
      } finally {
        keep(sums)
      }
      return failure
    },
    async takeBack() {
      for (const id of Object.keys(kept())) await remove(id)
    },
    ...(counted && { status: () => ({ [counted]: Object.keys(kept()).length }) }),
  })
}

let emit: Broadcast = () => {}
let timer: scheduler.Loop | null = null
let events: scheduler.Loop | null = null
let listening = false

export const hearing = () => listening
let state: { reachable: boolean | null; error: string | null; at: string | null } = { reachable: null, error: null, at: null }

type Linked = { url: string; public?: string }
const server = () => storedSetting<Linked>('server')

export const linked = () => Boolean(server()?.url) && hasSecret(TOKEN)

export const serverRuns = () => alwaysOn() || linked()

export const publicAddress = () => (linked() ? (server()?.public ?? null) : null)

export const announce = (event: ServerEvent) => emit(event)

const TAILNET = new BlockList()
TAILNET.addSubnet('100.64.0.0', 10)
const onTailnet = (host: string) => host.endsWith('.ts.net') || (isIPv4(host) && TAILNET.check(host))

export function safe(url: string) {
  const host = hostIn(url)
  if (host === null) return false
  const { protocol } = new URL(url)
  return protocol === 'https:' || (protocol === 'http:' && (isLoopback(host) || onTailnet(host)))
}

export function publicProblem(url: string) {
  const host = hostIn(url)
  if (host === null) return t('That isn’t an address.')
  if (process.env.DISPATCH_LOCAL_BOOKING === '1' && isLoopback(host)) return null
  if (new URL(url).protocol !== 'https:') return t('Booking needs an https:// address.')
  if (isLoopback(host)) return t('Only this computer can reach that address.')
  if (onTailnet(host)) return t('Only your own devices can reach a Tailscale address.')
  if (isPrivateAddress(host)) return t('People outside your network can’t reach that address.')
  return null
}

const addressFrom = (typed: string) => typedUrl(String(typed ?? '')).replace(/\/+$/, '')

export const bookable = () => Boolean(publicAddress()) && isOn('calendar')

export async function setPublic(address: string) {
  if (!linked()) throw new Error(t('Link Dispatch to a server first.'))
  address = addressFrom(address)
  if (!address) {
    updateSettings({ server: { ...server(), public: undefined } })
    soon()
    return { public: null, answers: null }
  }
  const problem = publicProblem(address)
  if (problem) throw new Error(problem)
  updateSettings({ server: { ...server(), public: address } })
  soon()
  return { public: address, answers: await answersAt(address) }
}

async function answersAt(address: string) {
  try {
    const res = await fetch(`${address}/book`, { signal: AbortSignal.timeout(10 * SECOND_MS), redirect: 'follow' })
    return res.headers.get('x-dispatch') === 'booking'
  } catch {
    return false
  }
}

export const booking: Caller<Handing> = async (name, input, options) => {
  if (!bookable()) throw refusal(409, t('Booking needs a Dispatch server with a public address.'))
  await tick()
  return call(name, input, options)
}

const base = () => (server() as Linked).url

function reaching(url: string, token: string): Caller<Handing> {
  const call = serverCaller<Handing>(routes, url, token, (address, init) => fetchFrom(hostOf(url), address, init))
  return (name, input, options) =>
    call(name, input, options).catch((error) => {
      const { status, location } = error
      if (!status) throw error
      if (status >= 300 && status < 400) {
        const place = location ?? ''
        throw refusal(status, t('The server redirects to {host}. Link to that address instead.', { host: URL.canParse(place, url) ? new URL(place, url).host : place }))
      }
      if (status === 401) throw refusal(401, t('The server refused the token.'))
      throw refusal(status, error.message || t('The server answered {status}.', { status }))
    })
}

export const call: Caller<Handing> = (name, input, options) => reaching(base(), getSecret(TOKEN))(name, input, options)

export async function link(url: string, token: string) {
  url = addressFrom(url)
  if (!safe(url)) throw new Error(computer(t('Use an https:// address, or http:// on this Mac or over Tailscale.')))
  await reaching(url, String(token ?? '').trim())('GET /api/link').catch((error) => {
    if (error.status) throw error
    throw new Error(error instanceof v.ValiError ? t('What answers at {host} isn’t a Dispatch server.', { host: hostOf(url) }) : t('No Dispatch server answers at {host}.', { host: hostOf(url) }))
  })
  setSecret(TOKEN, String(token).trim())
  const open = !publicProblem(url) && (await answersAt(url))
  updateSettings({ server: { url, ...(open && { public: url }) } })
  saveHandedOver({})
  log.info('link: linked to a Dispatch server', { host: hostOf(url) })
  listen()
  await tick()
  return status()
}

const backwards = () => [...STAGES].reverse().flatMap((stage) => parts[stage])

export async function unlink({ anyway }: { anyway: boolean }) {
  if (!linked()) return
  try {
    for (const part of backwards()) await part.takeBack?.()
  } catch (error) {
    if (!anyway) throw new Error(t('The server can’t be reached to take back what it runs ({error}).', { error: (error as Error).message }))
  }
  stopListening()
  state = { reachable: null, error: null, at: null }
  updateSettings({ server: undefined })
  removeSecret(TOKEN)
  removeSecret(HASH_KEY)
  saveHandedOver({})
  log.info('link: unlinked from the Dispatch server')
}

export function status(): ServerState {
  if (!linked()) return { linked: false }
  const { url, public: address } = server() as Linked
  const counts = Object.assign({ accounts: 0, jobs: 0, waiting: 0 }, ...inOrder().map((part) => part.status?.() ?? {}))
  return { linked: true, url, public: address ?? null, ...state, ...counts }
}

export function start(onEvent: Broadcast) {
  emit = onEvent
  timer?.stop()
  timer = scheduler.every(EVERY, () => tick())
  if (linked()) {
    listen()
    tick()
  }
}

let pending: scheduler.Loop | null = null
export function soon() {
  if (!linked() || pending?.running) return
  pending = scheduler.after(500, () => tick())
}

const tick = scheduler.oneAtATime(async () => {
  if (!linked()) return
  await during('link', handAll)
    .then(() => (state = { reachable: true, error: null, at: new Date().toISOString() }))
    .catch((error) => {
      if (state.error !== error.message) log.warn('link: could not hand over to the Dispatch server', { error })
      state = { ...state, reachable: false, error: error.message }
    })
  emit({ type: 'server' })
})

async function handAll() {
  let failure: unknown = null
  for (const part of inOrder()) {
    const failed = await part.hand()
    failure ??= failed
  }
  if (failure) throw failure
}

function listen() {
  stopListening()
  let failures = 0
  events = scheduler.retrying(async (again, signal) => {
    try {
      const res = await fetch(`${base()}/api/events`, { headers: { 'x-dispatch-token': getSecret(TOKEN) }, redirect: 'manual', signal })
      if (!res.ok) throw new Error(t('The server answered {status}.', { status: res.status }))
      failures = 0
      listening = true
      for await (const data of eventData(res.body!)) heard(JSON.parse(data))
    } catch (error) {
      if (signal.aborted) return
      log.failing('link-events', 'link: not hearing the Dispatch server', { error })
    } finally {
      listening = false
    }
    again(scheduler.backoff(5 * SECOND_MS, failures++, 5 * MINUTE_MS))
  })
}

function stopListening() {
  events?.stop()
  events = null
}

function heard(event: ServerEvent) {
  log.recovered('link-events')
  if (event.type === 'notice') emit(event)
  for (const part of inOrder()) part.hear?.(event)
}
