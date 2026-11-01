// Keeping the accounts' task lists in step with their servers, and with Reminders (see tasks.js): what waits for each is
// done first, then its lists are fetched (fetching.js), when they are due or at once.
import * as log from '../log.ts'
import * as scheduler from '../scheduler.ts'
import { during } from '../stalls.ts'
import { LOCAL, data } from './db.ts'
import { discover, refresh } from './fetching.ts'
import * as reminders from './reminders.ts'
import { REMINDERS, remindersAccount, setRemindersShown } from './sources.ts'
import { flush, onTold, sourcesWaiting, told } from './waiting.ts'

// An account's lists are fetched every five minutes; after failing, twice as long each time, up to a day.
const EVERY = 5 * 60_000
const LONGEST = 24 * 3600_000

export type ListRow = import('./db.ts').ListRow

/**
 * Fetches now what may have changed: one account's lists, after asking it which it has, or all of them.
 */
export async function refreshNow(source?: string) {
  let changed = false
  for (const waiting of sourcesWaiting().filter((s) => !source || s === source)) changed = (await flush(waiting)) || changed
  changed = (await discover(source)) || changed
  const rows = (data().prepare(`SELECT id FROM lists WHERE source != ?${source ? ' AND source = ?' : ''}`).all(LOCAL, ...(source ? [source] : [])) as Pick<ListRow, 'id'>[])
  for (const { id } of rows) changed = (await refresh(id)) || changed
  return changed
}

let timer: import('../scheduler.ts').Loop | null = null
let unwatch: (() => void) | null = null

/**
 * Shows Reminders' lists or no longer: shown, they are fetched with the others, and again whenever Reminders says it
 * changed; no longer, they are forgotten here, and stay in Reminders.
 */
export async function showReminders(shown: boolean) {
  setRemindersShown(shown)
  watchReminders()
  return refreshNow(REMINDERS)
}

/** Fetches Reminders' lists again whenever Reminders changes, while they are shown and the lists are fetched. */
function watchReminders() {
  unwatch?.()
  unwatch = null
  if (!remindersAccount().tasks || !timer?.running) return
  let busy = null
  unwatch = reminders.watch(() => {
    busy ??= refreshNow(REMINDERS)
      .then((changed) => changed && told())
      .catch((error) => log.warn('tasks: could not fetch Reminders', { error }))
      .finally(() => (busy = null))
  })
}

/**
 * Fetches each list when it is due, one at a time, after doing what waits for its account, and calls `onChange` when any changed.
 */
export function start(onChange: (renamed?: Record<string, string>) => void) {
  onTold(onChange)
  if (timer?.running) return
  let busy = false
  let listed = 0
  const round = async () => {
    if (busy) return
    busy = true
    try {
      let changed = false
      for (const source of sourcesWaiting()) changed = (await flush(source)) || changed
      if (Date.now() - listed > LONGEST / 4) (changed = await discover()), (listed = Date.now())
      for (const list of (data().prepare('SELECT id, checked, failures FROM lists WHERE source != ?').all(LOCAL) as Pick<ListRow, 'id' | 'checked' | 'failures'>[])) {
        const wait = Math.min(EVERY * 2 ** list.failures, LONGEST)
        if (!list.checked || Date.parse(list.checked) + wait <= Date.now()) changed = (await refresh(list.id)) || changed
      }
      if (changed) onChange()
    } catch (error) {
      log.warn('tasks: could not check', { error })
    } finally {
      busy = false
    }
  }
  const marked = () => during('tasks', round)
  marked()
  timer = scheduler.every(60_000, marked)
  watchReminders()
}

export function stop() {
  timer?.stop()
  timer = null
  unwatch?.()
  unwatch = null
}
