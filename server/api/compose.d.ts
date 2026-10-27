// Writing's routes (server/routes/compose.js): drafts, kept drafts, templates, sending and the outbox, linked files.
import type { App as AppOf } from './routes.js'

/** A file sent with the message; one with a `cid` is an image shown in the text, where its Markdown refers to `cid:` it. */
export type Attachment = { filename: string; contentType: string; content: string; size: number; cid?: string }
export type Draft = {
  accountId: string
  /** The address of the account's identity it goes from, when not the account's own. */
  from?: string
  to: string
  cc: string
  bcc: string
  subject: string
  /** What is written, in Markdown, which goes as HTML beside plain text. */
  text: string
  /** The HTML of the original a reply or forward quotes below the text, where it has some. */
  quote?: string
  inReplyTo?: string
  references?: string[]
  /** The Message-ID of the message a forward passes on, which is marked forwarded once it has gone. */
  forwarding?: string
  /** Set where it passes a message on, which `forwarding` doesn't say of mail without a Message-ID. */
  forward?: boolean
  attachments: Attachment[]
  /** Where the draft is saved in its account's Drafts folder, once it is. */
  saved?: Saved
  /** Set where what is written is newer than the copy in `saved`, as when a message sent is taken back or a draft kept here is opened. */
  newer?: boolean
  /** The ID it is kept by on this Mac while it is written, and until it is sent or in Drafts (see server/mail/kept.js). */
  kept?: string
  /** When the message comes back to the inbox if nobody has answered it by then. */
  remind?: string
  /** Whether it goes signed with the account's certificate, where not as the account's settings say. */
  sign?: boolean
  /** Whether it goes encrypted to its recipients' certificates or PGP keys and the account's. */
  encrypt?: boolean
  /** Its text and files go in files that open with `password`, for people encryption can't reach; never saved with the draft. */
  protect?: { password: string }
  /** Whether it asks for a read receipt, to the address it is from. */
  receipt?: boolean
}
/** Where a draft is saved; `uidvalidity` is the folder's generation the UID was given in. */
export type Saved = { accountId: string; folder: string; uid: number | null; uidvalidity?: string }
/**
 * A message saved to start others from, typed as `;` and its name, as a snippet is: its recipients, subject, text and
 * files, and the account and address it was from. Listed without what its files hold, which /api/templates/:id has.
 */
export type Template = Pick<Draft, 'from' | 'to' | 'cc' | 'bcc' | 'subject' | 'text' | 'attachments'> & { id: string; name: string; accountId?: string }
export type TemplateInfo = Omit<Template, 'attachments'> & { attachments: Omit<Attachment, 'content'>[] }
/** A draft kept on this Mac that Drafts has not taken yet, and why not, if it refused; see server/mail/kept.js. */
export type KeptDraft = { id: string; accountId: string; to: string; subject: string; at: string; error: string | null }
/**
 * The accounts whose servers can't be reached, and what waits to be done to their mail once they can, oldest first.
 * `wakes`: a snoozed conversation coming back, which can't be called off.
 */
export type Outbox = { offline: string[]; waiting: { id: string; accountId: string; at: string; what: string; wakes?: boolean }[] }

export type Routes = {}
export type App = AppOf<Routes>
