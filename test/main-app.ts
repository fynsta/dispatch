// What main.test.ts runs on: main.ts started afresh on the stand-ins of test/main-mocks.ts, a message and its notification's buttons.
import { fake, standInDesktop } from './main-mocks.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, vi } from 'vitest'

export const account = { id: 'a', email: 'me@example.com' }
export const message = (fields = {}) => ({
  id: 'a:INBOX:1',
  accountId: 'a',
  folder: 'INBOX',
  uid: 1,
  messageId: '<1@test>',
  from: { name: 'Anna', address: 'anna@example.com' },
  subject: 'Lunch?',
  ...fields,
})
export const item = { accountId: 'a', folder: 'INBOX', uid: 1, messageId: '<1@test>' }
export const buttons = { actions: ['Done', 'Snooze', 'Delete'].map((text) => ({ type: 'button', text })), hasReply: true, replyPlaceholder: 'Reply' }

export const platform = Object.getOwnPropertyDescriptor(process, 'platform')

/**
 * Starts main.ts afresh, as on a Mac unless `system` says another, with `argv` as its arguments; `before` runs once it
 * has registered its handlers, before the app is ready.
 */
export async function launch({ headless = false, token, before, system = 'darwin', argv = [] } = {}) {
  vi.resetModules()
  await standInDesktop()
  Object.defineProperty(process, 'platform', { value: system })
  vi.spyOn(process, 'argv', 'get').mockReturnValue(['electron', '.', ...argv])
  fake.appHandlers = {}
  let ready
  fake.app.whenReady = () => new Promise((resolve) => (ready = resolve))
  if (headless) process.env.DISPATCH_HEADLESS = '1'
  else delete process.env.DISPATCH_HEADLESS
  if (token) process.env.DISPATCH_TOKEN = token
  else delete process.env.DISPATCH_TOKEN
  await import('../main.ts')
  before?.()
  ready()
  if (fake.app.requestSingleInstanceLock.mock.results.at(-1)?.value === false) return
  await vi.waitFor(() => expect(fake.options).not.toBeNull())
  await new Promise((resolve) => setTimeout(resolve, 0))
}

// A data folder of its own for each test, where main.ts writes as on a Mac (shortcuts.json).
let data
beforeEach(() => {
  data = fake.appData = mkdtempSync(join(tmpdir(), 'dispatch-main-'))
  fake.reset()
  fake.startServer.mockClear()
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  // Quick Look's files go.
  fake.appHandlers['will-quit']?.({ preventDefault() {} })
  delete process.env.DISPATCH_HEADLESS
  delete process.env.DISPATCH_TOKEN
  Object.defineProperty(process, 'platform', platform)
  vi.restoreAllMocks()
  rmSync(data, { recursive: true, force: true })
})
