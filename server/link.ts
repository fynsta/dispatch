import { createHash } from 'node:crypto'
import { DEFAULTS } from './calendar/availability.ts'
import { linkId } from './calendar/booking.ts'
import * as calendars from './calendar/calendars.ts'
import { calendarChoices } from './calendar/choices.ts'
import { getSecret, hasSecret, removeSecret, setSecret } from './secrets.ts'
import { jobs, saveJobs, type Job } from './mail/schedule.ts'
import { addWoken } from './mail/woken.ts'
import { listAccounts, type Account } from './accounts/accounts.ts'
import { localRules } from './mail/rules.ts'
import { muted } from './mail/mute.ts'
import { onMoved } from './mail/moving.ts'
import { oauthClients } from './accounts/oauth.ts'
import { refusal } from './refusal.ts'
import { readData, writeData } from './files.ts'
import { settings, updateSettings } from './settings.ts'
import * as log from './log.ts'
import { during } from './stalls.ts'
import * as scheduler from './scheduler.ts'
import { computer } from './system.ts'
import { t } from './words.ts'
import type { Broadcast, ServerEvent } from './events.js'
import type { BookingHanded, ServerState } from './api/link.js'

/*
 * Links this Mac to the user's own Dispatch server (standalone.ts, in Docker), which stays awake while the Mac sleeps.
 * Once linked, the Mac hands over every account with its password or sign-in, Dispatch's own filters, the muted
 * conversations and every job in schedule.json (snoozes, mail to send later, reminders). The server runs them and applies
 * mute and the filters to new mail; the Mac stops running them but keeps reading, syncing and searching its own copy.
 *
 * Jobs are created here and handed over as soon as the server answers; they then leave this Mac, so each job runs in one
 * place only. Jobs the server can't do stay here: a message being sent, one to sign or encrypt (the keys stay on the
 * Mac), and a snooze moved offline whose messages have no UIDs yet. Changes are handed over again every 20 seconds, or
 * at once via `soon`. The server's own news (sent, not sent, no reply yet) is relayed to the window.
 *
 * Booking time (AVAILABILITY.md) also goes through the server once it has a public address: the Mac hands over the
 * calendars it follows and Settings → Booking, and creates and lists the links for a message there.
 *
 * Settings hold { server: { url, public } } and { booking: { settings, personal: { id, open } } }; the token is stored
 * like the passwords, under TOKEN.
 */

const TOKEN = 'dispatch-server'
const EVERY = 20_000

// What this Mac last handed the server, as hashes ({ accounts: { [id]: hash }, oauth, muted, rules, … }), so only
// changes are sent again.
type Handed = { accounts?: Record<string, string>; oauth?: string; muted?: string; rules?: string; calendars?: string; booking?: string }

const handedOver = (): Handed => readData('link.json', {})
const saveHandedOver = (state: Handed) => writeData('link.json', state)

let emit: Broadcast = () => {}
let timer: scheduler.Loop | null = null
let ticking: Promise<unknown> | null = null
let again = false
let events: scheduler.Loop | null = null // the server's news stream, while linked
let remote: Job[] = [] // the server's jobs as last fetched
let state: { reachable: boolean | null; error: string | null; at: string | null } = { reachable: null, error: null, at: null }

export const linked = () => Boolean(settings().server?.url) && hasSecret(TOKEN)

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

/** The address people outside use to reach the server, once set. */
export const publicAddress = () => (linked() ? (settings().server?.public ?? null) : null)

/** Whether booking is available: linked to a server with a public address, and calendars on. */
export const bookable = () => Boolean(publicAddress()) && settings().calendar !== false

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

