// Writing's routes (server/routes/compose.ts): drafts, kept drafts, templates, sending, the outbox and linked files.
import * as v from 'valibot'
import { nothing, type Contracts } from './contract.ts'
import { Attachment, MessageAt } from './files.ts'
import { Item } from './mail.ts'

/** Where a draft is saved; `uidvalidity` is the folder generation the UID belongs to. */
export const Saved = v.object({ accountId: v.string(), folder: v.string(), uid: v.nullable(v.number()), uidvalidity: v.optional(v.string()) })
export type Saved = v.InferOutput<typeof Saved>
export const Draft = v.object({
  accountId: v.string(),
  /** The address of the account's identity it is sent from, when not the account's own. */
  from: v.optional(v.string()),
  to: v.string(),
  cc: v.string(),
  bcc: v.string(),
  subject: v.string(),
  /** The body in Markdown, sent as HTML alongside plain text. */
  text: v.string(),
  /** The HTML of the original that a reply or forward quotes below the text, if any. */
  quote: v.optional(v.string()),
  /** Whether web images in `quote` are shown while writing, as they were in the reader. */
  quoteImages: v.optional(v.boolean()),
  inReplyTo: v.optional(v.string()),
  references: v.optional(v.array(v.string())),
  /**
   * For a reply: who the original was between, used to warn about whom the reply reaches. `sender` is the recipient
   * line of a reply to the sender alone, `people` the addresses of its sender and recipients, and `list` the mailing
   * list it came through with the addresses a reply to it reaches.
   */
  answering: v.optional(v.object({ sender: v.string(), people: v.array(v.string()), list: v.optional(v.object({ name: v.string(), addresses: v.array(v.string()) })) })),
  /** The Message-ID of the message being forwarded; it is marked forwarded once sent. */
  forwarding: v.optional(v.string()),
  /** Set for a forward; needed because `forwarding` is absent for mail without a Message-ID. */
  forward: v.optional(v.boolean()),
  /** For a draft a mail link or a bug report started: what it filled in, with `text` in Markdown and `files` by name, which is not the user's writing until changed. */
  prefilled: v.optional(v.object({ to: v.string(), cc: v.string(), bcc: v.string(), subject: v.string(), text: v.string(), files: v.array(v.string()) })),
  attachments: v.array(Attachment),
  /** Where the draft is saved in its account's Drafts folder, once it is. */
  saved: v.optional(Saved),
  /** Set when the text is newer than the copy in `saved` (e.g. after taking back a sent message or opening a locally kept draft). */
  newer: v.optional(v.boolean()),
  /** The ID under which it is kept on this Mac while being written, until it is sent or in Drafts (server/mail/kept.ts). */
  kept: v.optional(v.string()),
  /** When the message returns to the inbox if nobody has answered by then. */
  remind: v.optional(v.string()),
  /** Whether it is signed with the account's certificate, overriding the account's default. */
  sign: v.optional(v.boolean()),
  /** Whether it is encrypted to the recipients' certificates or PGP keys and the account's. */
  encrypt: v.optional(v.boolean()),
  /** Send the text and files inside password-protected files, for recipients encryption can't reach; never saved with the draft. */
  protect: v.optional(v.object({ password: v.string() })),
  /** Whether to ask for a read receipt, sent to the From address. */
  receipt: v.optional(v.boolean()),
})
export type Draft = v.InferOutput<typeof Draft>
/**
 * A saved starting point for new messages, inserted by typing `;` and its name (like a snippet): recipients, subject,
 * text, files and the sending account and address. Lists omit file contents, which /api/templates/:id returns.
 */
export const Template = v.object({ ...v.pick(Draft, ['from', 'to', 'cc', 'bcc', 'subject', 'text', 'attachments']).entries, id: v.string(), name: v.string(), accountId: v.optional(v.string()) })
export type Template = v.InferOutput<typeof Template>
export const TemplateInfo = v.object({ ...v.omit(Template, ['attachments']).entries, attachments: v.array(v.omit(Attachment, ['content'])) })
export type TemplateInfo = v.InferOutput<typeof TemplateInfo>
/** A draft kept on this Mac that Drafts hasn't accepted yet, with the error if it refused it (server/mail/kept.ts). */
export const KeptDraft = v.object({ id: v.string(), accountId: v.string(), to: v.string(), subject: v.string(), at: v.string(), error: v.nullable(v.string()) })
export type KeptDraft = v.InferOutput<typeof KeptDraft>
/**
 * The unreachable accounts, and what waits for a server until it is back, oldest first: `place` is whom it waits for,
 * `accountId` the account where it is one, `wakes` a snoozed conversation returning, which can't be cancelled.
 * `cutOff`: the web answers while those accounts' servers don't, as on a network that lets no mail through.
 */
