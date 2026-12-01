import { join } from 'node:path'

export type Secrets = { encryptString: (text: string) => Buffer; decryptString: (sealed: Buffer) => string }

export type Platform = { dataDir: string; appDir: string; secrets: Secrets; version: string; packaged?: boolean; alwaysOn?: boolean }

let current: Platform | null = null

export function setPlatform(platform: Platform) {
  current = platform
}

function platform() {
  if (!current) throw new Error('The server was started without its platform: startServer({ platform })')
  return current
}

export const dataDir = () => platform().dataDir
export const appFile = (...parts: string[]) => join(platform().appDir, ...parts)
export const secrets = () => platform().secrets
export const version = () => platform().version
export const packaged = () => Boolean(current?.packaged)
export const alwaysOn = () => Boolean(current?.alwaysOn)

export const helperPath = (name: string) => (packaged() ? join(process.resourcesPath, name) : appFile('dist', 'helper', name))
