import { simpleParser } from 'mailparser'
import { createWriteStream } from 'node:fs'
import { mkdir, utimes, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { join } from 'node:path'
import { fileName, mboxEntry } from './mailfiles.ts'
import { numbered, safeName } from './save-files.ts'

type MailAccount = import('./imap.ts').MailAccount
type Folder = import('../api/mail.js').Folder
type Source = { uid: number; source?: Buffer | false; internalDate?: Date | string | false; flags?: Set<string> }

/** How mail is written: a folder of .eml files for each folder, or one .mbox file for each. */
export type Format = 'eml' | 'mbox'

/** Where the mail is read from: the account's folders, and a folder's messages as they came; `mail.folders` and `mail.sources`. */
export type Reading = { folders: (account: MailAccount) => Promise<Folder[]>; sources: (account: MailAccount, path: string) => AsyncIterable<Source> }

/** A folder as the names of the folders above it and its own say, from the list's `parent`s: ['Archive', '2025']. */
export function folderNames(folder: Folder, all: Folder[]) {
  const names = [folder.name]
  const seen = new Set([folder.path])
  for (let up = folder.parent ? all.find((f) => f.path === folder.parent) : undefined; up && !seen.has(up.path); up = up.parent ? all.find((f) => f.path === up!.parent) : undefined) {
    seen.add(up.path)
    names.unshift(up.name)
  }
  return names.map((name) => safeName(name, 'Folder'))
}

/**
 * Writes the mail of `account` into `into`, a folder for the account named after it, with a folder in it for each of its
 * folders, nested as they are: with `eml`, an .eml file for each message, named after its subject, with its date as the
 * file's; with `mbox`, one .mbox file for each folder, which other mail apps import. Messages are written as they are read,
 * so that a mailbox of gigabytes is never held at once. `onFolder` hears of each folder before it is read, `onMessages(n)` of
 * every message written, with how many so far in all, and `signal` stops it, with what was written staying. A folder that
 * can't be read is reported in `failed` and the rest go on. Feeds' folders are left out: they are not mail.
 */
export async function exportMail(account: MailAccount, into: string, { format, reading, signal, onFolder = () => {}, onMessages = () => {} }: { format: Format; reading: Reading; signal?: AbortSignal; onFolder?: (path: string) => void; onMessages?: (total: number) => void }) {
  const result = { folders: 0, messages: 0, failed: [] as { folder: string; error: string }[] }
  const all = (await reading.folders(account)).filter((f) => !f.url)
  const root = join(into, safeName(account.label || account.email, 'Account'))
  for (const folder of all) {
    if (signal?.aborted) break
    onFolder(folder.path)
    const names = folderNames(folder, all)
    const place = join(root, ...names.slice(0, -1))
    try {
      await mkdir(place, { recursive: true })
      const written = () => onMessages(++result.messages)
      if (format === 'mbox') await writeMbox(join(place, `${names.at(-1)}.mbox`), reading.sources(account, folder.path), signal, written)
      else await writeEmls(join(place, names.at(-1) as string), reading.sources(account, folder.path), signal, written)
      result.folders++
    } catch (error) {
      if (signal?.aborted) break
      result.failed.push({ folder: folder.path, error: (error as Error).message })
    }
  }
  return result
}

/** One .mbox file from `messages`, written as they come. */
async function writeMbox(path: string, messages: AsyncIterable<Source>, signal: AbortSignal | undefined, written: () => void) {
  const out = createWriteStream(path, { flags: 'w' })
  try {
    for await (const m of messages) {
      if (signal?.aborted) break
      if (!m.source) continue
      if (!out.write(mboxEntry(m.source, m.internalDate || undefined, m.flags))) await once(out, 'drain')
      written()
    }
  } finally {
    out.end()
    await once(out, 'close')
  }
}

/** A folder of .eml files from `messages`, numbered where their subjects are the same, as the Finder numbers copies. */
async function writeEmls(folder: string, messages: AsyncIterable<Source>, signal: AbortSignal | undefined, written: () => void) {
  await mkdir(folder, { recursive: true })
  // The next number to try for each name, so a thousand mails of one subject don't each try the thousand before.
  const next = new Map<string, number>()
  for await (const m of messages) {
    if (signal?.aborted) break
    if (!m.source) continue
    // The subject from the headers alone, which may be in another charset or encoded.
    const end = m.source.indexOf('\r\n\r\n')
    const name = fileName((await simpleParser(end === -1 ? m.source : m.source.subarray(0, end + 4))).subject, 'eml')
    for (let n = next.get(name) ?? 1; ; n++) {
      try {
        // 'wx' fails where the name is taken, so nothing is written over.
        await writeFile(join(folder, numbered(name, n)), m.source, { flag: 'wx' })
        next.set(name, n + 1)
        if (m.internalDate) await utimes(join(folder, numbered(name, n)), new Date(m.internalDate), new Date(m.internalDate)).catch(() => {})
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    written()
  }
}
