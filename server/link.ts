import { createHash } from 'node:crypto'
import { getSecret, hasSecret, removeSecret, setSecret } from './secrets.ts'
import { refusal } from './refusal.ts'
import { readData, writeData } from './files.ts'
import { calendarOn, settings, updateSettings } from './settings.ts'
import * as log from './log.ts'
import { during } from './stalls.ts'
import * as scheduler from './scheduler.ts'
import { computer } from './text/system.ts'
import { t } from './text/words.ts'
import type { Broadcast, ServerEvent } from './events.js'
import type { ServerState } from './api/link.js'

/*
 * Links this Mac to the user's own Dispatch server (standalone.ts, in Docker), which stays awake while the Mac sleeps.
 * Once linked, the Mac hands over what each area adds here: its accounts with their passwords or sign-ins, Dispatch's
 * own filters, the muted conversations, and every job in schedule.json (snoozes, mail to send later, reminders), which
 * mail/handedJobs.ts hands over and fetches back. The server runs them and applies mute and the filters to new mail; the
 * Mac stops running them but keeps reading, syncing and searching its own copy. What changed is handed over again every
 * 20 seconds, or at once via `soon`. The server's own news (sent, not sent, no reply yet) is relayed to the window.
 *
 * Booking time (AVAILABILITY.md) also goes through the server once it has a public address: the Mac hands over the
 * calendars it follows and Settings → Booking, and creates and lists the links for a message there.
 *
 * Settings hold { server: { url, public } }; the token is stored like the passwords, under TOKEN.
 */

const TOKEN = 'dispatch-server'
const EVERY = 20_000

/**
 * What an area hands the server. `hand` hands over what changed since the last time and returns a failure to report
 * once everything else is handed over, or throws to stop; `takeBack` clears it from the server when this Mac unlinks;
 * `hear` hears the server's news; `status` adds to what Settings shows.
 */
export type Part = {
  hand(): Promise<unknown>
  takeBack?(): Promise<unknown>
  hear?(event: ServerEvent): unknown
  status?(): Partial<ServerState & { linked: true }>
}

// Settings go first, then what they are for (the accounts), then what runs on those (the jobs); unlinking takes them
// back the other way round.
const STAGES = ['settings', 'accounts', 'jobs'] as const
const parts: Record<(typeof STAGES)[number], Part[]> = { settings: [], accounts: [], jobs: [] }

export const addPart = (stage: (typeof STAGES)[number], part: Part) => void parts[stage].push(part)

const inOrder = () => STAGES.flatMap((stage) => parts[stage])

// What this Mac last handed the server, as hashes by what it is, so only changes are sent again.
type Handed = { pieces?: Record<string, string>; each?: Record<string, Record<string, string>> }

const handedOver = (): Handed => readData('link.json', {})
const saveHandedOver = (state: Handed) => writeData('link.json', state)
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('base64url')

/** Hands the server `read()` at /api/link/`key` whenever it changes (none when it is null), and `none` on unlinking. */
export function handOver(key: string, read: () => object | null, none?: object) {
  addPart('settings', {
    async hand() {
      const body = read()
      if (!body || hash(body) === handedOver().pieces?.[key]) return
      await call('PUT', `/api/link/${key}`, body)
      const handed = handedOver()
      saveHandedOver({ ...handed, pieces: { ...handed.pieces, [key]: hash(body) } })
    },
    ...(none && { takeBack: () => call('PUT', `/api/link/${key}`, none) }),
  })
}

/**
 * Hands the server each of `items()` at /api/link/`key`/:id whenever it changes, and removes those gone. One whose body
 * can't be read, or that the server refuses, doesn't hold up the others; `counted` names the field of Settings that
 * counts them.
 */