/** The saved Settings → Booking, creating the user's own link the first time it is requested. */
export function bookingSettings() {
  let kept = settings().booking ?? {}
  // `busyIn` used to be the full list of counting calendars, saved at the first change, so it omitted calendars added
  // later; `busy` now keeps only differences from the default.
  if (Array.isArray(kept.settings?.busyIn)) {
    const { busyIn, ...rest } = kept.settings
    const busy = Object.fromEntries(calendars.list().flatMap((calendar) => (busyIn.includes(calendar.id) === !calendar.hidden ? [] : [[calendar.id, busyIn.includes(calendar.id)]])))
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
 * The account's main writable calendar, where bookings from its mail go: the one named after the account's address
 * (Google's own), else Outlook's or iCloud's default ("Calendar", "Kalender", "Home"), else the first; null if none.
 */
export function mainCalendar(accountId: string, writable = calendars.writable()) {
  const account = listAccounts().find((candidate: Account) => candidate.id === accountId)
  const own = writable.filter((calendar) => calendar.source === accountId)
  if (!account || !own.length) return null
  return (
    own.find((calendar) => calendar.name.toLowerCase() === account.email.toLowerCase()) ??
    own.find((calendar) => /^(calendar|kalender|home|default|personal calendar)$/i.test(calendar.name)) ??
    own[0]
  ).id
}

/** Default Settings → Booking, on top of availability.js's DEFAULTS: the first account's name and its main calendar. */
export function bookingDefaults() {
  const first = listAccounts()[0]
  const name = first?.name || ''
  const writable = calendars.writable()
  const into = writable.find((calendar) => calendar.id === (first && mainCalendar(first.id, writable))) ?? writable[0]
  const kind = listAccounts().find((candidate: Account) => candidate.id === into?.source)?.kind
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

/** What the server receives of Settings → Booking: settings with defaults and this Mac's time zone, the link and the address. */
function bookingHanded(): BookingHanded {
  if (!bookable()) return { settings: null }
  const { settings: own = {}, personal } = bookingSettings()
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return { settings: { ...bookingDefaults(), ...own, zone }, personal, address: publicAddress() }
}

/** A booking request to the server; throws a readable error, including when not linked. */
export async function booking(method: string, path: string, body?: unknown) {
  if (!bookable()) throw refusal(409, t('Booking needs a Dispatch server with a public address.'))
  await tick()
  return call(method, `/api/link/booking${path}`, body)
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('base64url')
const base = () => (settings().server as { url: string }).url.replace(/\/+$/, '')

/** A request to the server; throws the server's error message. */
async function call(method: string, path: string, body?: unknown, { url = base(), token = getSecret(TOKEN) } = {}): Promise<any> {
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

/** Whether the server could do `job` without this Mac. */
export function handable(job: Job) {
  // A message held for undo stays on this Mac, which sends or recalls it.
  if (job.kind === 'send') return !job.sending && !job.held && !job.draft.sign && !job.draft.encrypt
  if (job.kind === 'snooze') return job.messages.every((message) => (message.uid ?? 0) > 0)
  return true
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

/**
 * Unlinks: the server's jobs return to this Mac and the accounts handed over are removed from the server. With
 * `anyway`, unlinks even if the server is unreachable, leaving its data there.
 */
export async function unlink({ anyway = false } = {}) {
  if (!linked()) return
  try {
    for (const job of await call('GET', '/api/link/jobs')) {
      const back = await call('DELETE', `/api/link/jobs/${encodeURIComponent(job.id)}`).catch(() => null)
      if (back?.job && !jobs().some((existing) => existing.id === back.job.id)) saveJobs([...jobs(), back.job])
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

/** For Settings: the server, whether it answers, and how much still waits on this Mac. */
export function status(): ServerState {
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

/** The server's jobs as last fetched; the schedule lists them with this Mac's own. */
export const remoteJobs = () => (linked() ? remote : [])

/** Takes a job back from the server to edit or drop it; null if it has gone or is being sent. */
export async function take(id: string) {
  if (!linked()) return null
  const { job } = await call('DELETE', `/api/link/jobs/${encodeURIComponent(id)}`).catch((error) => {
    if (error.status === 404) return {}
    throw error
  })
  remote = remote.filter((remoteJob) => remoteJob.id !== id)
  return job ?? null
}

/** Tells the server that messages left a folder here, so they're no longer snoozed there. */
export function forget(accountId: string, folder: string, items: { uid?: number | null; messageId?: string | null }[]) {
  if (!linked() || !remote.some((job) => job.kind === 'snooze' && job.accountId === accountId && job.from === folder)) return
  call('POST', '/api/link/forget', { accountId, folder, items: items.map(({ uid, messageId }) => ({ uid, messageId })) })
    .then(() => fetchJobs())
    .catch((error) => log.warn('link: could not tell the server that snoozed mail moved', { account: accountId, error }))
}
onMoved(({ accountId, folder, items }) => forget(accountId, folder, items))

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
let pending: NodeJS.Timeout | null = null
export function soon() {
  if (!linked() || pending) return
  pending = setTimeout(() => ((pending = null), tick()), 500)
  pending.unref?.()
}

/** Hands the server what changed since last time: accounts, sign-in clients, muted conversations, filters, then jobs. */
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
  const previous = handedOver()
  const handed: Handed & { accounts: Record<string, string> } = { accounts: { ...previous.accounts } }
  let failure: unknown = null
  const save = () => saveHandedOver({ ...previous, ...handed })
  try {
    const accounts: Account[] = listAccounts()
    if (accounts.some((account) => account.kind !== 'password')) {
      const clients = oauthClients()
      if (hash(clients) !== previous.oauth) (await call('PUT', '/api/link/oauth', { clients }), (handed.oauth = hash(clients)))
    }
    // Accounts a shared mailbox opens through go first: the server finds them by `via`, and the shared mailbox has no
    // secret of its own. An account the server refuses, or whose secret can't be read, doesn't block the others.
    for (const account of [...accounts.filter((candidate) => !candidate.via), ...accounts.filter((candidate) => candidate.via)]) {
      let secret: string | undefined
      try {
        secret = account.via ? undefined : getSecret(account.id)
      } catch (error) {
        failure ??= error
        log.warn('link: no secret to hand over for an account', { account: account.id, error })
        continue
      }
      const sum = hash([account, secret])
      if (previous.accounts?.[account.id] === sum) continue
      try {
        await call('PUT', `/api/link/accounts/${encodeURIComponent(account.id)}`, { account, ...(secret !== undefined && { secret }) })
      } catch (error) {
        // Continue after an error response; an unreachable server would fail every later call too.
        if (!(error as { status?: number }).status) throw error
        failure ??= error
        log.warn('link: the Dispatch server refused an account', { account: account.id, error })
        continue
      }
      handed.accounts[account.id] = sum
      log.info('link: handed an account to the Dispatch server', { account: account.id })
    }
    for (const id of Object.keys(handed.accounts)) {
      if (accounts.some((account) => account.id === id)) continue
      await call('DELETE', `/api/link/accounts/${encodeURIComponent(id)}`)
      delete handed.accounts[id]
    }
    const quiet = muted()
    if (hash(quiet) !== previous.muted) (await call('PUT', '/api/link/muted', { muted: quiet }), (handed.muted = hash(quiet)))
    const rules = localRules()
    if (hash(rules) !== previous.rules) (await call('PUT', '/api/link/rules', { rules }), (handed.rules = hash(rules)))
    // Followed, renamed and hidden calendars and subscriptions, so the server computes the same free times.
    const choices = calendarChoices()
    if (hash(choices) !== previous.calendars) (await call('PUT', '/api/link/calendars', { choices }), (handed.calendars = hash(choices)))
    const book = bookingHanded()
    if (hash(book) !== previous.booking) (await call('PUT', '/api/link/booking', book), (handed.booking = hash(book)))
  } finally {
    save()
  }
  // A job leaves this Mac only once the server has it; jobs created meanwhile stay.
  const handing = jobs().filter(handable)
  if (handing.length) {
    await call('POST', '/api/link/jobs', { jobs: handing })
    const ids = new Set(handing.map((job) => job.id))
    saveJobs(jobs().filter((job) => !ids.has(job.id)))
    log.info('link: handed jobs to the Dispatch server', { jobs: handing.length })
  }
  await fetchJobs()
  // Rethrow a deferred failure now that the rest has been handed over.
  if (failure) throw failure
}

async function fetchJobs() {
  const before = hash(remote)
  remote = await call('GET', '/api/link/jobs')
  if (hash(remote) !== before) emit({ type: 'scheduled' })
  await fetchWoken()
}

/** Mail the server woke from snoozing goes to the top of the list here too. */
async function fetchWoken() {
  const added = addWoken(...(await call('GET', '/api/link/woken')))
  for (const accountId of new Set(added.map((w) => w.accountId))) emit({ type: 'mail', accountId })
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

function heard(event: ServerEvent) {
  log.recovered('link-events')
  if (event.type === 'scheduled') return fetchJobs().catch(() => {})
  if (event.type === 'notice') emit(event)
}
