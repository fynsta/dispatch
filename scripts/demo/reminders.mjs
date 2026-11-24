import { readFileSync } from 'node:fs'
import { reminderWith, remindersFile } from '../../test/fake-reminders.ts'
import { dueOf } from './seeding.mjs'

const [seedFile, file] = process.argv.slice(2)
const whole = seedFile ? JSON.parse(readFileSync(seedFile, 'utf8')) : {}
const seed = whole.reminders

let count = 0
const reminderOf = (r) => ({
  ...reminderWith({ title: r.title, notes: r.notes ?? '', due: dueOf(whole, r.day, r.at), important: Boolean(r.important), repeat: r.repeat ?? null }, `DEMO-${++count}`),
  done: r.done ? new Date(Date.now() - 3600_000).toISOString() : null,
  created: new Date(Date.now() - 86_400_000).toISOString(),
})

remindersFile(file, {
  access: seed?.access ?? 'notDetermined',
  lists: (seed?.lists ?? [{ name: 'Reminders' }]).map((l, i) => ({ remote: `DEMO-LIST-${i + 1}`, name: l.name, color: l.color ?? null, writable: true, reminders: (l.reminders ?? []).map(reminderOf) })),
})
