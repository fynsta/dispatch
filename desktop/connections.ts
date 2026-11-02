import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/*
 * The files in the data folder that tell what runs beside the app where its server is while it runs: shortcuts.json for
 * Shortcuts' actions and Raycast, with their key that only reads, and cli.json for the `dispatch` command, with the
 * window's token, as it changes things. Only this user can read them.
 */

/** Writes `name` with the server's address, `url`'s origin, and `secret`, its key or token, under `as`. */
export function tell(dataDir: string, name: string, url: string, as: string, secret: string) {
  writeFileSync(join(dataDir, name), JSON.stringify({ url: new URL(url).origin, [as]: secret, written: Date.now() }), { mode: 0o600 })
}

/** Removes `name` as Dispatch quits, unless another Dispatch has written its own since, with another `secret`. */
export function forget(dataDir: string, name: string, as: string, secret: string) {
  try {
    if (JSON.parse(readFileSync(join(dataDir, name), 'utf8'))[as] === secret) rmSync(join(dataDir, name))
  } catch {}
}
