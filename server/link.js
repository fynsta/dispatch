import { createHash } from 'node:crypto'
import {
  getSecret,
  handedOver,
  hasSecret,
  jobs,
  listAccounts,
  localRules,
  muted,
  oauthClients,
  removeSecret,
  saveHandedOver,
  saveJobs,
  setSecret,
  settings,
  updateSettings,
} from './accounts.js'
import * as log from './log.js'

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
 * Settings keep { server: { url } }; the token is kept as the passwords are, under TOKEN.
 */

const TOKEN = 'dispatch-server'
const EVERY = 20_000

let emit = () => {}
let timer = null
let ticking = null
let again = false
let events = null // the stream of the server's news, while linked
let remote = [] // the server's jobs, as last fetched
let state = { reachable: null, error: null, at: null }

export const linked = () => Boolean(settings().server?.url) && hasSecret(TOKEN)

/**
 * Whether `url` may carry passwords: HTTPS, or HTTP only where the network itself is private and encrypted or never leaves
 * the machine (this machine, and Tailscale's addresses).
 */
export function safe(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol === 'https:') return true
  if (parsed.protocol !== 'http:') return false
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  if (['localhost', '::1'].includes(host) || /^127\./.test(host) || host.endsWith('.ts.net')) return true
  const [a, b] = host.split('.').map(Number)
  return a === 100 && b >= 64 && b < 128 && /^\d+\.\d+\.\d+\.\d+$/.test(host)
}

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('base64url')
const base = () => settings().server.url.replace(/\/+$/, '')

/** A request to the server; throws its error in words. */
async function call(method, path, body, { url = base(), token = getSecret(TOKEN) } = {}) {
  const res = await fetch(`${url}${path}`, {
    method,
    headers: { 'x-dispatch-token': token, ...(body !== undefined && { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  })
  const answer = await res.json().catch(() => ({}))
  if (res.status === 401) throw Object.assign(new Error('The server didn’t take the token.'), { status: 401 })
  if (!res.ok) throw Object.assign(new Error(answer.error ?? `The server answered ${res.status}.`), { status: res.status })
  return answer
}

/** Whether the server could do `job` without this Mac. */
export function handable(job) {
  if (job.kind === 'send') return !job.sending && !job.draft.sign && !job.draft.encrypt
  if (job.kind === 'snooze') return job.messages.every((m) => m.uid > 0)
  return true
}

/**
 * Links this Mac to the server at `url`, which takes `token`, and hands it everything at once. Throws in words when the
 * address isn't safe for passwords, the server can't be reached or doesn't take the token.
 */
export async function link(url, token) {
  url = String(url ?? '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`
  if (!safe(url)) throw new Error('Passwords go to the server, so it needs an https:// address (or http:// on this Mac or over Tailscale).')
  const hello = await call('GET', '/api/link', undefined, { url, token: String(token ?? '').trim() }).catch((error) => {
    throw error.status ? error : new Error(`No Dispatch server answers at ${new URL(url).host}.`)
  })
  if (!hello.dispatch) throw new Error(`What answers at ${new URL(url).host} isn’t a Dispatch server.`)
  setSecret(TOKEN, String(token).trim())
  updateSettings({ server: { url } })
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
  } catch (error) {
    if (!anyway) throw new Error(`The server can’t be reached to take back what it runs (${error.message}).`)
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

/** For Settings: the server, whether it answers, and what still waits on this Mac for it. */
export function status() {
  if (!linked()) return { linked: false }
  return {
    linked: true,
    url: settings().server.url,
    ...state,
    waiting: jobs().filter(handable).length,
    accounts: Object.keys(handedOver().accounts ?? {}).length,
    jobs: remote.length,
  }
}

/** The server's jobs as last fetched, which the schedule lists with this Mac's own. */
export const remoteJobs = () => (linked() ? remote : [])

/** Takes a job off the server, to write on or to drop; null if it has gone, or is being sent. */
export async function take(id) {
  if (!linked()) return null
  const { job } = await call('DELETE', `/api/link/jobs/${encodeURIComponent(id)}`).catch((error) => {
    if (error.status === 404) return {}
    throw error
  })
  remote = remote.filter((j) => j.id !== id)
  return job ?? null
}

/** Messages that left a folder here are no longer snoozed on the server either. */
export function forget(accountId, folder, items) {
  if (!linked() || !remote.some((j) => j.kind === 'snooze' && j.accountId === accountId && j.from === folder)) return
  call('POST', '/api/link/forget', { accountId, folder, items: items.map(({ uid, messageId }) => ({ uid, messageId })) })
    .then(() => fetchJobs())
    .catch((error) => log.warn('link: could not tell the server that snoozed mail moved', { account: accountId, error }))
}

/** Starts handing over, every 20 seconds and whenever `soon` is called; `onEvent` hears the server's news. */
export function start(onEvent) {
  emit = onEvent
  clearInterval(timer)
  timer = setInterval(() => tick(), EVERY)
  timer.unref?.()
  if (linked()) {
    listen()
    tick()
  }
}

/** Hands over what changed in a moment, rather than within 20 seconds; what changes together goes together. */
let pending = null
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
  ticking = handOver()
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
  const now = { accounts: { ...was.accounts } }
  const save = () => saveHandedOver({ ...was, ...now })
  try {
    const accounts = listAccounts()
    if (accounts.some((a) => a.kind !== 'password')) {
      const clients = oauthClients()
      if (hash(clients) !== was.oauth) (await call('PUT', '/api/link/oauth', { clients }), (now.oauth = hash(clients)))
    }
    for (const account of accounts) {
      const secret = getSecret(account.id)
      const sum = hash([account, secret])
      if (was.accounts?.[account.id] === sum) continue
      await call('PUT', `/api/link/accounts/${encodeURIComponent(account.id)}`, { account, secret })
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
}

async function fetchJobs() {
  const before = hash(remote)
  remote = await call('GET', '/api/link/jobs')
  if (hash(remote) !== before) emit({ type: 'scheduled' })
}

/** Listens to the server's news while linked, and tells the window what it says: mail sent or not, replies not come. */
function listen() {
  stopListening()
  const controller = new AbortController()
  events = controller
  let wait = 5_000
  const connect = async () => {
    try {
      const res = await fetch(`${base()}/api/events`, { headers: { 'x-dispatch-token': getSecret(TOKEN) }, signal: controller.signal })
      if (!res.ok) throw new Error(`The server answered ${res.status}.`)
      wait = 5_000
      let rest = ''
      for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
        rest += chunk
        const parts = rest.split('\n\n')
        rest = parts.pop()
        for (const part of parts) {
          const data = part.split('\n').find((line) => line.startsWith('data: '))
          if (data) heard(JSON.parse(data.slice(6)))
        }
      }
    } catch (error) {
      if (controller.signal.aborted) return
      log.failing('link-events', 'link: not hearing the Dispatch server', { error })
    }
    if (controller.signal.aborted) return
    setTimeout(connect, wait).unref?.()
    wait = Math.min(wait * 2, 5 * 60_000)
  }
  connect()
}

function stopListening() {
  events?.abort()
  events = null
}

function heard(event) {
  log.recovered('link-events')
  if (event.type === 'scheduled') return fetchJobs().catch(() => {})
  if (event.type === 'notice') emit(event)
}
