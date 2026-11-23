// What server/index*.test.js share: the backend started once for each file, with the modules of test/backend-mocks.ts
// standing in for its own, and a request, the event stream, an account and a summary to test it with.
import { mocks, standInMocks } from './backend-mocks.ts'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request, Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, vi } from 'vitest'
import { resetData } from './platform.ts'
import { listAccounts, saveAccount } from '../server/accounts/accounts.ts'
import { startServer } from '../server/index.ts'
import * as cache from '../server/mail/cache.ts'
import * as outbox from '../server/mail/outbox.ts'
import * as reach from '../server/net/reach.ts'
import * as copy from '../server/calendar/copy.ts'
import * as store from '../server/feeds/store.ts'
import * as db from '../server/tasks/db.ts'
import { listedId } from '../server/mail/listed.ts'

const { schedule, caller, calendarAccess } = mocks
export const token = 'secret-token'
export const staticDir = mkdtempSync(join(tmpdir(), 'dispatch-static-'))
export let base
export let port
export let server
export let broadcast
export let tell
export let mailAction
export let taskAction
export let scheduleEvents
export let shortcutsKey
export let close
export let sendHeld

beforeAll(async () => {
  writeFileSync(join(staticDir, 'index.html'), '<!doctype html><title>Dispatch</title>')
  const listen = vi.spyOn(Server.prototype, 'listen')
  const started = await startServer({ port: 0, token, staticDir, ...caller })
  server = listen.mock.contexts[0]
  listen.mockRestore()
  base = new URL(started.url).origin
  port = Number(new URL(started.url).port)
  broadcast = started.broadcast
  tell = started.tell
  mailAction = started.mailAction
  taskAction = started.taskAction
  shortcutsKey = started.shortcutsKey
  close = started.close
  scheduleEvents = schedule.start.mock.calls[0][0]
  sendHeld = schedule.start.mock.calls[0][1].send
  expect(started.url).toBe(`${base}/?token=${token}`)
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  rmSync(staticDir, { recursive: true, force: true })
})

beforeEach(() => {
  // A database a test left open would stay behind on Windows, which won't delete it open.
  db.close()
  copy.close()
  store.close()
  cache.close()
  resetData()
  // As the app does, the server has a copy of mail, which keeps what waits in the outbox. It is a folder of its own, as
  // macOS writes into it once cache.open has Time Machine leave it out, and would keep resetData from emptying it.
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-copy-')))
  reach.reset()
  vi.resetAllMocks()
  standInMocks()
  for (const ask of Object.values(calendarAccess)) ask.mockRejectedValue(new Error('There is no calendar server for this account.'))
})

export async function api(path, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(`${base}/api/${path}`, {
    method,
    headers: { 'x-dispatch-token': token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: await response.json().catch(() => null) }
}

/** A request with a Host header of our choosing, as a web page reaching the port through DNS rebinding would send. */
export function withHost(path, host) {
  return new Promise((resolve, reject) => {
    const req = request(`${base}${path}`, { headers: { host, 'x-dispatch-token': token } }, (res) => {
      res.resume()
      res.on('end', () => resolve(res.statusCode))
    })
    req.on('error', reject)
    req.end()
  })
}

/** Lets the servers do what the outbox keeps for each account, as they do behind every answer (outbox.js). */
export async function settled() {
  for (const { id } of listAccounts()) for (let i = 0; i < 5 && outbox.waits(id); i++) await outbox.flush(id).catch(() => {})
}

/** A saved draft as the outbox has the server discard it: by its folder and UID. */
export const draftAt = (saved) => expect.objectContaining({ folder: saved.folder, uid: Number(saved.uid) })

/** The server's event stream, read one event at a time. */
export async function events() {
  const controller = new AbortController()
  const response = await fetch(`${base}/api/events`, { headers: { 'x-dispatch-token': token }, signal: controller.signal })
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  return {
    response,
    async next() {
      while (!buffer.includes('\n\n')) {
        const { value, done } = await reader.read()
        if (done) throw new Error('The stream ended.')
        buffer += decoder.decode(value, { stream: true })
      }
      const [event, ...rest] = buffer.split('\n\n')
      buffer = rest.join('\n\n')
      return JSON.parse(event.replace(/^data: /, ''))
    },
    close: () => controller.abort(),
  }
}

export const account = (email, fields = {}) =>
  saveAccount({ kind: 'password', name: '', email, username: email, imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 }, ...fields })

export const summary = (accountId, uid, date, woke = null) => ({ id: listedId({ accountId, folder: 'INBOX', uid }), accountId, folder: 'INBOX', uid, date, woke })
