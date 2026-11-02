import { safeStorage, utilityProcess } from 'electron'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { described, line, rebuilt } from '../server/remote.ts'
import { sealer } from '../server/sealing.ts'
import { resealOld } from './reseal.ts'

/*
 * Starts the server in a process of its own (server/process.ts), which keeps the main process free for the windows and
 * menus. It takes startServer's options and answers as startServer does, but each of the server's functions returns a
 * promise, as each of the app's that the server calls does there.
 *
 * Electron's safeStorage works in the main process alone, so the server seals passwords with a key of its own
 * (sealing.js), kept in the app data as safeStorage seals it.
 */

/**
 * The server's key: made once, and kept sealed with the Keychain's.
 */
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
 * @param options startServer's, but `platform.secrets`
 * @param stopped called if the server stops once started, but for its `close`
 */
export function startServerProcess(options: { desktop?: import('../server/api/desktop.js').Abilities } & Record<string, any>, stopped: (code: number) => void): Promise<import('../server/events.js').Senders & Record<string, any>> {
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