export function handOverEach(key: string, items: () => { id: string; body: () => object }[], counted?: 'accounts') {
  const kept = () => handedOver().each?.[key] ?? {}
  const remove = (id: string) => call('DELETE', `/api/link/${key}/${encodeURIComponent(id)}`)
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
          let body: object
          try {
            body = item.body()
          } catch (error) {
            failure ??= error
            log.warn(`link: could not read one of ${key} to hand over`, { id: item.id, error })
            continue
          }
          if (sums[item.id] === hash(body)) continue
          try {
            await call('PUT', `/api/link/${key}/${encodeURIComponent(item.id)}`, body)
          } catch (error) {
            // Continue after an error response; an unreachable server would fail every later call too.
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
let ticking: Promise<unknown> | null = null
let again = false
let events: scheduler.Loop | null = null // the server's news stream, while linked
let listening = false // whether that stream is open

/** Whether the server's news is heard now, so what it tells of needn't be asked for. */
export const hearing = () => listening
let state: { reachable: boolean | null; error: string | null; at: string | null } = { reachable: null, error: null, at: null }

export const linked = () => Boolean(settings().server?.url) && hasSecret(TOKEN)

/** The address people outside use to reach the server, once set. */
export const publicAddress = () => (linked() ? (settings().server?.public ?? null) : null)

/** Tells the windows what a part heard from the server or changed here. */
export const announce = (event: ServerEvent) => emit(event)

/** Whether `url` may carry passwords: HTTPS, or HTTP only to this machine or a Tailscale address (the traffic stays local or encrypted). */
export function safe(url: string) {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol === 'https:') return true
  if (parsed.protocol !== 'http:') return false
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  // 127.* counts only as an IP address; a name like 127.evil.example.com is not local.
  if (['localhost', '::1'].includes(host) || /^127\.\d+\.\d+\.\d+$/.test(host) || host.endsWith('.ts.net')) return true
  const [first, second] = host.split('.').map(Number)
  return first === 100 && second >= 64 && second < 128 && /^\d+\.\d+\.\d+\.\d+$/.test(host)
}

/** The reason `url` can't be the server's public address, as a message; null when it can. */
export function publicProblem(url: string) {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return t('That isn’t an address.')
  }
  // The demo's local server (scripts/demo/run.sh) stands in for a public one.
  if (process.env.DISPATCH_LOCAL_BOOKING === '1' && /^(127\.0\.0\.1|localhost)$/.test(parsed.hostname)) return null
  if (parsed.protocol !== 'https:') return t('People book through it from anywhere, so it needs an https:// address.')
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  if (['localhost', '::1'].includes(host) || /^127\.\d+\.\d+\.\d+$/.test(host) || host.endsWith('.localhost')) return t('That address is this machine’s own, which nobody else reaches.')
  if (host.endsWith('.ts.net')) return t('That is a Tailscale address, which only your own devices reach.')
  const [first, second] = host.split('.').map(Number)
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) && ((first === 100 && second >= 64 && second < 128) || first === 10 || (first === 192 && second === 168) || (first === 172 && second >= 16 && second < 32)))
    return t('That address is a private network’s, which people outside don’t reach.')
  return null
}

/** Whether booking is available: linked to a server with a public address, and calendars on. */
export const bookable = () => Boolean(publicAddress()) && calendarOn()

/**
 * Sets the server's public address, or clears it with ''. Returns whether a Dispatch server answered there; that is all
 * the Mac can check, since it may be on the same network.
 */
