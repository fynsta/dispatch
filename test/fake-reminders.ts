#!/usr/bin/env node
/*
 * A stand-in for dispatch-reminders (native/reminders.swift), for tests and demos, which may not ask macOS for the
 * user's own Reminders: the same commands, answered from a JSON file that DISPATCH_FAKE_REMINDERS names,
 * { access, grant, lists: [{ remote, name, color, writable, reminders: [{ remote, title, notes, due, important, done,
 * created, remind, repeat, url }] }] }. `access` is what macOS has said ('notDetermined' before it asked), `grant` what
 * the user says when asked ('full' unless given). `watch` says "changed" whenever the file does.
 *
 * DISPATCH_REMINDERS_HELPER=test/fake-reminders.ts runs it in place of the helper; `remindersFile` makes such a file.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync, watchFile, writeFileSync } from 'node:fs'
import { dayKey } from '../server/text/dates.ts'
import { pathToFileURL } from 'node:url'

/** Writes a file the stand-in answers from, with `lists`, and with `access` macOS's answer so far. */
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

/** A reminder as Reminders keeps it, made now with `fields` as `create` takes them. */
export function reminderWith(fields, remote = randomUUID().toUpperCase()) {
  const reminder = { remote, title: '', notes: '', due: null, important: false, done: null, created: new Date().toISOString(), remind: null, repeat: null, url: null }
  apply(reminder, fields)
  return reminder
}

function main() {
  const file = process.env.DISPATCH_FAKE_REMINDERS
  const read = () => JSON.parse(readFileSync(file, 'utf8'))
  const write = (state) => writeFileSync(file, JSON.stringify(state, null, 2))
  const answer = (value) => (process.stdout.write(JSON.stringify(value)), process.exit(0))
  const refuse = (error, code = 'failed') => (process.stdout.write(JSON.stringify({ error, code })), process.exit(1))
  const input = () => {
    try {
      const text = readFileSync(0, 'utf8')
      return text ? JSON.parse(text) : {}
    } catch {
      return {}
    }
  }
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
      const { list, since } = input()
      return answer(listOf(list).reminders.filter((r) => !r.done || !since || r.done >= since))
    }
    case 'create': {
      needAccess()
      const { list, fields } = input()
      const reminder = reminderWith(fields ?? {})
      listOf(list).reminders.push(reminder)
      write(state)
      return answer({ remote: reminder.remote })
    }
    case 'update': {
      needAccess()
      const { remote, patch } = input()
      const found = find(remote) ?? refuse('That reminder is no longer in Reminders.', 'missing')
      apply(found.reminder, patch ?? {})
      write(state)
      return answer({})
    }
    case 'remove': {
      needAccess()
      const found = find(input().remote)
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
