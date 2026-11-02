// Dispatch's standalone server in plain Node, as the Docker image runs it: the app's server with sync, IDLE, snooze,
// send later, mute, filters and the booking pages, secrets sealed by sealing.ts.
// Environment:
//   DISPATCH_DATA      the app data folder (/data)
//   DISPATCH_KEY       32 random bytes in base64 that seal the passwords, or DISPATCH_KEY_FILE, a file holding them
//   DISPATCH_TOKEN     the token the linked Mac or a browser must present; generated and stored in the data folder if unset
//   DISPATCH_HOST, DISPATCH_PORT   listen address (0.0.0.0, 4517)
//   DISPATCH_UI        1 to also serve the UI for browsers from dist/ui next to it; otherwise only the routes a linked
//                      Mac calls and the booking pages answer
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startServer } from './index.ts'
import { keyOf, sealer } from './sealing.ts'

// Without the key no secret can be stored or read; fail now rather than at the first account.
let key
try {
  key = keyOf()
} catch (error) {
  console.error((error as Error).message)
  process.exit(1)
}

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const data = process.env.DISPATCH_DATA || '/data'
mkdirSync(data, { recursive: true })
const token = process.env.DISPATCH_TOKEN || kept(join(data, 'token'))
const port = Number(process.env.DISPATCH_PORT) || 4517
const host = process.env.DISPATCH_HOST || '0.0.0.0'

const server = await startServer({
  platform: { dataDir: data, secrets: sealer(key), version, packaged: false },
  host,
  anyHost: true,
  // Serves the public booking pages (booking.ts); the app's own server never does.
  booking: true,
  // The proxy in front, if any, whose X-Forwarded-For identifies the client; `loopback` for one on the same machine.
  trustProxy: process.env.DISPATCH_TRUST_PROXY,
  port,
  token,
  staticDir: process.env.DISPATCH_UI === '1' ? fileURLToPath(new URL('../dist/ui', import.meta.url)) : undefined,
  // No browser to open. Google's and Microsoft's sign-in redirect to this machine's loopback address, unreachable from a
  // browser elsewhere; those accounts are handed over by a linked Mac (link.ts), which signs in for the server.
  openExternal: () => {},
  keepLog: true,
  keepCache: true,
})
// Print where the token is, never the token itself.
const where = process.env.DISPATCH_TOKEN ? 'DISPATCH_TOKEN' : join(data, 'token')
console.log(`Dispatch is listening on port ${port}. Its token is in ${where}.`)
// It speaks plain HTTP and the token travels with every request. Docker's port mapping and the service file keep it on
// this machine behind a proxy named by DISPATCH_TRUST_PROXY; without one, anyone on the path to an open port can read it.
const loopback = host === 'localhost' || host === '::1' || host.startsWith('127.')
if (!loopback && !process.env.DISPATCH_TRUST_PROXY) {
  console.warn(`Dispatch answers plain HTTP on ${host}:${port}, where the token travels unencrypted. Put a proxy with HTTPS in front and set DISPATCH_TRUST_PROXY, or reach it only through Tailscale or an SSH tunnel.`)
}

// Docker and systemd stop it with SIGTERM; as PID 1, Node would otherwise ignore it until killed. It first logs out of
// the mail servers (for at most three seconds) because a dropped connection counts against the account's limit for a while.
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => Promise.race([server.close(), new Promise((resolve) => setTimeout(resolve, 3000))]).finally(() => process.exit(0)))

/** The token stored in `file`, generated on first use. */
function kept(file: string) {
  try {
    // An empty file holds no token; generate one.
    const found = readFileSync(file, 'utf8').trim()
    if (found) return found
    throw new Error('empty')
  } catch {
    const made = randomBytes(24).toString('base64url')
    writeFileSync(file, made, { mode: 0o600 })
    return made
  }
}
