// Apple's Reminders for a demo, which never asks macOS for the user's own: the file test/fake-reminders.ts answers from
// in the helper's place, made from the seed's `reminders`, { access, lists: [{ name, color, reminders: [{ title, notes,
// day, at, important, repeat, done }] }] }, `day` from today and `at` a time on it. Without them, one empty list that
// macOS has not been asked about yet. Run by run.sh: node reminders.mjs <seed> <file>.
import { readFileSync } from 'node:fs'
import { reminderWith, remindersFile } from '../../test/fake-reminders.ts'
import { dayKey } from '../../server/text/dates.ts'
import { dayAt } from './seeding.mjs'

const [seedFile, file] = process.argv.slice(2)
const seed = seedFile ? JSON.parse(readFileSync(seedFile, 'utf8')).reminders : null
const dueOf = (r) => (r.day == null ? null : r.at ? dayAt(new Date(), r.day, r.at).toISOString() : dayKey(dayAt(new Date(), r.day)))

let count = 0
const reminderOf = (r) => ({
  ...reminderWith({ title: r.title, notes: r.notes ?? '', due: dueOf(r), important: Boolean(r.important), repeat: r.repeat ?? null }, `DEMO-${++count}`),
  done: r.done ? new Date(Date.now() - 3600_000).toISOString() : null,
  created: new Date(Date.now() - 86_400_000).toISOString(),
})

remindersFile(file, {
  access: seed?.access ?? 'notDetermined',
  lists: (seed?.lists ?? [{ name: 'Reminders' }]).map((l, i) => ({ remote: `DEMO-LIST-${i + 1}`, name: l.name, color: l.color ?? null, writable: true, reminders: (l.reminders ?? []).map(reminderOf) })),
})
