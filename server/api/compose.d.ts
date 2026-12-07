// Writing's routes (server/routes/compose.ts): drafts, kept drafts, templates, sending, the outbox and linked files.
import type { MessageAt } from './files.js'
import type { App as AppOf } from './routes.js'

/** A file sent with the message; one with a `cid` is an image shown in the text, referenced as `cid:` in its Markdown. */
export type Attachment = { filename: string; contentType: string; content: string; size: number; cid?: string }
export type Draft = {
  accountId: string
  /** The address of the account's identity it is sent from, when not the account's own. */
  from?: string
  to: string
  cc: string
  bcc: string
  subject: string
  /** The body in Markdown, sent as HTML alongside plain text. */
  text: string
  /** The HTML of the original that a reply or forward quotes below the text, if any. */
  quote?: string
  /** Whether web images in `quote` are shown while writing, as they were in the reader. */
  quoteImages?: boolean
  inReplyTo?: string
  references?: string[]
  /**
   * For a reply: who the original was between, used to warn about whom the reply reaches. `sender` is the recipient
   * line of a reply to the sender alone, `people` the addresses of its sender and recipients, and `list` the mailing
   * list it came through with the addresses a reply to it reaches.
   */
  answering?: { sender: string; people: string[]; list?: { name: string; addresses: string[] } }
  /** The Message-ID of the message being forwarded; it is marked forwarded once sent. */
  forwarding?: string
  /** Set for a forward; needed because `forwarding` is absent for mail without a Message-ID. */
  forward?: boolean
  attachments: Attachment[]
  /** Where the draft is saved in its account's Drafts folder, once it is. */
  saved?: Saved
  /** Set when the text is newer than the copy in `saved` (e.g. after taking back a sent message or opening a locally kept draft). */
  newer?: boolean
  /** The ID under which it is kept on this Mac while being written, until it is sent or in Drafts (server/mail/kept.ts). */
  kept?: string
  /** When the message returns to the inbox if nobody has answered by then. */
  remind?: string
  /** Whether it is signed with the account's certificate, overriding the account's default. */
  sign?: boolean
  /** Whether it is encrypted to the recipients' certificates or PGP keys and the account's. */
  encrypt?: boolean
  /** Send the text and files inside password-protected files, for recipients encryption can't reach; never saved with the draft. */
  protect?: { password: string }
  /** Whether to ask for a read receipt, sent to the From address. */
  receipt?: boolean
}
/** Where a draft is saved; `uidvalidity` is the folder generation the UID belongs to. */
export type Saved = { accountId: string; folder: string; uid: number | null; uidvalidity?: string }
/**
 * A saved starting point for new messages, inserted by typing `;` and its name (like a snippet): recipients, subject,
 * text, files and the sending account and address. Lists omit file contents, which /api/templates/:id returns.
 */
export type Template = Pick<Draft, 'from' | 'to' | 'cc' | 'bcc' | 'subject' | 'text' | 'attachments'> & { id: string; name: string; accountId?: string }
export type TemplateInfo = Omit<Template, 'attachments'> & { attachments: Omit<Attachment, 'content'>[] }
/** A draft kept on this Mac that Drafts hasn't accepted yet, with the error if it refused it (server/mail/kept.ts). */
export type KeptDraft = { id: string; accountId: string; to: string; subject: string; at: string; error: string | null }
/**
 * The unreachable accounts, and what waits for a server until it is back, oldest first: `place` is whom it waits for,
 * `accountId` the account where it is one, `wakes` a snoozed conversation returning, which can't be cancelled.
 * `cutOff`: the web answers while those accounts' servers don't, as on a network that lets no mail through.
 */
export type Outbox = { offline: string[]; cutOff: boolean; waiting: { id: string; accountId?: string; place: string; what: string; wakes?: boolean }[] }

/**
 * A linked document that some recipients (`people`) may not be able to open, or null where no account can see who may;
 * `name` is set when the account can see it.
 */
export type ClosedLink = { link: string; name: string | null; people: string[] | null }
/** A file uploaded to the account's Drive or OneDrive, to be linked in its place, and who may open the link. */
export type Shared = { link: string; scope: 'anyone' | 'organization' }
/**
 * The outcome of sending: `messageId` once sent, with a `warning` if part failed (a recipient refused, the Sent copy
 * missing); `queued` to be sent once its server answers; `undone` if taken back with Undo before it went.
 */
export type Sent = { messageId?: string; warning?: string; queued?: boolean; undone?: boolean }

export type Routes = {
  'GET /api/links/name': { query: { account: string; url: string }; answer: { name: string | null } }
  'POST /api/links/access': { body: { account: string; links: string[]; recipients: string[] }; answer: { closed: ClosedLink[] } }
  // Refused with `access` set when the account hasn't allowed it.
  'POST /api/cloud/upload': { body: { account: string; filename: string; contentType: string; content: string }; answer: Shared }
  'GET /api/draft': { query: MessageAt; answer: Draft }
  'POST /api/drafts': { body: Draft; answer: Saved }
  'GET /api/kept': { answer: KeptDraft[] }
  // `open: false` when its composer closes, so Drafts can take it.
  'POST /api/kept': { body: { id: string; draft: Draft; open?: boolean }; answer: {} }
  'POST /api/kept/:id/open': { answer: Draft }
  'DELETE /api/kept/:id': { answer: {} }
  // Identifies the draft by where it was saved or by `kept`; the newest copy is deleted.
  'POST /api/drafts/discard': { body: Partial<Saved> & { kept?: string }; answer: {} }
  // `undo` is the token for /api/drafts/undelete, present when any draft can be saved again.
  'POST /api/drafts/delete': { body: { items: { accountId: string; folder: string; uid: number; messageId?: string | null }[] }; answer: { undo: string | null } }
  'POST /api/drafts/undelete': { body: { undo: string }; answer: { restored: Saved[] } }
  'GET /api/templates': { answer: TemplateInfo[] }
  'GET /api/templates/:id': { answer: Template }
  'POST /api/templates': { body: { name: string; draft: Partial<Draft> }; answer: TemplateInfo }
  'PATCH /api/templates/:id': { body: { name: string }; answer: TemplateInfo[] }
  'DELETE /api/templates/:id': { answer: TemplateInfo[] }
  // With `after` (milliseconds), held under `id` for Undo; /api/unschedule takes it back.
  'POST /api/send': { body: Draft & { id?: string; after?: number }; answer: Sent }
  // For the command line: sent from `from`, an account (by address, name or label) or one of its addresses, or else
  // from the default sending account.
  'POST /api/cli/send': { body: Pick<Draft, 'to' | 'cc' | 'bcc' | 'subject' | 'text' | 'attachments'> & { from?: string; id?: string; after?: number }; answer: Sent }
  'GET /api/outbox': { answer: Outbox }
  'POST /api/outbox/cancel': { body: { id: string }; answer: {} }
  // `offline`: the accounts whose servers still don't answer.
  'POST /api/outbox/retry': { answer: Pick<Outbox, 'offline' | 'cutOff'> }
}
export type App = AppOf<Routes>
