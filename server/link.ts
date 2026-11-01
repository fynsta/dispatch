import { createHash } from 'node:crypto'
import { DEFAULTS } from './calendar/availability.ts'
import { linkId } from './calendar/booking.ts'
import * as calendars from './calendar/calendars.ts'
import { calendarChoices } from './calendar/choices.ts'
import { getSecret, hasSecret, removeSecret, setSecret } from './secrets.ts'
import { jobs, saveJobs } from './mail/schedule.ts'
import { listAccounts } from './accounts/accounts.ts'
import { localRules } from './mail/rules.ts'
import { muted } from './mail/mute.ts'
import { oauthClients } from './accounts/oauth.ts'
import { readData, writeData } from './files.ts'
import { settings, updateSettings } from './settings.ts'
import * as log from './log.ts'
import { during } from './stalls.ts'
import * as scheduler from './scheduler.ts'
import { computer } from './system.ts'
import { t } from './words.ts'

/*
 * This Mac linked to a Dispatch server of the user's own (standalone.js, in Docker), which stays awake when the Mac
 * sleeps. Once linked, the Mac hands it every account with its password or sign-in, Dispatch's own filters and the muted
 * conversations, and every job in schedule.json: snoozes, mail to send later and reminders. The server runs them, and
 * runs mute and the filters on new mail; the Mac stops running them and keeps reading, syncing and searching its own copy.
 *
 * Jobs are made here as before and handed over as soon as the server answers, then leave this Mac, so a job is run in one
 * place only. Those the server can't do stay and run here: a message that is being sent, one to sign or encrypt (the keys
 * stay on the Mac), and a snooze moved offline whose messages have no UIDs yet. What the Mac changes goes again, every
 * 20 seconds or at once when it changes; the server's own news (sent, not sent, no reply yet) is relayed to the window.
 *
 * Booking time (AVAILABILITY.md) goes through the server too, once it has a public address people outside reach it by:
 * the Mac hands it which calendars it follows and Settings → Booking, and makes and lists the links for one message there.
 *
 * Settings keep { server: { url, public } } and { booking: { settings, personal: { id, open } } }; the token is kept as
 * the passwords are, under TOKEN.
 */

const TOKEN = 'dispatch-server'
const EVERY = 20_000

// What this Mac last handed the server: { accounts: { [id]: hash }, oauth, muted, rules: hashes }, so that only what
// changed goes again.
type Handed = { accounts?: Record<string, string>; oauth?: string; muted?: string; rules?: string; calendars?: string; booking?: string }
type Job = import('./mail/schedule.ts').Job
type Account = import('./accounts/accounts.ts').Account

const handedOver = (): Handed => readData('link.json', {})
const saveHandedOver = (state: Handed) => writeData('link.json', state)

let emit: import('./events.js').Broadcast = () => {}
let timer: scheduler.Loop | null = null
let ticking: Promise<unknown> | null = null
let again = false
let events: scheduler.Loop | null = null // the stream of the server's news, while linked
let remote: Job[] = [] // the server's jobs, as last fetched
let state: { reachable: boolean | null; error: string | null; at: string | null } = { reachable: null, error: null, at: null }

export const linked = () => Boolean(settings().server?.url) && hasSecret(TOKEN)

/**
 * Whether `url` may carry passwords: HTTPS, or HTTP only where the network itself is private and encrypted or never leaves
 * the machine (this machine, and Tailscale's addresses).
 */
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
  // 127.* only as an address: a name such as 127.evil.example.com is anyone's.
  if (['localhost', '::1'].includes(host) || /^127\.\d+\.\d+\.\d+$/.test(host) || host.endsWith('.ts.net')) return true
  const [a, b] = host.split('.').map(Number)
  return a === 100 && b >= 64 && b < 128 && /^\d+\.\d+\.\d+\.\d+$/.test(host)
}

/** Why `url` can't be the address people outside reach the server by, in words; null when it can be. */
export function publicProblem(url: string) {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return t('That isn’t an address.')
  }
  // A demo's server, on this Mac (scripts/demo/run.sh), is reached as people outside would reach a real one.
  if (process.env.DISPATCH_LOCAL_BOOKING === '1' && /^(127\.0\.0\.1|localhost)$/.test(parsed.hostname)) return null
  if (parsed.protocol !== 'https:') return t('People book through it from anywhere, so it needs an https:// address.')
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  if (['localhost', '::1'].includes(host) || /^127\.\d+\.\d+\.\d+$/.test(host) || host.endsWith('.localhost')) return t('That address is this machine’s own, which nobody else reaches.')
  if (host.endsWith('.ts.net')) return t('That is a Tailscale address, which only your own devices reach.')
  const [a, b] = host.split('.').map(Number)
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) && ((a === 100 && b >= 64 && b < 128) || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32)))
    return t('That address is a private network’s, which people outside don’t reach.')
  return null
}

