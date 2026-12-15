import { onSignedInAgain } from '../forget.ts'
import * as log from '../log.ts'
import { isOn } from '../settings.ts'
import { dueAgain, fetchRounds } from '../syncing.ts'
import { LISTS, LOCAL, data, waiting, type ListRow } from './db.ts'
import { discover, refresh } from './fetching.ts'
import * as reminders from './reminders.ts'
import { REMINDERS, remindersAccount, setRemindersShown } from './sources.ts'
import { flush, told } from './waiting.ts'
import type { Loop } from '../scheduler.ts'
import { DAY_MS, MINUTE_MS } from '../text/dates.ts'

const FETCH_EVERY = 5 * MINUTE_MS
const LONGEST = DAY_MS

async function flushAll(source?: string) {
  let sent = false
  for (const line of waiting.lines().filter((s) => !source || s === source)) sent = (await flush(line)) || sent
  return sent
}

export async function refreshNow(source?: string) {
  let changed = await flushAll(source)
  changed = (await discover(source)) || changed
  const rows = (data().prepare(`SELECT id FROM lists WHERE source != ?${source ? ' AND source = ?' : ''}`).all(LOCAL, ...(source ? [source] : [])) as Pick<ListRow, 'id'>[])
  for (const { id } of rows) changed = (await refresh(id)) || changed
  return changed
}

async function listTasksOf(accountId: string) {
  if (!isOn('tasks')) return
  await refreshNow(accountId)
    .then((changed) => changed && told())
    .catch((error) => log.warn('tasks: could not list an account’s task lists', { account: accountId, error }))
}
onSignedInAgain(listTasksOf)

let timer: Loop | null = null
let unwatch: (() => void) | null = null

export async function showReminders(shown: boolean) {
  setRemindersShown(shown)
  watchReminders()
  await refreshNow(REMINDERS)
  told()
}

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

export function start() {
  if (timer?.running) return
  timer = fetchRounds(LISTS, {
    send: flushAll,
    list: () => discover(),
    longest: LONGEST,
    rows: () => data().prepare('SELECT id, checked, failures FROM lists WHERE source != ?').all(LOCAL) as Pick<ListRow, 'id' | 'checked' | 'failures'>[],
    due: (list) => dueAgain(list, FETCH_EVERY, LONGEST),
    refresh,
    changed: () => told(),
  })
  watchReminders()
}

export function stop() {
  timer?.stop()
  timer = null
  unwatch?.()
  unwatch = null
}
