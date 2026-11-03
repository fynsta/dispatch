import { safeStorage, utilityProcess } from 'electron'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { described, line, rebuilt } from '../server/remote.ts'
import { sealer } from '../server/sealing.ts'
import { resealOld } from './reseal.ts'
import type { Abilities } from '../server/api/desktop.js'
import type { Senders } from '../server/events.js'

/*
 * Runs the server in its own process (server/process.ts) so the main process stays free for windows and menus. Takes
 * startServer's options and returns what startServer returns, except that every server function returns a promise, and
 * so does every app function the server calls.
 *
 * Electron's safeStorage only works in the main process, so the server seals passwords with its own key
 * (server/sealing.ts), which is stored in the app data sealed by safeStorage.
 */

/** Returns the server's sealing key, creating it on first use and storing it sealed with safeStorage. */
function keyIn(dataDir: string) {
  const file = join(dataDir, 'server.key')
  try {
    return safeStorage.decryptString(readFileSync(file))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const key = randomBytes(32).toString('base64')
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  writeFileSync(file, safeStorage.encryptString(key), { mode: 0o600 })
  return key
}

/**
 * @param options startServer's options, minus `platform.secrets`
 * @param stopped called if the server stops after starting, unless `close` was called
 */
export function startServerProcess(options: { desktop?: Abilities } & Record<string, any>, stopped: (code: number) => void): Promise<Senders & Record<string, any>> {
  const { platform, ...rest } = options
  const key = keyIn(platform.dataDir)
  // TODO(fynn): remove with desktop/reseal.ts.
  const { resealed, unopened } = resealOld(platform.dataDir, { open: (sealed) => safeStorage.decryptString(sealed), seal: sealer(Buffer.from(key, 'base64')).encryptString })
  if (resealed || unopened.length) console.log(`Dispatch sealed ${resealed} secret(s) again with the server's key; ${unopened.length} did not open.`)
  const { shape, functions } = described({ ...rest, platform: { ...platform, secrets: undefined } })
  const child = utilityProcess.fork(fileURLToPath(new URL('../server/process.ts', import.meta.url)), [], { serviceName: 'Dispatch Server', stdio: 'inherit' })
  const end = line((message) => child.postMessage(message), functions)
  return new Promise((resolve, reject) => {
    let started = false
    let closing = false
    child.on('message', (message) => {
      if (message.failed) return reject(Object.assign(new Error(message.failed.message), { stack: message.failed.stack }))
      if (!message.started) return end.heard(message)
      started = true
      const server = rebuilt(message.started, end.call)
      const close = server.close
      server.close = () => ((closing = true), close())
      resolve(server)
    })
    child.on('exit', (code) => {
      const error = new Error(`The server stopped (${code}).`)
      end.gone(error)
      if (!started) reject(error)
      else if (!closing) stopped(code)
    })
    child.postMessage({ options: shape, key, resourcesPath: process.resourcesPath })
  })
}
