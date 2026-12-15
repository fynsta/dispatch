import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeWhole } from './wholeFile.ts'
import { fileURLToPath } from 'node:url'
import { startServer } from './index.ts'
import { isLoopback } from './net/public-only.ts'
import { keyOf, sealer } from './sealing.ts'
import { within } from './scheduler.ts'
import { SECOND_MS } from './text/dates.ts'

let key
try {
  key = keyOf()
} catch (error) {
  console.error((error as Error).message)
  process.exit(1)
}

const appDir = fileURLToPath(new URL('..', import.meta.url))
const { version } = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'))
const data = process.env.DISPATCH_DATA || '/data'
mkdirSync(data, { recursive: true })
const token = process.env.DISPATCH_TOKEN || kept(join(data, 'token'))
const port = Number(process.env.DISPATCH_PORT) || 4517
const host = process.env.DISPATCH_HOST || '0.0.0.0'

const server = await startServer({
  platform: { dataDir: data, appDir, secrets: sealer(key), version, packaged: false, alwaysOn: true },
  host,
  anyHost: true,
  booking: true,
  trustProxy: process.env.DISPATCH_TRUST_PROXY,
  port,
  token,
  staticDir: process.env.DISPATCH_UI === '1' ? join(appDir, 'dist', 'ui') : undefined,
  openExternal: () => {},
  keepLog: true,
  keepCache: true,
})
const where = process.env.DISPATCH_TOKEN ? 'DISPATCH_TOKEN' : join(data, 'token')
console.log(`Dispatch is listening on port ${port}. Its token is in ${where}.`)
if (!isLoopback(host) && !process.env.DISPATCH_TRUST_PROXY) {
  console.warn(`Dispatch answers plain HTTP on ${host}:${port}, where the token travels unencrypted. Put a proxy with HTTPS in front and set DISPATCH_TRUST_PROXY, or reach it only through Tailscale or an SSH tunnel.`)
}

// As PID 1 in Docker, Node would otherwise ignore SIGTERM.
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => within(server.close(), 3 * SECOND_MS).finally(() => process.exit(0)))

function kept(file: string) {
  const found = existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
  if (found) return found
  const made = randomBytes(24).toString('base64url')
  writeWhole(file, made)
  return made
}
