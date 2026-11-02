import { accessSync, constants, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { t } from '../server/words.ts'

/*
 * What the `dispatch` command (server/cli.ts) needs of the app: where the server is, written to cli.json in the data
 * folder while it runs, and the command itself linked into a folder on the user's PATH.
 */

const file = (dataDir: string) => join(dataDir, 'cli.json')

/**
 * Writes the server's address and its token for the command line, which only this user can read, and which goes when
 * Dispatch quits (`forgetCli`). The token is the window's, as the command changes things.
 */
export function tellCli(dataDir: string, url: string, token: string) {
  writeFileSync(file(dataDir), JSON.stringify({ url: new URL(url).origin, token, written: Date.now() }), { mode: 0o600 })
}

/** Removes cli.json unless another Dispatch has written its own since. */
export function forgetCli(dataDir: string, token: string) {
  try {
    if (JSON.parse(readFileSync(file(dataDir), 'utf8')).token === token) rmSync(file(dataDir))
  } catch {}
}

const writable = (dir: string) => {
  try {
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Links the command `source` as `dispatch` into a folder the user may write without sudo: one on the PATH if there is one,
 * else ~/.local/bin, made if need be. Answers where the link is and whether its folder is on the PATH. Refuses to
 * replace a file that is not a link.
 */
export function installCli(source: string, { home, path = '', folders = [join(home, '.local', 'bin'), '/usr/local/bin'] }: { home: string; path?: string; folders?: string[] }) {
  const on = path.split(delimiter).map((p) => resolve(p))
  const usable = folders.filter((dir) => writable(dir))
  const dir = usable.find((d) => on.includes(d)) ?? usable[0] ?? folders[0]
  mkdirSync(dir, { recursive: true })
  const link = join(dir, 'dispatch')
  let found: ReturnType<typeof lstatSync> | null = null
  try {
    found = lstatSync(link)
  } catch {}
  if (found && !found.isSymbolicLink()) throw new Error(t('{link} exists and is not a link, so it was left alone.', { link }))
  if (found) rmSync(link)
  symlinkSync(source, link)
  return { link, dir: dirname(link), onPath: on.includes(dir) }
}
