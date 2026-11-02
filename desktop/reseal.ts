import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// TODO(fynn): remove this file and its call in desktop/server.ts once the three people using Dispatch have started a
// version that has it (from 2026-11-02); by then nothing sealed the old way is left.
//
// Before the server ran in its own process (648c5356), the app sealed passwords, sign-ins, API keys and the accounts'
// private keys with the Keychain (Electron's safeStorage, "v10…" on a Mac). Now the server seals them with its own key
// (server/sealing.ts, version 1) and cannot open the Keychain's. The main process still has the Keychain, so on startup,
// before the server starts, it opens the old values and reseals them the new way.

// The first byte of everything server/sealing.ts seals.
const SEALED_HERE = 1

/** The sealed data files: every value in secrets.json, and the private key of each entry in smime.json and pgp.json. */
const FILES: { name: string; keyed: boolean }[] = [
  { name: 'secrets.json', keyed: false },
  { name: 'smime.json', keyed: true },
  { name: 'pgp.json', keyed: true },
]

/**
 * Reseals with `seal` the values in `dataDir`'s files that `open` (the Keychain) sealed; each file is written whole or
 * not at all. Returns how many were resealed and the IDs the Keychain can't open either (sealed on another Mac),
 * which are left as they are.
 */
export function resealOld(dataDir: string, { open, seal }: { open: (sealed: Buffer) => string; seal: (text: string) => Buffer }) {
  const result = { resealed: 0, unopened: [] as string[] }
  for (const { name, keyed } of FILES) {
    const path = join(dataDir, name)
    let data: Record<string, any>
    try {
      data = JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      continue
    }
    let changed = false
    for (const [id, entry] of Object.entries(data)) {
      const sealed = keyed ? entry?.key : entry
      if (typeof sealed !== 'string' || !sealed) continue
      const bytes = Buffer.from(sealed, 'base64')
      if (bytes[0] === SEALED_HERE) continue
      try {
        const again = seal(open(bytes)).toString('base64')
        data[id] = keyed ? { ...entry, key: again } : again
        changed = true
        result.resealed++
      } catch {
        result.unopened.push(id)
      }
    }
    if (!changed) continue
    const temporary = `${path}.${process.pid}.resealing`
    writeFileSync(temporary, JSON.stringify(data, null, 2), { mode: 0o600 })
    renameSync(temporary, path)
  }
  return result
}
