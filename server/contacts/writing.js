/*
 * What is done to people (see COPY-FIRST.md): blocking and unblocking, Save to contacts and contact groups. What the windows
 * show changes at once, as who is blocked in settings, or as what waits laid over the address books (`waitingOf`), and
 * what is to be done at the provider waits in settings' `peopleWaiting`, done at once behind the answer, in order on each
 * line: an address's blocks, an account's or an address book's contacts. Each kind's work is registered by the module that
 * knows it (`doer`): block.js, save-contact.js, groups.js.
 */
import { randomUUID } from 'node:crypto'
import { settings, updateSettings } from '../accounts/accounts.js'
import * as log from '../log.js'
import { isDown, unreachable } from '../mail/reach.js'
import { t } from '../words.js'

// What the windows are told, and the notices: index.js's (see onWrite).
let hooks = { changed: () => {}, notice: () => {} }

/** Has the windows told of a change (`changed(event)`, a { type: 'people' } event) and notices said (`notice(text, alert)`). */
export const onWrite = (given) => (hooks = { ...hooks, ...given })

/** Tells every window that what it shows of people changed. */
export const told = () => hooks.changed({ type: 'people' })

/** Says `text` in every window, as an alert where something is lost by it. */
export const say = (text, alert = false) => hooks.notice(text, alert)

// Each kind's work: { run(action), refused(action, error), where(action) }: `run` resolves to the ID of what it made, for an
// action with a stand-in (`made`); `where` names the line's place in a notice.
const doers = {}

/** Registers how actions of `kind` are done at the provider, and what is put back when one is refused. */
export const doer = (kind, work) => void (doers[kind] = work)

const STAND_IN = 'waiting:'
/** An ID for what is made at the provider, which stands in for the one it gives until it does. */
export const standIn = () => `${STAND_IN}${randomUUID()}`
export const standsIn = (id) => String(id ?? '').startsWith(STAND_IN)

// The IDs stand-ins had, and those of what was made in their place, for what still asks by the old one.
const renamed = new Map()
/** What `id` is now: the made one's, for a stand-in whose thing has been made. */
export const current = (id) => renamed.get(id) ?? id

/** What waits, in order. */
const waiting = () => settings().peopleWaiting ?? []
const keep = (list) => updateSettings({ peopleWaiting: list })

/** What waits of `kind`, for the windows' copy to show it as done. */
export const waitingOf = (kind) => waiting().filter((a) => a.kind === kind)

/** Keeps `action` ({ kind, line, … }) to be done on its line, after what waits there already, and starts the line. */
export function wait(action) {
  keep([...waiting(), { id: randomUUID(), ...action }])
  start(action.line)
}

/** Calls off what waits and matches `which`, but not what is being done; returns what was called off. */
export function callOff(which) {
  const off = waiting().filter((a) => which(a) && !doing.has(a.id))
  if (off.length) keep(waiting().filter((a) => !off.some((o) => o.id === a.id)))
  return off
}

/** Changes what still waits, as `change` gives each back (one being done too, which reads it again once it may). */
export const rewrite = (change) => keep(waiting().map(change))

const running = new Map() // line → promise
const kicked = new Set() // lines given more while their run was ending
const doing = new Set() // the IDs of the actions being done
const down = new Map() // line → the place named as it couldn't be reached
let retry = null

/** Does what waits on `line`, in order, unless it is being done already. */
function start(line) {
  if (running.has(line)) return void kicked.add(line)
  const run = work(line).finally(() => {
    running.delete(line)
    if (kicked.delete(line)) start(line)
  })
  running.set(line, run)
}

async function work(line) {
  for (let action; (action = waiting().find((a) => a.line === line)); ) {
    const doer = doers[action.kind]
    doing.add(action.id)
    try {
      const made = await doer.run(action)
      keep(waiting().filter((a) => a.id !== action.id))
      if (action.made && made) renamed.set(action.made, made)
      if (down.get(line)) say(t('{place} is back. What you changed meanwhile is done.', { place: down.get(line) }))
      down.delete(line)
    } catch (error) {
      if (unreachable(error)) {
        // A line of many places, as a block in every account, names the one that couldn't be reached. A mail account
        // known to be offline says so by itself, and that it is back, as the outbox does: then this says nothing.
        const place = error.account && isDown(error.account) ? null : (error.place ?? doer.where(action))
        if (!down.has(line) && place) say(t('{place} can’t be reached. Dispatch makes your change once it can.', { place }))
        down.set(line, place)
        retry ??= setTimeout(again, RETRY)
        return
      }
      log.warn('people: refused', { kind: action.kind, error })
      keep(waiting().filter((a) => a.id !== action.id))
      await doer.refused(action, error)
    } finally {
      doing.delete(action.id)
    }
    told()
  }
}

// What couldn't reach its place is tried again after this, and at the next start.
const RETRY = 60_000
function again() {
  retry = null
  resume()
}

/** Does what waited when Dispatch last quit, or couldn't be reached. */
export function resume() {
  for (const line of new Set(waiting().map((a) => a.line))) start(line)
}

/** For tests: once what waits now and can be done is done. */
export async function settled() {
  while (running.size) await Promise.all(running.values())
}

/** For tests: forgets the stand-ins and the lines that were down. */
export function reset() {
  renamed.clear()
  down.clear()
  clearTimeout(retry)
  retry = null
}
