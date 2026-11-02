// Mail as files' routes (server/routes/files.js): a message's source, .eml, mbox, importing, attachments, printing and PDFs.
import type { Attachment } from './compose.js'
import type { App as AppOf, Elsewhere } from './routes.js'

/** A message, as an address asks for it: its account, its folder and its UID there. */
export type MessageAt = { account: string; folder: string; uid: string }
/** A conversation as a page of its own, to print or save as a PDF: its HTML, and the addresses of the images it may load. */
export type Printable = { html: string; allowed: string[] }
/**
 * What a file of mail brought: the messages that went in, were there already or were refused; for Outlook's, the folder
 * made for it, and the one in it that took the most mail.
 */
export type ImportedMail = { imported: number; skipped: number; failed: number; folder?: string; shown?: string }

/**
 * What to export, at least one of them: the `mail` of `accounts` by their IDs (all of them, unless given), as `eml` files in
 * folders or `mbox` files; the address books, `contacts`, as vCards; the `calendars` as iCalendar files.
 */
export type ExportRequest = { accounts?: string[]; format: 'eml' | 'mbox'; mail: boolean; contacts: boolean; calendars: boolean }
/**
 * How an export goes, a line each: `declined` once the user picks no folder; `folder` before each is read, then
 * `messages`, how many have been written in all; and `done`, with the folder it made, named, what went into it and what
 * couldn't (`folder` empty for an account that could not be reached), or `error`.
 */
export type ExportLine =
  | { declined: true }
  | { folder: string; account: string }
  | { messages: number }
  | { done: { folder: string; messages: number; folders: number; contacts: number; calendars: number; failed: { account: string; folder: string; error: string }[] } }
  | { error: string }

export type Routes = {
  // The files a message lists, with their content, for a forward of it to carry.
  'GET /api/attachments': { query: MessageAt; answer: Omit<Attachment, 'cid'>[] }
  'GET /api/source': { query: MessageAt; answer: { source: string } }
  // A message, or the one of a `selection`, which needs no token and is fetched once.
  'GET /api/eml': { query: Partial<MessageAt> & { selection?: string }; answer: Elsewhere }
  // Messages to save as a file, by `selection`, which GET /api/mbox, or /api/eml for one, then fetches.
  'POST /api/mbox': { body: { selection: string; items: { accountId: string; folder: string; uid: number }[] }; answer: {} }
  // A whole folder, or the messages of a `selection`, which needs no token and is fetched once.
  'GET /api/mbox': { query: { selection?: string; account?: string; folder?: string; name: string }; answer: Elsewhere }
  // Everything kept elsewhere, into a new folder in the one the app asks the user for (as Save all does), as lines; dropping
  // the request cancels it, with what was written kept.
  'POST /api/export': { body: ExportRequest; answer: Elsewhere; lines: ExportLine }
  // Its body is the file itself.
  'POST /api/import': { query: { account: string; folder: string; name: string }; answer: ImportedMail }
  'GET /api/attachment': { query: MessageAt & { index: string }; answer: Elsewhere }
  // `folder`, where they went, unless the user cancelled.
  'POST /api/attachments/save': { body: { account: string; folder: string; uid: number }; answer: { folder?: string; files: string[] } }
  'POST /api/print': { body: Printable & { title?: string }; answer: {} }
  'POST /api/pdf': { body: Printable; answer: Elsewhere }
}
export type App = AppOf<Routes>
