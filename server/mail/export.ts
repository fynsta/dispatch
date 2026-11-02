import { simpleParser } from 'mailparser'
import { mkdir, open, utimes, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { extname, join } from 'node:path'
import { fileName, mboxEntry, takeoutLabels, withTakeoutLabels } from './mailfiles.ts'
import { numbered, safeName } from './save-files.ts'

type MailAccount = import('./imap.ts').MailAccount
type Folder = import('../api/mail.js').Folder
type Source = { uid: number; source?: Buffer | false; internalDate?: Date | string | false; flags?: Set<string>; labels?: Set<string> }

/** How mail is written: a folder of .eml files for each folder, or one .mbox file for each. */
export type Format = 'eml' | 'mbox'

/** Where the mail is read from: the account's folders, and a folder's messages as they came; `mail.folders` and `mail.sources`. */
export type Reading = { folders: (account: MailAccount) => Promise<Folder[]>; sources: (account: MailAccount, path: string, options?: { labels?: boolean }) => AsyncIterable<Source> }

// On Gmail the folders kept: every message is in All Mail, its labels are its other folders, and only Spam and Trash are apart.
const GMAIL_KEPT = ['all', 'spam', 'trash']

/** A folder as the names of the folders above it and its own say, from the list's `parent`s: ['Archive', '2025']. */
export function folderNames(folder: Folder, all: Folder[]) {
  const byPath = new Map(all.map((f) => [f.path, f]))
  const chain = [folder]
  // A server's list that has a folder in itself would go round for ever.
  for (let up = byPath.get(folder.parent ?? ''); up && !chain.includes(up); up = byPath.get(up.parent ?? '')) chain.unshift(up)
  return chain.map((f) => safeName(f.name, 'Folder'))
}

/**
 * Writes the mail of `account` into `into`, a folder for the account named after it, with a folder in it for each of its
 * folders, nested as they are: with `eml`, an .eml file for each message, named after its subject, with its date as the
 * file's; with `mbox`, one .mbox file for each folder, which other mail apps import. Messages are written as they are read,
 * so that a mailbox of gigabytes is never held at once. `onFolder` hears of each folder before it is read, `onMessages(n)` of
 * every message written, with how many so far in all, and `signal` stops it, with what was written staying. A folder that
 * can't be read is reported in `failed` and the rest go on. Feeds' folders are left out, as they are not mail, and the
 * folders other users share, as their mail is theirs.
 *
 * Gmail's labels are folders, so each message would be written once for each it has. As Google Takeout does, a Gmail
 * account writes All Mail, Spam and Trash alone, each message once, with its labels in an X-Gmail-Labels header.
 */
export async function exportMail(account: MailAccount, into: string, { format, reading, signal, onFolder = () => {}, onMessages = () => {} }: { format: Format; reading: Reading; signal?: AbortSignal; onFolder?: (path: string) => void; onMessages?: (total: number) => void }) {
  const result = { folders: 0, messages: 0, failed: [] as { folder: string; error: string }[] }
  const google = account.kind === 'google'
  const all = (await reading.folders(account)).filter((f) => !f.url && !f.shared && (!google || GMAIL_KEPT.includes(f.role ?? '')))
  const root = join(into, safeName(account.label || account.email, 'Account'))
  for (const folder of all) {
    if (signal?.aborted) break
    onFolder(folder.path)
    const names = folderNames(folder, all)
    const place = join(root, ...names.slice(0, -1))
    try {
      await mkdir(place, { recursive: true })
      const written = () => onMessages(++result.messages)
      const messages = google ? labelled(reading.sources(account, folder.path, { labels: true }), folder.role) : reading.sources(account, folder.path)
      if (format === 'mbox') await writeMbox(join(place, `${names.at(-1)}.mbox`), messages, signal, written)
      else await writeEmls(join(place, names.at(-1) as string), messages, signal, written)
      result.folders++
    } catch (error) {
      if (signal?.aborted) break
      result.failed.push({ folder: folder.path, error: (error as Error).message })
    }
  }
  return result
}

/** Gmail's messages with their labels written in, as Takeout writes them. */
async function* labelled(messages: AsyncIterable<Source>, role: string | null) {
  for await (const m of messages) yield { ...m, source: m.source && withTakeoutLabels(m.source, takeoutLabels({ labels: m.labels, flags: m.flags, role })) }
}

/**
 * A new file at `path`, numbered where one is there, as two folders whose names a file system takes as one (Work and work
 * on a Mac's disk) would otherwise write over each other.
 */
async function newFile(path: string) {
  const ext = extname(path)
  const base = path.slice(0, path.length - ext.length)
  for (let n = 1; ; n++) {
    try {
      // Numbered before the extension alone, as a folder named Projects.2025 has a dot of its own.
      return await open(n < 2 ? path : `${base} ${n}${ext}`, 'wx')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

/** One .mbox file from `messages`, written as they come; a disk that refuses them fails the folder, not the server. */
async function writeMbox(path: string, messages: AsyncIterable<Source>, signal: AbortSignal | undefined, written: () => void) {
  const out = (await newFile(path)).createWriteStream()
  let failed: Error | null = null
  out.on('error', (error) => (failed = error))
  try {
    for await (const m of messages) {
      if (signal?.aborted || failed) break
      if (!m.source) continue
      if (!out.write(mboxEntry(m.source, m.internalDate || undefined, m.flags))) await once(out, 'drain')
      written()
    }
  } finally {
    out.end()
    if (!out.closed) await once(out, 'close')
  }
  if (failed) throw failed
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