/** The address people outside reach the server by, once given. */
export const publicAddress = () => (linked() ? (settings().server?.public ?? null) : null)

/** Whether booking time can show at all: linked to a server with a public address, and calendars on. */
export const bookable = () => Boolean(publicAddress()) && settings().calendar !== false

/**
 * Sets the address people outside reach the server by, or takes it away with ''; returns whether a Dispatch server
 * answered at it, which is as far as the Mac can tell, as it may be on the same network.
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

/** Settings → Booking as kept, with the user's own link made the first time it is asked for. */
export function bookingSettings() {
  let kept = settings().booking ?? {}
  // Busy in was once the whole list of calendars that count, saved at the first change, which left out every calendar added
  // after it; now only what differs from the default is kept.
  if (Array.isArray(kept.settings?.busyIn)) {
    const { busyIn, ...rest } = kept.settings
    const busy = Object.fromEntries(calendars.list().flatMap((c) => (busyIn.includes(c.id) === !c.hidden ? [] : [[c.id, busyIn.includes(c.id)]])))
    kept = { ...kept, settings: { ...rest, busy } }
    updateSettings({ booking: kept })
  }
  if (kept.personal?.id) return kept
  const name = kept.settings?.name || listAccounts()[0]?.name || ''
  const made = { ...kept, personal: { id: linkId(name), open: true } }
  updateSettings({ booking: made })
  return made
}

/**
 * An account's main calendar of those Dispatch can write to, which a booking from its mail goes into: the one named as its
 * address, as Google's own is, else Outlook's and iCloud's own ("Calendar", "Kalender", "Home"), else its first; null for
 * an account without one.
 */
export function mainCalendar(accountId: string, writable = calendars.writable()) {
  const account = listAccounts().find((a: Account) => a.id === accountId)
  const own = writable.filter((c) => c.source === accountId)
  if (!account || !own.length) return null
  return (
    own.find((c) => c.name.toLowerCase() === account.email.toLowerCase()) ??
    own.find((c) => /^(calendar|kalender|home|default|personal calendar)$/i.test(c.name)) ??
    own[0]
  ).id
}

/** Settings → Booking to begin with, beside availability.js's: the first account's name and its main calendar. */
export function bookingDefaults() {
  const first = listAccounts()[0]
  const name = first?.name || ''
  const writable = calendars.writable()
  const into = writable.find((c) => c.id === (first && mainCalendar(first.id, writable))) ?? writable[0]
  const kind = listAccounts().find((a: Account) => a.id === into?.source)?.kind
  return {
    ...DEFAULTS,
    busy: {},
    bookedIn: into?.id ?? null,
    title: name ? `{name} and ${name.split(' ')[0]}` : '{name}',
    place: ['google', 'microsoft'].includes(kind ?? '') ? 'meeting' : '',
    notes: '',
    name,
    line: 'Pick a time for a call.',
  }
}

/**
 * What the server is handed of Settings → Booking: the settings with the defaults and this Mac's time zone, the link and the address.
 */
function bookingHanded(): import('./api/link.js').BookingHanded {
  if (!bookable()) return { settings: null }
  const { settings: own = {}, personal } = bookingSettings()
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return { settings: { ...bookingDefaults(), ...own, zone }, personal, address: publicAddress() }
}

