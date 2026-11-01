// What the server needs of whatever runs it, given to startServer: the Electron app (main.ts), plain Node on a server of its
// own (standalone.js), or the tests (test/platform.ts). So the server imports nothing of Electron's.
//   dataDir   the app data folder
//   secrets   { encryptString(text) → Buffer, decryptString(Buffer) → text }: Electron's safeStorage in the app, sealing.js
//             with the key it is given on a server
//   version   Dispatch's version, for the log
//   packaged  whether it runs as the packaged app, which keeps its helpers in process.resourcesPath
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type Secrets = { encryptString: (text: string) => Buffer; decryptString: (sealed: Buffer) => string }

export type Platform = { dataDir: string; secrets: Secrets; version: string; packaged?: boolean }

let current: Platform | null = null

export function setPlatform(platform: Platform) {
  current = platform
}

function platform() {
  if (!current) throw new Error('The server was started without its platform: startServer({ platform })')
  return current
}

export const dataDir = () => platform().dataDir
export const secrets = () => platform().secrets
export const version = () => platform().version
export const packaged = () => Boolean(current?.packaged)

/** Where the native helper `name` is: in the packaged app's resources, or where `npm run helpers` builds it in the repository. */
export const helperPath = (name: string) => (packaged() ? join(process.resourcesPath, name) : fileURLToPath(new URL(`../dist/helper/${name}`, import.meta.url)))
