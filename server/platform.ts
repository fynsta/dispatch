// What the host process (the Electron app in main.ts, plain Node in standalone.ts, or tests in test/platform.ts) gives
// startServer, so the server itself imports nothing from Electron.
//   dataDir   the app data folder
//   secrets   { encryptString(text) → Buffer, decryptString(Buffer) → text }: Electron's safeStorage in the app,
//             sealing.ts with the configured key on a standalone server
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

/** Path of the native helper `name`: in the packaged app's resources, or in dist/helper where `npm run helpers` builds it. */
export const helperPath = (name: string) => (packaged() ? join(process.resourcesPath, name) : fileURLToPath(new URL(`../dist/helper/${name}`, import.meta.url)))