/** A request about booking to the server; throws in words, and when not linked. */
export async function booking(method: string, path: string, body?: unknown) {
  if (!bookable()) throw Object.assign(new Error(t('Booking needs a Dispatch server with a public address.')), { status: 409 })
  await tick()
  return call(method, `/api/link/booking${path}`, body)
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('base64url')
const base = () => (settings().server as { url: string }).url.replace(/\/+$/, '')

/** A request to the server; throws its error in words. */
async function call(method: string, path: string, body?: unknown, { url = base(), token = getSecret(TOKEN) } = {}): Promise<any> {
  // The token and what is handed over (passwords among it) go to the server linked to, and to no other place it names.
  const res = await fetch(`${url}${path}`, {
    method,
    headers: { 'x-dispatch-token': token, ...(body !== undefined && { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
  })
  if (res.status >= 300 && res.status < 400) {
    const place = res.headers.get('location') ?? ''
    throw Object.assign(new Error(t('The server sent the request on to {host}, which Dispatch did not follow. Link to that address instead.', { host: URL.canParse(place, url) ? new URL(place, url).host : place })), { status: res.status })
  }
  const answer = await res.json().catch(() => ({}))
  if (res.status === 401) throw Object.assign(new Error(t('The server didn’t take the token.')), { status: 401 })
  if (!res.ok) throw Object.assign(new Error(answer.error ?? t('The server answered {status}.', { status: res.status })), { status: res.status })
  return answer
}

/** Whether the server could do `job` without this Mac. */
export function handable(job: Job) {
  // One held for Undo is this Mac's to send, or take back.
  if (job.kind === 'send') return !job.sending && !job.held && !job.draft.sign && !job.draft.encrypt
  if (job.kind === 'snooze') return job.messages.every((m) => (m.uid ?? 0) > 0)
  return true
}

/**
 * Links this Mac to the server at `url`, which takes `token`, and hands it everything at once; the public address is the
 * same when people outside reach the booking pages there. Throws in words when the
 * address isn't safe for passwords, the server can't be reached or doesn't take the token.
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
  // People book at the same address, unless it is one only this Mac, or its own network, reaches; another can be set later.
  const open = !publicProblem(url) && (await answersAt(url))
  updateSettings({ server: { url, ...(open && { public: url }) } })
  saveHandedOver({})
  log.info('link: linked to a Dispatch server', { host: new URL(url).host })
  listen()
  await tick()
  return status()
}

/**
 * Unlinks: the server's jobs come back to this Mac, to run here, and the accounts it was handed leave it. With `anyway`,
 * when the server can't be reached, it unlinks all the same and what the server holds stays there.
 */
export async function unlink({ anyway = false } = {}) {
  if (!linked()) return
  try {
    for (const job of await call('GET', '/api/link/jobs')) {
      const back = await call('DELETE', `/api/link/jobs/${encodeURIComponent(job.id)}`).catch(() => null)
      if (back?.job && !jobs().some((j) => j.id === back.job.id)) saveJobs([...jobs(), back.job])
    }
    for (const id of Object.keys(handedOver().accounts ?? {})) await call('DELETE', `/api/link/accounts/${encodeURIComponent(id)}`)
    await call('PUT', '/api/link/muted', { muted: [] })
    await call('PUT', '/api/link/rules', { rules: {} })
    await call('PUT', '/api/link/booking', { settings: null })
  } catch (error) {
    if (!anyway) throw new Error(t('The server can’t be reached to take back what it runs ({error}).', { error: (error as Error).message }))
  }
  stopListening()
  remote = []
  state = { reachable: null, error: null, at: null }
  updateSettings({ server: undefined })
  removeSecret(TOKEN)
  saveHandedOver({})
  log.info('link: unlinked from the Dispatch server')
  emit({ type: 'scheduled' })
}

/**
 * For Settings: the server, whether it answers, and what still waits on this Mac for it.
 */
export function status(): import('./api/link.js').ServerState {
  if (!linked()) return { linked: false }
  const server = settings().server as { url: string; public?: string }
  return {
    linked: true,
    url: server.url,
    public: server.public ?? null,
    ...state,
    waiting: jobs().filter(handable).length,
    accounts: Object.keys(handedOver().accounts ?? {}).length,
    jobs: remote.length,
  }
}

/** The server's jobs as last fetched, which the schedule lists with this Mac's own. */
export const remoteJobs = () => (linked() ? remote : [])

/** Takes a job off the server, to write on or to drop; null if it has gone, or is being sent. */
export async function take(id: string) {
  if (!linked()) return null
  const { job } = await call('DELETE', `/api/link/jobs/${encodeURIComponent(id)}`).catch((error) => {
    if (error.status === 404) return {}
    throw error
  })
  remote = remote.filter((j) => j.id !== id)
  return job ?? null
}

/** Messages that left a folder here are no longer snoozed on the server either. */
export function forget(accountId: string, folder: string, items: { uid?: number | null; messageId?: string | null }[]) {
  if (!linked() || !remote.some((j) => j.kind === 'snooze' && j.accountId === accountId && j.from === folder)) return
  call('POST', '/api/link/forget', { accountId, folder, items: items.map(({ uid, messageId }) => ({ uid, messageId })) })
    .then(() => fetchJobs())
    .catch((error) => log.warn('link: could not tell the server that snoozed mail moved', { account: accountId, error }))
}

/** Starts handing over, every 20 seconds and whenever `soon` is called; `onEvent` hears the server's news. */
export function start(onEvent: import('./events.js').Broadcast) {
  emit = onEvent
  timer?.stop()
  timer = scheduler.every(EVERY, () => tick())
  if (linked()) {
    listen()
    tick()
  }
}

/** Hands over what changed in a moment, rather than within 20 seconds; what changes together goes together. */
let pending: NodeJS.Timeout | null = null
export function soon() {
  if (!linked() || pending) return
  pending = setTimeout(() => ((pending = null), tick()), 500)
  pending.unref?.()
}

/** Hands the server what changed since the last time: accounts, sign-in clients, muted conversations, filters, then jobs. */
function tick() {
  if (!linked()) return Promise.resolve()
  if (ticking) {
    again = true
    return ticking
  }
  ticking = during('link', handOver)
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

async function handOver() {
  const was = handedOver()
  const now: Handed & { accounts: Record<string, string> } = { accounts: { ...was.accounts } }
  let failure: unknown = null
  const save = () => saveHandedOver({ ...was, ...now })
  try {
    const accounts: Account[] = listAccounts()
    if (accounts.some((a) => a.kind !== 'password')) {
      const clients = oauthClients()
      if (hash(clients) !== was.oauth) (await call('PUT', '/api/link/oauth', { clients }), (now.oauth = hash(clients)))
    }
    // The account a shared mailbox opens through goes first: the server finds it by `via`, and the shared mailbox has no
    // secret of its own. An account the server refuses, or whose secret can't be read, doesn't keep the rest from going.
    for (const account of [...accounts.filter((a) => !a.via), ...accounts.filter((a) => a.via)]) {
      let secret: string | undefined
      try {
        secret = account.via ? undefined : getSecret(account.id)
      } catch (error) {
        failure ??= error
        log.warn('link: no secret to hand over for an account', { account: account.id, error })
        continue
      }
      const sum = hash([account, secret])
      if (was.accounts?.[account.id] === sum) continue
      try {
        await call('PUT', `/api/link/accounts/${encodeURIComponent(account.id)}`, { account, ...(secret !== undefined && { secret }) })
      } catch (error) {
        // Only a server that answered is gone on from; one that can't be reached would fail every call after this one too.
        if (!(error as { status?: number }).status) throw error
        failure ??= error
        log.warn('link: the Dispatch server refused an account', { account: account.id, error })
        continue
      }
      now.accounts[account.id] = sum
      log.info('link: handed an account to the Dispatch server', { account: account.id })
    }
    for (const id of Object.keys(now.accounts)) {
      if (accounts.some((a) => a.id === id)) continue
      await call('DELETE', `/api/link/accounts/${encodeURIComponent(id)}`)
      delete now.accounts[id]
    }
    const quiet = muted()
    if (hash(quiet) !== was.muted) (await call('PUT', '/api/link/muted', { muted: quiet }), (now.muted = hash(quiet)))
    const rules = localRules()
    if (hash(rules) !== was.rules) (await call('PUT', '/api/link/rules', { rules }), (now.rules = hash(rules)))
    // Which calendars are followed, named and hidden, and the subscriptions: the server's free times read the same.
    const choices = calendarChoices()
    if (hash(choices) !== was.calendars) (await call('PUT', '/api/link/calendars', { choices }), (now.calendars = hash(choices)))
    const book = bookingHanded()
    if (hash(book) !== was.booking) (await call('PUT', '/api/link/booking', book), (now.booking = hash(book)))
  } finally {
    save()
  }
  // A job leaves this Mac only once the server has it; one made meanwhile stays.
  const handing = jobs().filter(handable)
  if (handing.length) {
    await call('POST', '/api/link/jobs', { jobs: handing })
    const ids = new Set(handing.map((j) => j.id))
    saveJobs(jobs().filter((j) => !ids.has(j.id)))
    log.info('link: handed jobs to the Dispatch server', { jobs: handing.length })
  }
  await fetchJobs()
  // What could not be handed over is told once the rest has been.
  if (failure) throw failure
}

async function fetchJobs() {
  const before = hash(remote)
  remote = await call('GET', '/api/link/jobs')
  if (hash(remote) !== before) emit({ type: 'scheduled' })
}

/** Listens to the server's news while linked, and tells the window what it says: mail sent or not, replies not come. */
function listen() {
  stopListening()
  let wait = 5_000
  events = scheduler.retrying(async (again, signal) => {
    try {
      // Not sent on to another place either, as in `call`: the token goes to the server linked to alone.
      const res = await fetch(`${base()}/api/events`, { headers: { 'x-dispatch-token': getSecret(TOKEN) }, redirect: 'manual', signal })
      if (!res.ok) throw new Error(t('The server answered {status}.', { status: res.status }))
      wait = 5_000
      let rest = ''
      for await (const chunk of res.body!.pipeThrough(new TextDecoderStream())) {
        rest += chunk
        const parts = rest.split('\n\n')
        rest = parts.pop() as string
        for (const part of parts) {
          const data = part.split('\n').find((line) => line.startsWith('data: '))
          if (data) heard(JSON.parse(data.slice(6)))
        }
      }
    } catch (error) {
      if (signal.aborted) return
      log.failing('link-events', 'link: not hearing the Dispatch server', { error })
    }
    again(wait)
    wait = Math.min(wait * 2, 5 * 60_000)
  })
}

function stopListening() {
  events?.stop()
  events = null
}

function heard(event: import('./events.js').ServerEvent) {
  log.recovered('link-events')
  if (event.type === 'scheduled') return fetchJobs().catch(() => {})
  if (event.type === 'notice') emit(event)
}
