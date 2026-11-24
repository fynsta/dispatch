import { mkdir, open, utimes, type FileHandle } from 'node:fs/promises'
import { once } from 'node:events'
import { basename, dirname, join } from 'node:path'
import { emlName, mboxEntry, takeoutLabels, withTakeoutLabels } from './mailfiles.ts'
import { freshName, writeFresh } from '../freshFile.ts'
import { safeName } from '../text/filenames.ts'
import { accountName } from '../accounts/names.ts'
import { providerOf } from './providers.ts'
import type { MailAccount } from './imap.ts'
import type { Folder } from '../api/mail.js'

type Source = { uid: number; source?: Buffer | false; internalDate?: Date | string | false; flags?: Set<string>; labels?: Set<string> }

/** Output format: a directory of .eml files per folder, or one .mbox file per folder. */
export type Format = 'eml' | 'mbox'

/** Where mail is read from: an account's folders and a folder's raw messages (`mail.folders`, `mail.sources`). */
export type Reading = { folders: (account: MailAccount) => Promise<Folder[]>; sources: (account: MailAccount, path: string, options?: { labels?: boolean }) => AsyncIterable<Source> }

// Gmail folders that are exported: every message is in All Mail and labels are its other "folders"; only Spam and Trash are separate.
const LABELS_KEPT = ['all', 'spam', 'trash']

/** The safe names of a folder and its ancestors, outermost first, following `parent` links: ['Archive', '2025']. */
export function folderNames(folder: Folder, all: Folder[]) {
  const byPath = new Map(all.map((f) => [f.path, f]))
  const chain = [folder]
  // A server listing a folder as its own ancestor would otherwise loop forever.
  for (let up = byPath.get(folder.parent ?? ''); up && !chain.includes(up); up = byPath.get(up.parent ?? '')) chain.unshift(up)
  return chain.map((f) => safeName(f.name, 'Folder'))
}

/**
 * Writes the account's mail into a folder named after the account inside `into`, with nested folders mirroring the
 * mailbox. `eml` writes one .eml file per message (named by subject, file date set to the message date); `mbox` writes
 * one .mbox file per folder, importable by other mail apps. Messages stream to disk, so a mailbox of gigabytes is never
 * held in memory. `onFolder` is called before each folder is read, `onMessages(n)` after each message with the running
 * total, and `signal` stops the export (what is written stays). A folder that can't be read goes into `failed` and the
 * rest continue. Feed folders (not mail) and folders shared by other users are skipped.
 *
 * Gmail labels appear as folders, which would duplicate each message once per label. Like Google Takeout, a Gmail
 * account exports only All Mail, Spam and Trash, each message once, with labels in an X-Gmail-Labels header.
 */
export async function exportMail(account: MailAccount, into: string, { format, reading, signal, onFolder = () => {}, onMessages = () => {} }: { format: Format; reading: Reading; signal?: AbortSignal; onFolder?: (path: string) => void; onMessages?: (total: number) => void }) {
  const result = { folders: 0, messages: 0, failed: [] as { folder: string; error: string }[] }
  const { labels } = providerOf(account)
  const all = (await reading.folders(account)).filter((f) => !f.url && !f.shared && (!labels || LABELS_KEPT.includes(f.role ?? '')))
  const root = join(into, safeName(accountName(account), 'Account'))
  for (const folder of all) {
    if (signal?.aborted) break
    onFolder(folder.path)
    const names = folderNames(folder, all)
    const place = join(root, ...names.slice(0, -1))
    try {
      await mkdir(place, { recursive: true })
      const written = () => onMessages(++result.messages)
      const messages = labels ? labelled(reading.sources(account, folder.path, { labels: true }), folder.role) : reading.sources(account, folder.path)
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

/** Adds labels to Gmail messages in Takeout's X-Gmail-Labels format. */
async function* labelled(messages: AsyncIterable<Source>, role: string | null) {
  for await (const m of messages) yield { ...m, source: m.source && withTakeoutLabels(m.source, takeoutLabels({ labels: m.labels, flags: m.flags, role })) }
}

/** Creates a new file at `path`, numbering it if one exists: case-insensitive file systems treat folders "Work" and "work" as one, and they would overwrite each other. */
async function newFile(path: string) {
  let file: FileHandle | undefined
  await freshName(basename(path), async (name) => (file = await open(join(dirname(path), name), 'wx')))
  return file as FileHandle
}

/** Streams `messages` into one .mbox file; a disk error fails this folder, not the server. */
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

/** Writes `messages` as .eml files in `folder`; files with the same subject get numbered names. */
async function writeEmls(folder: string, messages: AsyncIterable<Source>, signal: AbortSignal | undefined, written: () => void) {
  await mkdir(folder, { recursive: true })
  // Next number to try per name, so a thousand mails with one subject don't each retry all earlier numbers.
  const next = new Map<string, number>()
  for await (const m of messages) {
    if (signal?.aborted) break
    if (!m.source) continue
    const name = await emlName(m.source)
    const n = next.get(name) ?? 1
    const saved = await writeFresh(folder, name, m.source, n)
    next.set(name, n + 1)
    if (m.internalDate) await utimes(join(folder, saved), new Date(m.internalDate), new Date(m.internalDate)).catch(() => {})
    written()
  }
}
