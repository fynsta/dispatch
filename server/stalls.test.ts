import express from 'express'
import { pbkdf2 } from 'node:crypto'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../test/stand-in.ts'
import * as log from './log.ts'
import { during, limits, requests, start, stop, watch } from './stalls.ts'

vi.mock('./log.ts', { spy: true })

const was = { ...limits }
let db
beforeEach(() => {
  standIn(log, { warn: () => {} })
  db = watch(new DatabaseSync(':memory:'))
  db.exec('CREATE TABLE people (name TEXT)')
})
afterEach(() => {
  stop()
  Object.assign(limits, was)
  vi.mocked(log.warn).mockClear()
})

const busy = (ms) => {
  const from = process.threadCpuUsage()
  const spent = () => process.threadCpuUsage(from)
  while (spent().user + spent().system < ms * 1000);
}
const asleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const logged = () => vi.mocked(log.warn).mock.calls

describe('database calls', () => {
  it('logs a slow one with its SQL but not its values', async () => {
    limits.call = 0
    await during('sync', async () => {
      await null
      db.prepare('SELECT * FROM people  WHERE\n  name = ?').all('anna@example.com')
    })
    expect(logged()).toEqual([['stall: a database call held up Dispatch', { ms: expect.any(Number), during: 'sync', sql: 'SELECT * FROM people WHERE name = ?' }]])
    expect(JSON.stringify(logged())).not.toContain('anna')
  })

  it('logs nothing of those that are quick', () => {
    db.prepare('INSERT INTO people VALUES (?)').run('Anna')
    db.prepare('SELECT * FROM people').get()
    expect(logged()).toEqual([])
  })

  it('names a request by its route, not its path', async () => {
    limits.call = 0
    const app = express()
    app.use(requests)
    app.get('/api/pictures/:email', async (req, res) => {
      await null
      res.json(db.prepare('SELECT * FROM people WHERE name = ?').all(req.params.email))
    })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      await fetch(`http://127.0.0.1:${server.address().port}/api/pictures/anna@example.com`)
    } finally {
      server.close()
    }
    expect(logged()).toEqual([['stall: a database call held up Dispatch', expect.objectContaining({ during: 'GET /api/pictures/:email' })]])
  })
})

describe('the main process held up', () => {
  it('is logged with what was under way', async () => {
    Object.assign(limits, { every: 20, held: 150 })
    start()
    await during('calendars', async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      busy(300)
    })
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(logged()).toEqual([['stall: Dispatch was held up', { seconds: expect.stringMatching(/^\d+\.\d$/), during: 'calendars' }]])
  })

  it('is not logged while it keeps up', async () => {
    Object.assign(limits, { every: 20, held: 2000 })
    start()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(logged()).toEqual([])
  })

  it('is not logged while the computer sleeps', async () => {
    Object.assign(limits, { every: 20, held: 150 })
    start()
    await new Promise((resolve) => setTimeout(resolve, 30))
    asleep(300)
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(logged()).toEqual([])
  })

  it('is not logged for work on other threads', async () => {
    Object.assign(limits, { every: 20, held: 150 })
    start()
    const elsewhere = Promise.all([1, 2, 3].map(() => promisify(pbkdf2)('a', 'b', 600_000, 64, 'sha512')))
    asleep(300)
    await elsewhere
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(logged()).toEqual([])
  })
})
