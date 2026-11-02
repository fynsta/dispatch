import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { calendarFiles } from '../calendar/export.ts'
import { cardsOf } from '../contacts/addressbooks.ts'
import { exportMail, type Format, type Reading } from './export.ts'
import { numbered, safeName } from './save-files.ts'

type MailAccount = import('./imap.ts').MailAccount

/** Creates a new folder "Dispatch export <day>" in `into`, numbered if it exists, so exports never mix or overwrite. */
async function freshFolder(into: string, day: string) {
  for (let n = 1; ; n++) {
    const path = join(into, numbered(`Dispatch export ${day}`, n))
    try {
      await mkdir(path)
      return path
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

/** Writes each of `texts` into `folder` as `<name>.<ext>`, numbering duplicate names. */
async function writeAll(folder: string, ext: string, texts: { name: string; text: string }[]) {
  if (!texts.length) return
  await mkdir(folder, { recursive: true })
  const used = new Map<string, number>()
  for (const { name, text } of texts) {
    const base = safeName(name, 'Untitled')
    const n = (used.get(base) ?? 0) + 1
    used.set(base, n)
    await writeFile(join(folder, numbered(`${base}.${ext}`, n)), text)
  }
}

/**
 * Exports the data that lives on servers rather than on the user's disk into a new folder in `into`: each account's mail
 * (see exportMail), address books as .vcf with `contacts`, calendars as .ics with `calendars`.
 * `onFolder(account, path)` is called before each folder is read, `onMessages(total)` after each message is written.
 * Resolves to the counts written and the folders that failed.
 */
export async function backup({ into, day, accounts, format, include, reading, signal, onFolder, onMessages }: { into: string; day: string; accounts: MailAccount[]; format: Format; include: { mail: boolean; contacts: boolean; calendars: boolean }; reading: Reading; signal?: AbortSignal; onFolder?: (account: MailAccount, path: string) => void; onMessages?: (total: number) => void }) {
  const folder = await freshFolder(into, day)
  const result = { folder, messages: 0, folders: 0, contacts: 0, calendars: 0, failed: [] as { account: string; folder: string; error: string }[] }
  for (const account of include.mail ? accounts : []) {
    if (signal?.aborted) return result
    const before = result.messages
    try {
      const done = await exportMail(account, folder, { format, reading, signal, onFolder: (path) => onFolder?.(account, path), onMessages: (total) => onMessages?.(before + total) })
      result.messages += done.messages
      result.folders += done.folders
      result.failed.push(...done.failed.map((f) => ({ account: account.email, ...f })))
    } catch (error) {
      // Unreachable account: no folder list, so record the account itself as failed.
      result.failed.push({ account: account.email, folder: '', error: (error as Error).message })
    }
  }
  if (include.contacts && !signal?.aborted) {
    const cards = (await cardsOf()).filter((book) => book.cards.length)
    await writeAll(join(folder, 'Contacts'), 'vcf', cards.map((book) => ({ name: book.name, text: `${book.cards.map((c) => c.trim()).join('\r\n')}\r\n` })))
    result.contacts = cards.reduce((sum, book) => sum + book.cards.length, 0)
  }
  if (include.calendars && !signal?.aborted) {
    const calendars = calendarFiles()
    await writeAll(join(folder, 'Calendars'), 'ics', calendars.map((c) => ({ name: c.name, text: c.ics })))
    result.calendars = calendars.length
  }
  return result
}
