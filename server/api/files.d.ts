// Mail-as-files routes (server/routes/files.ts): a message's source, .eml, mbox, import, attachments, printing and PDFs.
import type { Attachment } from './compose.js'
import type { App as AppOf, Elsewhere } from './routes.js'

/** A message addressed by account, folder and UID in it. */
export type MessageAt = { account: string; folder: string; uid: string }
/** A conversation rendered as a standalone page for printing or saving as PDF: its HTML and the image URLs it may load. */
export type Printable = { html: string; allowed: string[] }
/**
 * The result of importing a mail file: messages imported, already present (`skipped`) or refused (`failed`). For an
 * Outlook file, `folder` is the folder created for it and `shown` the subfolder that received the most mail.
 */
export type ImportedMail = { imported: number; skipped: number; failed: number; folder?: string; shown?: string }

/**
 * What to export (at least one): the `mail` of `accounts` (account IDs; all if omitted) as `eml` files in folders or
 * `mbox` files; the address books (`contacts`) as vCards; the `calendars` as iCalendar files.
 */
export type ExportRequest = { accounts?: string[]; format: 'eml' | 'mbox'; mail: boolean; contacts: boolean; calendars: boolean }
/**
 * One line of export progress: `declined` when the user picks no folder; `folder` before each folder is read, then
 * `messages` (the running total written); then `done` with the new folder's name, what it holds and what failed
 * (`folder` empty for an unreachable account), or `error`.
 */
export type ExportLine =
  | { declined: true }
  | { folder: string; account: string }
  | { messages: number }
  | { done: { folder: string; messages: number; folders: number; contacts: number; calendars: number; failed: { account: string; folder: string; error: string }[] } }
  | { error: string }

export type Routes = {
  // The files a message lists, with their content, for a forward to carry.
  'GET /api/attachments': { query: MessageAt; answer: Omit<Attachment, 'cid'>[] }
  'GET /api/source': { query: MessageAt; answer: { source: string } }
  // A message, or the one in a `selection` (fetched once, without a token).
  'GET /api/eml': { query: Partial<MessageAt> & { selection?: string }; answer: Elsewhere }
  // Registers messages to save as a file under `selection`, which GET /api/mbox (or /api/eml for one) then fetches.
  'POST /api/mbox': { body: { selection: string; items: { accountId: string; folder: string; uid: number }[] }; answer: {} }
  // A whole folder, or the messages in a `selection` (fetched once, without a token).
  'GET /api/mbox': { query: { selection?: string; account?: string; folder?: string; name: string }; answer: Elsewhere }
  // Backs up data into a new folder inside the one the app asks the user for (like Save all), streaming progress lines;
  // dropping the request cancels it and keeps what was written.
  'POST /api/export': { body: ExportRequest; answer: Elsewhere; lines: ExportLine }
  // The request body is the file itself.
  'POST /api/import': { query: { account: string; folder: string; name: string }; answer: ImportedMail }
  // `view` sends a PDF to be shown in the window rather than saved.
  'GET /api/attachment': { query: MessageAt & { index: string; view?: '1' }; answer: Elsewhere }
  // `folder` is where they were saved, absent if the user cancelled.
  'POST /api/attachments/save': { body: { account: string; folder: string; uid: number }; answer: { folder?: string; files: string[] } }
  'POST /api/print': { body: Printable & { title?: string }; answer: {} }
  'POST /api/pdf': { body: Printable; answer: Elsewhere }
}
export type App = AppOf<Routes>
