// Syncs task lists with account servers and Reminders: queued changes are sent first, then lists are fetched
// (fetching.ts), on schedule or on demand.
import * as log from '../log.ts'
import * as scheduler from '../scheduler.ts'
import { during } from '../stalls.ts'
import { LOCAL, data } from './db.ts'
import { discover, refresh } from './fetching.ts'
import * as reminders from './reminders.ts'
import { REMINDERS, remindersAccount, setRemindersShown } from './sources.ts'
import { flush, onTold, sourcesWaiting, told } from './waiting.ts'

// Lists are fetched every five minutes; the interval doubles after each failure, up to a day.
const EVERY = 5 * 60_000
const LONGEST = 24 * 3600_000

export type ListRow = import('./db.ts').ListRow

/** Sends queued changes, rediscovers lists, and fetches them now, for one account (`source`) or all; returns whether anything changed. */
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

/** Shows or hides Reminders' lists. Shown, they are fetched with the others and whenever Reminders changes; hidden, they are dropped here and stay in Reminders. */
export async function showReminders(shown: boolean) {
  setRemindersShown(shown)
  watchReminders()
  return refreshNow(REMINDERS)
}

/** Refetches Reminders' lists whenever Reminders changes, while they are shown and syncing runs. */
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

/** Every minute, sends queued changes then fetches each due list, one at a time; calls `onChange` when any list changed. */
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
