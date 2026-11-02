import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// TODO(fynn): remove this file, and its call in desktop/server.ts, once the three people using Dispatch have started a
// version that has it (from 2026-11-02): by then nothing sealed the old way is left to open.
//
// Until the server ran in a process of its own (648c5356), the app sealed passwords, sign-ins, API keys and the accounts'
// private keys with the Keychain itself (Electron's safeStorage, "v10…" on a Mac); since then the server seals them with
// a key of its own (server/sealing.ts, version 1), and what the Keychain sealed doesn't open there. The main process,
// which still has the Keychain, opens those as Dispatch starts, before the server does, and seals them again the new way.

// The first byte of what server/sealing.ts seals.
const SEALED_HERE = 1

/** What is sealed in the app data: secrets.json's every value, and the private key of each entry of smime.json and pgp.json. */
const FILES: { name: string; keyed: boolean }[] = [
  { name: 'secrets.json', keyed: false },
  { name: 'smime.json', keyed: true },
  { name: 'pgp.json', keyed: true },
]

/**
 * Seals again, with `seal`, what `open` (the Keychain) sealed in `dataDir`'s files, each written whole or not at all.
 * Resolves to how many it sealed again, and the IDs of what the Keychain doesn't open either, as sealed on another Mac,
 * which stay as they are.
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
