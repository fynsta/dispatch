#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { readFileSync, watchFile, writeFileSync } from 'node:fs'
import { dayKey } from '../server/text/dates.ts'
import { answer, refuse, request } from './helper-stand-in.ts'

export function remindersFile(file, { access = 'full', grant = 'full', lists = [] } = {}) {
  writeFileSync(file, JSON.stringify({ access, grant, lists }, null, 2))
  return file
}

function apply(r, fields) {
  for (const name of ['title', 'notes', 'due', 'important', 'remind', 'url']) if (name in fields) r[name] = fields[name] ?? null
  if ('repeat' in fields) {
    r.repeat = fields.repeat ?? null
    if (r.repeat && !r.due) r.due = dayKey(new Date())
  }
  if ('done' in fields) r.done = fields.done ? (r.done ?? new Date().toISOString()) : null
}

export function reminderWith(fields, remote = randomUUID().toUpperCase()) {
  const reminder = { remote, title: '', notes: '', due: null, important: false, done: null, created: new Date().toISOString(), remind: null, repeat: null, url: null }
  apply(reminder, fields)
  return reminder
}

function main() {
  const file = process.env.DISPATCH_FAKE_REMINDERS
  const read = () => JSON.parse(readFileSync(file, 'utf8'))
  const write = (state) => writeFileSync(file, JSON.stringify(state, null, 2))
  const state = read()
  const needAccess = () => state.access !== 'full' && refuse('Dispatch may not see your Reminders. Allow it in System Settings → Privacy & Security → Reminders.', 'access')
  const listOf = (remote) => state.lists.find((l) => l.remote === remote) ?? refuse('That list is no longer in Reminders.', 'missing')
  const find = (remote) => {
    for (const list of state.lists) {
      const found = list.reminders.find((r) => r.remote === remote)
      if (found) return { list, reminder: found }
    }
    return null
  }

  const command = process.argv[2]
  switch (command) {
    case 'status':
      return answer({ access: state.access })
    case 'access':
      if (state.access === 'notDetermined') write({ ...state, access: state.grant ?? 'full' })
      return answer({ access: read().access })
    case 'lists':
      needAccess()
      return answer(state.lists.map(({ remote, name, color, writable }) => ({ remote, name, color: color ?? null, writable: writable !== false })))
    case 'reminders': {
      needAccess()
      const { list, since } = request()
      return answer(listOf(list).reminders.filter((r) => !r.done || !since || r.done >= since))
    }
    case 'create': {
      needAccess()
      const { list, fields } = request()
      const reminder = reminderWith(fields ?? {})
      listOf(list).reminders.push(reminder)
      write(state)
      return answer({ remote: reminder.remote })
    }
    case 'update': {
      needAccess()
      const { remote, patch } = request()
      const found = find(remote) ?? refuse('That reminder is no longer in Reminders.', 'missing')
      apply(found.reminder, patch ?? {})
      write(state)
      return answer({})
    }
    case 'remove': {
      needAccess()
      const found = find(request().remote)
      if (found) (found.list.reminders = found.list.reminders.filter((r) => r !== found.reminder)), write(state)
      return answer({})
    }
    case 'watch':
      needAccess()
      watchFile(file, { interval: 200 }, () => process.stdout.write('changed\n'))
      process.stdin.on('end', () => process.exit(0)).resume()
      return
    default:
      refuse('Say status, access, lists, reminders, create, update, remove or watch.')
  }
}

if (import.meta.main) main()
