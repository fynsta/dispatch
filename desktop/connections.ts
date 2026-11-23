import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeWhole } from '../server/wholeFile.ts'

/*
 * Files in the data folder that tell other programs where the running server listens: shortcuts.json for the Shortcuts
 * actions and Raycast (with a read-only key), and cli.json for the `dispatch` command (with the window's token, which
 * can change things). Readable by this user only.
 */

/** Writes `name` with the origin of `url` and `secret` stored under the key `as`. */
export function tell(dataDir: string, name: string, url: string, as: string, secret: string) {
  writeWhole(join(dataDir, name), JSON.stringify({ url: new URL(url).origin, [as]: secret, written: Date.now() }))
}

/** Removes `name` on quit, unless another Dispatch instance has since written it with a different `secret`. */
export function forget(dataDir: string, name: string, as: string, secret: string) {
  try {
    if (JSON.parse(readFileSync(join(dataDir, name), 'utf8'))[as] === secret) rmSync(join(dataDir, name))
  } catch {}
}
