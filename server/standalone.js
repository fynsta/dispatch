// Dispatch's server on a server of its own, in plain Node, as the Docker image runs it: the same server the app starts,
// with its sync, IDLE, snooze and send later, mute and filters, and the booking pages. Electron is stood in for by
// no-electron.js. Set in the environment:
//   DISPATCH_DATA      the app data folder (/data)
//   DISPATCH_KEY       32 random bytes in base64 that seal the passwords, or DISPATCH_KEY_FILE, a file holding them
//   DISPATCH_TOKEN     what the linked Mac, or a browser, must say to use it; made and kept in the data folder if not given
//   DISPATCH_HOST, DISPATCH_PORT   where it listens (0.0.0.0, 4517)
//   DISPATCH_UI        1 to serve the UI for a browser too, from dist/ui beside it; without it, only what a linked Mac calls
//                      and the booking pages answer
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const standIn = new URL('./no-electron.js', import.meta.url).href
registerHooks({ resolve: (specifier, context, next) => (specifier === 'electron' ? { url: standIn, shortCircuit: true } : next(specifier, context)) })

const { app, keyOf } = await import('./no-electron.js')
const { startServer } = await import('./index.js')

// Without the key nothing can be added or read, so say so now rather than at the first account.
try {
  keyOf()
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

const data = app.getPath('userData')
mkdirSync(data, { recursive: true })
const token = process.env.DISPATCH_TOKEN || kept(join(data, 'token'))
const port = Number(process.env.DISPATCH_PORT) || 4517

const server = await startServer({
  host: process.env.DISPATCH_HOST || '0.0.0.0',
  anyHost: true,
  // The booking pages people outside book time through (booking.js), never on the app's own server.
  booking: true,
  // The proxy in front of it, if any, whose X-Forwarded-For says who asks: `loopback` for one on the same machine.
  trustProxy: process.env.DISPATCH_TRUST_PROXY,
  port,
  token,
  staticDir: process.env.DISPATCH_UI === '1' ? fileURLToPath(new URL('../dist/ui', import.meta.url)) : undefined,
  // No browser here to open. Google's and Microsoft's sign-in come back to this machine's loopback address, which the
  // browser elsewhere can't reach: those accounts come from a Mac linked to it (link.js), which signs in for it.
  openExternal: () => {},
  keepLog: true,
  keepCache: true,
})
// The token never goes to the log: it is the one given, or the one kept in the data folder.
const where = process.env.DISPATCH_TOKEN ? 'DISPATCH_TOKEN' : join(data, 'token')
console.log(`Dispatch is listening on port ${port}. Its token is in ${where}.`)

// Docker and systemd stop it with SIGTERM; Node, as its first process, would otherwise wait to be killed. It logs out of the
// mail servers first, for at most three seconds, as they count a connection only cut off against the account a while longer.
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => Promise.race([server.close(), new Promise((resolve) => setTimeout(resolve, 3000))]).finally(() => process.exit(0)))

/** The token kept in `file`, made the first time. */
function kept(file) {
  try {
    // A file left empty holds no token: another is made in its place.
    const found = readFileSync(file, 'utf8').trim()
    if (found) return found
    throw new Error('empty')
  } catch {
    const made = randomBytes(24).toString('base64url')
    writeFileSync(file, made, { mode: 0o600 })
    return made
  }
}
