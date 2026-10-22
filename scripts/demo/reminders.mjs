// Apple's Reminders for a demo, which never asks macOS for the user's own: the file test/fake-reminders.js answers from
// in the helper's place, made from the seed's `reminders`, { access, lists: [{ name, color, reminders: [{ title, notes,
// day, at, important, repeat, done }] }] }, `day` from today and `at` a time on it. Without them, one empty list that
// macOS has not been asked about yet. Run by run.sh: node reminders.mjs <seed> <file>.
import { readFileSync } from 'node:fs'
import { remindersFile } from '../../test/fake-reminders.js'

const [seedFile, file] = process.argv.slice(2)
const seed = seedFile ? JSON.parse(readFileSync(seedFile, 'utf8')).reminders : null
const pad = (n) => String(n).padStart(2, '0')
const dayOf = (days) => {
  const at = new Date()
  at.setDate(at.getDate() + days)
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}

let count = 0
const reminderOf = (r) => ({
  remote: `DEMO-${++count}`,
  title: r.title,
  notes: r.notes ?? '',
  due: r.day == null ? null : r.at ? new Date(`${dayOf(r.day)}T${r.at}:00`).toISOString() : dayOf(r.day),
  important: Boolean(r.important),
  done: r.done ? new Date(Date.now() - 3600_000).toISOString() : null,
  created: new Date(Date.now() - 86_400_000).toISOString(),
  remind: null,
  repeat: r.repeat ?? null,
  url: null,
})

remindersFile(file, {
  access: seed?.access ?? 'notDetermined',
  lists: (seed?.lists ?? [{ name: 'Reminders' }]).map((l, i) => ({ remote: `DEMO-LIST-${i + 1}`, name: l.name, color: l.color ?? null, writable: true, reminders: (l.reminders ?? []).map(reminderOf) })),
})