export async function setPublic(address: string) {
  if (!linked()) throw new Error(t('Link Dispatch to a server first.'))
  address = String(address ?? '').trim().replace(/\/+$/, '')
  if (!address) {
    updateSettings({ server: { ...settings().server, public: undefined } })
    soon()
    return { public: null, answers: null }
  }
  if (!/^[a-z]+:\/\//i.test(address)) address = `https://${address}`
  const problem = publicProblem(address)
  if (problem) throw new Error(problem)
  updateSettings({ server: { ...settings().server, public: address } })
  soon()
  return { public: address, answers: await answersAt(address) }
}

/** Whether the server's booking pages answer at `address`. */
export async function answersAt(address: string) {
  try {
    const res = await fetch(`${address}/book`, { signal: AbortSignal.timeout(10_000), redirect: 'follow' })
    return res.headers.get('x-dispatch') === 'booking'
  } catch {
    return false
  }
}

/** A booking request to the server; throws a readable error, including when not linked. */
export async function booking(method: string, path: string, body?: unknown) {
  if (!bookable()) throw refusal(409, t('Booking needs a Dispatch server with a public address.'))
  await tick()
  return call(method, `/api/link/booking${path}`, body)
}

const base = () => (settings().server as { url: string }).url.replace(/\/+$/, '')

/** A request to the server; throws the server's error message. */
export async function call(method: string, path: string, body?: unknown, { url = base(), token = getSecret(TOKEN) } = {}): Promise<any> {
  // The token and the handed-over data (including passwords) go only to the linked server, never to a redirect target.
  const res = await fetch(`${url}${path}`, {
    method,
    headers: { 'x-dispatch-token': token, ...(body !== undefined && { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
  })
  if (res.status >= 300 && res.status < 400) {
    const place = res.headers.get('location') ?? ''
    throw refusal(res.status, t('The server sent the request on to {host}, which Dispatch did not follow. Link to that address instead.', { host: URL.canParse(place, url) ? new URL(place, url).host : place }))
  }
  const answer = await res.json().catch(() => ({}))
  if (res.status === 401) throw refusal(401, t('The server didn’t take the token.'))
  if (!res.ok) throw refusal(res.status, answer.error ?? t('The server answered {status}.', { status: res.status }))
  return answer
}

/**
 * Links this Mac to the server at `url` using `token` and hands over everything. The public address defaults to `url`
 * if the booking pages answer there. Throws a readable error when the address isn't safe for passwords, the server is
 * unreachable or rejects the token.
 */
export async function link(url: string, token: string) {
  url = String(url ?? '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`
  if (!safe(url)) throw new Error(computer(t('Passwords go to the server, so it needs an https:// address (or http:// on this Mac or over Tailscale).')))
  const hello = await call('GET', '/api/link', undefined, { url, token: String(token ?? '').trim() }).catch((error) => {
    throw error.status ? error : new Error(t('No Dispatch server answers at {host}.', { host: new URL(url).host }))
  })
  if (!hello.dispatch) throw new Error(t('What answers at {host} isn’t a Dispatch server.', { host: new URL(url).host }))
  setSecret(TOKEN, String(token).trim())
  // Use the same address for booking unless only this Mac or its network can reach it; a different one can be set later.
  const open = !publicProblem(url) && (await answersAt(url))
  updateSettings({ server: { url, ...(open && { public: url }) } })
  saveHandedOver({})
  log.info('link: linked to a Dispatch server', { host: new URL(url).host })
  listen()
  await tick()
  return status()
}

const backwards = () => [...STAGES].reverse().flatMap((stage) => parts[stage])

/**
 * Unlinks: what was handed over is taken back from the server, the jobs it runs back to this Mac. With `anyway`,
 * unlinks even if the server is unreachable, leaving its data there.
 */
export async function unlink({ anyway = false } = {}) {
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
  saveHandedOver({})
  log.info('link: unlinked from the Dispatch server')
}

/** For Settings: the server, whether it answers, and how much still waits on this Mac. */
export function status(): ServerState {
  if (!linked()) return { linked: false }
  const server = settings().server as { url: string; public?: string }
  const counts = Object.assign({ accounts: 0, jobs: 0, waiting: 0 }, ...inOrder().map((part) => part.status?.() ?? {}))
  return { linked: true, url: server.url, public: server.public ?? null, ...state, ...counts }
}

/** Starts handing over every 20 seconds and whenever `soon` is called; `onEvent` receives the server's news. */
export function start(onEvent: Broadcast) {
  emit = onEvent
  timer?.stop()
  timer = scheduler.every(EVERY, () => tick())
  if (linked()) {
    listen()
    tick()
  }
}

/** Hands over after 500 ms instead of waiting for the 20-second tick, batching changes made together. */
let pending: scheduler.Loop | null = null
export function soon() {
  if (!linked() || pending?.running) return
  pending = scheduler.after(500, () => tick())
}

/** Hands the server what changed since last time, stage by stage. */
function tick() {
  if (!linked()) return Promise.resolve()
  if (ticking) {
    again = true
    return ticking
  }
  ticking = during('link', handAll)
    .then(() => (state = { reachable: true, error: null, at: new Date().toISOString() }))
    .catch((error) => {
      if (state.error !== error.message) log.warn('link: could not hand over to the Dispatch server', { error })
      state = { ...state, reachable: false, error: error.message }
    })
    .finally(() => {
      ticking = null
      emit({ type: 'server' })
      if (again) (again = false), tick()
    })
  return ticking
}

async function handAll() {
  let failure: unknown = null
  for (const part of inOrder()) {
    const failed = await part.hand()
    failure ??= failed
  }
  // A failure deferred by a part is reported now that the rest has been handed over.
  if (failure) throw failure
}

/** Streams the server's news while linked and relays it to the window: mail sent or not, replies not received. */
function listen() {
  stopListening()
  let wait = 5_000
  events = scheduler.retrying(async (again, signal) => {
    try {
      // Redirects aren't followed, as in `call`: the token goes only to the linked server.
      const res = await fetch(`${base()}/api/events`, { headers: { 'x-dispatch-token': getSecret(TOKEN) }, redirect: 'manual', signal })
      if (!res.ok) throw new Error(t('The server answered {status}.', { status: res.status }))
      wait = 5_000
      listening = true
      let rest = ''
      for await (const chunk of res.body!.pipeThrough(new TextDecoderStream())) {
        rest += chunk
        const messages = rest.split('\n\n')
        rest = messages.pop() as string
        for (const message of messages) {
          const data = message.split('\n').find((line) => line.startsWith('data: '))
          if (data) heard(JSON.parse(data.slice(6)))
        }
      }
    } catch (error) {
      if (signal.aborted) return
      log.failing('link-events', 'link: not hearing the Dispatch server', { error })
    } finally {
      listening = false
    }
    again(wait)
    wait = Math.min(wait * 2, 5 * 60_000)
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
