import { mkdir, open, utimes, type FileHandle } from 'node:fs/promises'
import { once } from 'node:events'
import { basename, dirname, join } from 'node:path'
import { emlName, mboxEntry, takeoutLabels, withTakeoutLabels } from './mailfiles.ts'
import { freshName, writeFresh } from '../freshFile.ts'
import { safeName } from '../text/filenames.ts'
import { accountName } from '../accounts/names.ts'
import { labelsAreFolders } from './providers.ts'
import type { MailAccount } from './imap.ts'
import type { Folder } from '../api/mail.js'

type Source = { uid: number; source?: Buffer | false; internalDate?: Date | string | false; flags?: Set<string>; labels?: Set<string> }

export type Format = 'eml' | 'mbox'

export type Reading = { folders: (account: MailAccount) => Promise<Folder[]>; sources: (account: MailAccount, path: string, options?: { labels?: boolean }) => AsyncIterable<Source> }

const LABELS_KEPT = ['all', 'spam', 'trash']

export function folderNames(folder: Folder, all: Folder[]) {
  const byPath = new Map(all.map((f) => [f.path, f]))
  const chain = [folder]
  for (let up = byPath.get(folder.parent ?? ''); up && !chain.includes(up); up = byPath.get(up.parent ?? '')) chain.unshift(up)
  return chain.map((f) => safeName(f.name, 'Folder'))
}

export async function exportMail(account: MailAccount, into: string, { format, reading, signal, onFolder = () => {}, onMessages = () => {} }: { format: Format; reading: Reading; signal?: AbortSignal; onFolder?: (path: string) => void; onMessages?: (total: number) => void }) {
  const result = { folders: 0, messages: 0, failed: [] as { folder: string; error: string }[] }
  const labels = labelsAreFolders(account)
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

async function* labelled(messages: AsyncIterable<Source>, role: string | null) {
  for await (const m of messages) yield { ...m, source: m.source && withTakeoutLabels(m.source, takeoutLabels({ labels: m.labels, flags: m.flags, role })) }
}

// Case-insensitive file systems treat folders "Work" and "work" as one, so a file may exist that the export didn't write.
async function newFile(path: string) {
  let file: FileHandle | undefined
  await freshName(basename(path), async (name) => (file = await open(join(dirname(path), name), 'wx')))
  return file as FileHandle
}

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

async function writeEmls(folder: string, messages: AsyncIterable<Source>, signal: AbortSignal | undefined, written: () => void) {
  await mkdir(folder, { recursive: true })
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
