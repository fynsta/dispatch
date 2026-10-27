// The app around the server's routes (server/routes/desktop.js): its windows, what the system knows of Dispatch, Shortcuts' actions.
import type { Updates } from '../events.js'
import type { Draft } from './compose.js'
import type { DraftReply } from './mail.js'
import type { App as AppOf } from './routes.js'

/**
 * What the app offers beyond the browser: Quick Look; whether it opens mail links ('default'), could ('other') or can't
 * (null); whether it opens at login (null where it can't); its updates, where it updates itself; printing, PDFs, drafts in
 * windows of their own, pages opened behind it, a folder to save into; the key mail dragged out to the Finder is fetched
 * with; whether a keyring keeps the key secrets are encrypted with, which only Linux can be without; Spotlight; Handoff; and
 * the default browser's name, where it is known.
 */
export type Desktop = { quickLook: boolean; mailApp: 'default' | 'other' | null; login: boolean | null; updates?: Updates | null; print: boolean; pdf: boolean; windows: boolean; filesKey?: string; open: boolean; keyring: boolean; saveAll?: boolean; spotlight?: boolean; handoff?: boolean; browser?: string | null }
/**
 * What is unread: in the inboxes, all told as the Dock counts them and by account ID; in each split of an account's inbox,
 * by its ID, '' the inbox's own list; and in the feeds, by path. With what each account has in Drafts and the conversations
 * a draft answers.
 */
export type Unread = {
  total: number
  accounts: Record<string, number>
  splits: Record<string, Record<string, number>>
  drafts: Record<string, number>
  replies: Record<string, DraftReply[]>
  feeds: Record<string, number>
}
/** A message as Shortcuts' actions give it: `link` the dispatch: link that opens its conversation, `account` its account's address. */
export type ShortcutsMessage = {
  link: string
  subject: string
  from: string
  address: string
  to: string[]
  date: string
  preview: string
  unread: boolean
  starred: boolean
  account: string
  messageId: string
}

export type Routes = {
  // A draft in a window of its own, with the error it was kept aside with; `id`, the window's. Refused outside the app.
  'POST /api/windows': { body: { draft: Draft; error?: string }; answer: { id: string } }
  // Another main window, at what the dispatch: link `link` says, or the whole app.
  'POST /api/windows/main': { body: { link?: string }; answer: { id: string } }
  'GET /api/windows/:id': { answer: { draft: Draft; error?: string } }
  // Closed, with the draft to send, at `at` if given, or with none, kept in Drafts.
  'POST /api/windows/:id/close': { body: { draft?: Draft; at?: string }; answer: {} }
  'GET /api/unread': { answer: Unread }
  // Shortcuts' actions; an account is named by its address, name or label. `id` is an account's address.
  'GET /api/shortcuts/accounts': { answer: { accounts: { id: string; name: string }[] } }
  'GET /api/shortcuts/unread': { query: { account?: string }; answer: { unread: number } }
  // The newest `limit` (10 unless given) messages `q` finds.
  'GET /api/shortcuts/find': { query: { account?: string; q?: string; limit?: string }; answer: { messages: ShortcutsMessage[] } }
  'GET /api/desktop': { answer: Desktop }
  // What the window in front reads, for Handoff; nothing, without them.
  'POST /api/reading': { body: { accountId?: string; messageId?: string | null }; answer: {} }
  'POST /api/desktop/mail-app': { answer: { mailApp: Desktop['mailApp'] } }
  'POST /api/desktop/login': { body: { on: boolean }; answer: { login: boolean } }
  // `installing`: false where nothing was downloaded to install.
  'POST /api/desktop/updates': { body: { action: 'check' | 'install' }; answer: { updates: Updates; installing?: boolean } }
  // A web page, `behind` Dispatch, without bringing the browser forward.
  'POST /api/open': { body: { url: string; behind?: boolean }; answer: {} }
  // A message's attachment, by its index.
  'POST /api/quicklook': { body: { account: string; folder: string; uid: number; index: number }; answer: {} }
}
export type App = AppOf<Routes>
