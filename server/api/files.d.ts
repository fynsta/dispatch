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
  // Its body is the file itself.
  'POST /api/import': { query: { account: string; folder: string; name: string }; answer: ImportedMail }
  'GET /api/attachment': { query: MessageAt & { index: string }; answer: Elsewhere }
  // `folder`, where they went, unless the user cancelled.
  'POST /api/attachments/save': { body: { account: string; folder: string; uid: number }; answer: { folder?: string; files: string[] } }
  'POST /api/print': { body: Printable & { title?: string }; answer: {} }
  'POST /api/pdf': { body: Printable; answer: Elsewhere }
}
export type App = AppOf<Routes>
