// What an extension's main.js is given: `export default (dispatch: Dispatch) => { … }`. The window builds it in
// ui/src/extensions/extensionApi.ts. It may change with any version of Dispatch until the first release.
import type { Account } from '../server/api/accounts.js'
import type { Folder, Summary } from '../server/api/mail.js'

export type Command = { id: string; label: string; run: () => void | Promise<void> }

/** A form's field. Its value is what `form` answers under its `id`; ↵ waits while a `required` one is empty. */
export type Field =
  /** Ticks among `options`; a `group` heads options of a kind, and ticks them all. */
  | { id: string; kind: 'choices'; label: string; value: string[]; options: { value: string; label: string; group?: string }[]; required?: boolean }
  /** The first and the last day, as YYYY-MM-DD. */
  | { id: string; kind: 'days'; label: string; value: [string, string] }
  | { id: string; kind: 'text'; label: string; value: string; required?: boolean }
export type Values = Record<string, string | string[]>

/** What a message says: its HTML where it has one, and its text. */
export type MessageContent = { html: string | null; text: string }

/** A row of `review`: ticked to begin with, in its `group`. */
export type Reviewed = { id: string; title: string; detail?: string; note?: string; group?: string }

export type Progress = { step: (done: number, total: number) => void; signal: AbortSignal; close: () => void }

export type Dispatch = {
  /** The language Dispatch shows, as 'en' or 'de'. */
  language: () => string
  commands: { add: (command: Command) => void }
  /** The accounts, `label` as Dispatch shows it. */
  accounts: { list: () => Promise<Account[]> }
  /** Each account's folders, `name` as Dispatch shows it. */
  folders: { list: () => Promise<{ accountId: string; folders: Folder[] }[]> }
  mail: {
    /** Up to 10,000 messages of a folder that match a search as the search field reads it, newest first. */
    list: (accountId: string, folder: string, query?: string) => Promise<{ messages: Summary[]; more: boolean }>
    read: (message: Summary) => Promise<MessageContent>
    /** Moves the messages to Trash, with Undo. */
    trash: (messages: Summary[]) => Promise<void>
  }
  ai: {
    ready: () => boolean
    /** The model's answer; `accounts` are those whose mail is in the prompt. Refused when one is left out in Settings → AI. */
    answer: (request: { system: string; prompt: string; quick?: boolean; accounts: string[] }) => Promise<string>
    /** What so many tokens cost with the model `answer` uses, in dollars; null where unknown. */
    cost: (tokens: { input: number; output: number; quick?: boolean }) => Promise<number | null>
  }
  /** What the extension keeps between runs, as JSON. */
  data: { load: () => Promise<unknown>; save: (data: unknown) => Promise<void> }
  ui: {
    /** The values once ↵ is pressed, or null. `note` is shown above the button and may say what the values amount to. */
    form: (form: { title: string; fields: Field[]; action: string; note?: (values: Values) => Promise<string> }) => Promise<Values | null>
    /** The IDs still ticked once ⌘↵ is pressed, or null. With `read`, what it gives for the row at hand shows beside the list. */
    review: (review: { title: string; rows: Reviewed[]; action: (n: number) => string; empty: string; read?: (id: string) => Promise<MessageContent> }) => Promise<string[] | null>
    /** A bar until `close`; Esc aborts `signal`. */
    progress: (label: string) => Progress
    toast: (text: string) => void
  }
  /** Runs when the extension is turned off. */
  onUnload: (fn: () => void) => void
}
