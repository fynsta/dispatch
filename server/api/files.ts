// Mail-as-files routes (server/routes/files.ts): a message's source, .eml, mbox, import, attachments, printing and PDFs.
import * as v from 'valibot'
import { elsewhere, nothing, type Contracts } from './contract.ts'

/** A file sent with the message; one with a `cid` is an image shown in the text, referenced as `cid:` in its Markdown. */
export const Attachment = v.object({ filename: v.string(), contentType: v.string(), content: v.string(), size: v.number(), cid: v.optional(v.string()) })
export type Attachment = v.InferOutput<typeof Attachment>
/** A message addressed by account, folder and UID in it. */
export const MessageAt = v.object({ account: v.string(), folder: v.string(), uid: v.string() })
export type MessageAt = v.InferOutput<typeof MessageAt>
/** A conversation rendered as a standalone page for printing or saving as PDF: its HTML and the image URLs it may load. */
const Printable = v.object({ html: v.string(), allowed: v.array(v.string()) })
/**
 * The result of importing a mail file: messages imported, already present (`skipped`) or refused (`failed`). For an
 * Outlook file, `folder` is the folder created for it and `shown` the subfolder that received the most mail.
 */
const ImportedMail = v.object({ imported: v.number(), skipped: v.number(), failed: v.number(), folder: v.optional(v.string()), shown: v.optional(v.string()) })

/**
 * What to export (at least one): the `mail` of `accounts` (account IDs; all if omitted) as `eml` files in folders or
 * `mbox` files; the address books (`contacts`) as vCards; the `calendars` as iCalendar files.
 */
const ExportRequest = v.object({ accounts: v.optional(v.array(v.string())), format: v.picklist(['eml', 'mbox']), mail: v.boolean(), contacts: v.boolean(), calendars: v.boolean() })
/**
 * One line of export progress: `declined` when the user picks no folder; `folder` before each folder is read, then
 * `messages` (the running total written); then `done` with the new folder's name, what it holds and what failed
 * (`folder` empty for an unreachable account), or `error`.
 */
export const ExportLine = v.union([
  v.object({ declined: v.literal(true) }),
  v.object({ folder: v.string(), account: v.string() }),
  v.object({ messages: v.number() }),
  v.object({ done: v.object({ folder: v.string(), messages: v.number(), folders: v.number(), contacts: v.number(), calendars: v.number(), failed: v.array(v.object({ account: v.string(), folder: v.string(), error: v.string() })) }) }),
  v.object({ error: v.string() }),
])
export type ExportLine = v.InferOutput<typeof ExportLine>

export const routes = {
  // The files a message lists, with their content, for a forward to carry.
  'GET /api/attachments': { query: MessageAt, answer: v.array(v.omit(Attachment, ['cid'])) },
  'GET /api/source': { query: MessageAt, answer: v.object({ source: v.string() }) },
  // A message, or the one in a `selection` (fetched once, without a token).
  'GET /api/eml': { query: v.object({ ...v.partial(MessageAt).entries, selection: v.optional(v.string()) }), answer: elsewhere },
  // Registers messages to save as a file under `selection`, which GET /api/mbox (or /api/eml for one) then fetches.
  'POST /api/mbox': { body: v.object({ selection: v.string(), items: v.array(v.object({ accountId: v.string(), folder: v.string(), uid: v.number() })) }), answer: nothing },
  // A whole folder, or the messages in a `selection` (fetched once, without a token).
  'GET /api/mbox': { query: v.object({ selection: v.optional(v.string()), account: v.optional(v.string()), folder: v.optional(v.string()), name: v.string() }), answer: elsewhere },
  // Backs up data into a new folder inside the one the app asks the user for (like Save all), streaming progress lines;
  // dropping the request cancels it and keeps what was written.
  'POST /api/export': { body: ExportRequest, answer: elsewhere, lines: ExportLine },
  // The request body is the file itself.
  'POST /api/import': { query: v.object({ account: v.string(), folder: v.string(), name: v.string() }), answer: ImportedMail },
  // `view` sends a PDF to be shown in the window rather than saved.
  'GET /api/attachment': { query: v.object({ ...MessageAt.entries, index: v.string(), view: v.optional(v.literal('1')) }), answer: elsewhere },
  // `folder` is where they were saved, absent if the user cancelled.
  'POST /api/attachments/save': { body: v.object({ account: v.string(), folder: v.string(), uid: v.number() }), answer: v.object({ folder: v.optional(v.string()), files: v.array(v.string()) }) },
  'POST /api/print': { body: v.object({ ...Printable.entries, title: v.optional(v.string()) }), answer: nothing },
  'POST /api/pdf': { body: Printable, answer: elsewhere },
} satisfies Contracts
