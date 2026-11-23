// Syncs task lists with account servers and Reminders: queued changes are sent first, then lists are fetched
// (fetching.ts), on schedule or on demand.
import * as log from '../log.ts'
import { dueAgain, fetchRounds } from '../syncing.ts'
import { LISTS, LOCAL, data, waiting, type ListRow } from './db.ts'
import { discover, refresh } from './fetching.ts'
import * as reminders from './reminders.ts'
import { REMINDERS, remindersAccount, setRemindersShown } from './sources.ts'
import { flush, onWrite, told } from './waiting.ts'
import type { Loop } from '../scheduler.ts'
import { DAY_MS } from '../text/dates.ts'

// Lists are fetched every five minutes; the interval doubles after each failure, up to a day.
const EVERY = 5 * 60_000
const LONGEST = DAY_MS

/** Sends the changes queued for one account (`source`) or all; returns whether any were sent. */
async function flushAll(source?: string) {
  let sent = false
  for (const line of waiting.lines().filter((s) => !source || s === source)) sent = (await flush(line)) || sent
  return sent
}

/** Sends queued changes, rediscovers lists, and fetches them now, for one account (`source`) or all; returns whether anything changed. */
export async function refreshNow(source?: string) {
  let changed = await flushAll(source)
  changed = (await discover(source)) || changed
  const rows = (data().prepare(`SELECT id FROM lists WHERE source != ?${source ? ' AND source = ?' : ''}`).all(LOCAL, ...(source ? [source] : [])) as Pick<ListRow, 'id'>[])
  for (const { id } of rows) changed = (await refresh(id)) || changed
  return changed
}

let timer: Loop | null = null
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
  onWrite({ changed: onChange })
  if (timer?.running) return
  timer = fetchRounds(LISTS, {
    send: flushAll,
    list: () => discover(),
    longest: LONGEST,
    rows: () => data().prepare('SELECT id, checked, failures FROM lists WHERE source != ?').all(LOCAL) as Pick<ListRow, 'id' | 'checked' | 'failures'>[],
    due: (list) => dueAgain(list, EVERY, LONGEST),
    refresh,
    changed: () => onChange(),
  })
  watchReminders()
}

export function stop() {
  timer?.stop()
  timer = null
  unwatch?.()
  unwatch = null
}