export const Outbox = v.object({
  offline: v.array(v.string()),
  cutOff: v.boolean(),
  waiting: v.array(v.object({ id: v.string(), accountId: v.optional(v.string()), place: v.string(), what: v.string(), wakes: v.optional(v.boolean()) })),
})
export type Outbox = v.InferOutput<typeof Outbox>

/**
 * A linked document that some recipients (`people`) may not be able to open, or null where no account can see who may;
 * `name` is set when the account can see it.
 */
export const ClosedLink = v.object({ link: v.string(), name: v.nullable(v.string()), people: v.nullable(v.array(v.string())) })
export type ClosedLink = v.InferOutput<typeof ClosedLink>
/** A file uploaded to the account's Drive or OneDrive, to be linked in its place, and who may open the link. */
export const Shared = v.object({ link: v.string(), scope: v.picklist(['anyone', 'organization']) })
export type Shared = v.InferOutput<typeof Shared>
/**
 * The outcome of sending: `messageId` once sent, with a `warning` if part failed (a recipient refused, the Sent copy
 * missing); `queued` to be sent once its server answers; `undone` if taken back with Undo before it went.
 */
export const Sent = v.object({ messageId: v.optional(v.string()), warning: v.optional(v.string()), queued: v.optional(v.boolean()), undone: v.optional(v.boolean()) })
export type Sent = v.InferOutput<typeof Sent>

export const routes = {
  'GET /api/links/name': { query: v.object({ account: v.string(), url: v.string() }), answer: v.object({ name: v.nullable(v.string()) }) },
  'POST /api/links/access': { body: v.object({ account: v.string(), links: v.array(v.string()), recipients: v.array(v.string()) }), answer: v.object({ closed: v.array(ClosedLink) }) },
  // Refused with `access` set when the account hasn't allowed it.
  'POST /api/cloud/upload': { body: v.object({ account: v.string(), filename: v.string(), contentType: v.string(), content: v.string() }), answer: Shared },
  'GET /api/draft': { query: MessageAt, answer: Draft },
  'POST /api/drafts': { body: Draft, answer: Saved },
  'GET /api/kept': { answer: v.array(KeptDraft) },
  // `open: false` when its composer closes, so Drafts can take it.
  'POST /api/kept': { body: v.object({ id: v.string(), draft: Draft, open: v.optional(v.boolean()) }), answer: nothing },
  'POST /api/kept/:id/open': { answer: Draft },
  'DELETE /api/kept/:id': { answer: nothing },
  // Identifies the draft by where it was saved or by `kept`; the newest copy is deleted.
  'POST /api/drafts/discard': { body: v.object({ ...v.partial(Saved).entries, kept: v.optional(v.string()) }), answer: nothing },
  // `undo` is the token for /api/drafts/undelete, present when any draft can be saved again.
  'POST /api/drafts/delete': { body: v.object({ items: v.array(Item) }), answer: v.object({ undo: v.nullable(v.string()) }) },
  'POST /api/drafts/undelete': { body: v.object({ undo: v.string() }), answer: v.object({ restored: v.array(Saved) }) },
  'GET /api/templates': { answer: v.array(TemplateInfo) },
  'GET /api/templates/:id': { answer: Template },
  'POST /api/templates': { body: v.object({ name: v.string(), draft: v.partial(Draft) }), answer: TemplateInfo },
  'PATCH /api/templates/:id': { body: v.object({ name: v.string() }), answer: v.array(TemplateInfo) },
  'DELETE /api/templates/:id': { answer: v.array(TemplateInfo) },
  // With `after` (milliseconds), held under `id` for Undo; /api/unschedule takes it back.
  'POST /api/send': { body: v.object({ ...Draft.entries, id: v.optional(v.string()), after: v.optional(v.number()) }), answer: Sent },
  // For the command line: sent from `from`, an account (by address, name or label) or one of its addresses, or else
  // from the default sending account.
  'POST /api/cli/send': { body: v.object({ ...v.pick(Draft, ['to', 'cc', 'bcc', 'subject', 'text', 'attachments']).entries, from: v.optional(v.string()), id: v.optional(v.string()), after: v.optional(v.number()) }), answer: Sent },
  'GET /api/outbox': { answer: Outbox },
  'POST /api/outbox/cancel': { body: v.object({ id: v.string() }), answer: nothing },
  // `offline`: the accounts whose servers still don't answer.
  'POST /api/outbox/retry': { answer: v.pick(Outbox, ['offline', 'cutOff']) },
} satisfies Contracts
