// A reminder added in a demo as the iPhone would through iCloud, as a driver's `reminders(add)` asks (helpers.js,
// record.cjs): created in the stand-in (test/fake-reminders.ts) in the list named, due `day` days from the seed's day zero.
//   node scripts/demo/remind.mjs '{ "list": "Reminders", "title": "Call Lena", "day": 1 }'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dueOf } from './seeding.mjs'

const add = JSON.parse(process.argv[2])
const seed = process.env.DEMO_SEED ? JSON.parse(readFileSync(process.env.DEMO_SEED, 'utf8')) : {}
const { lists } = JSON.parse(readFileSync(process.env.DISPATCH_FAKE_REMINDERS, 'utf8'))
const input = JSON.stringify({ list: lists.find((l) => l.name === add.list)?.remote, fields: { title: add.title, due: dueOf(seed, add.day) } })
execFileSync('node', ['test/fake-reminders.ts', 'create'], { input })
