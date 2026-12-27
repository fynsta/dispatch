import { phrase } from '../text/i18n.ts'
import { labelsAreFolders } from './providers.ts'

type Account = Parameters<typeof labelsAreFolders>[0]

export const foldKey = (accountId: string, path: string): string => `${accountId}:${path}`

export const within = (path: string, folder: string, delimiter: string): boolean => path === folder || path.startsWith(folder + delimiter)

export function placeOf(path: string, delimiter: string | null | undefined) {
  const at = delimiter ? path.lastIndexOf(delimiter) : -1
  return at < 0 ? { name: path, parent: null } : { name: path.slice(at + (delimiter as string).length), parent: path.slice(0, at) }
}

export const deletesForGood = (folder: Roled | undefined): boolean => ['trash', 'spam'].includes(roleIn(folder) ?? '')

type Roled = { role?: string | null; shared?: { role?: string | null } }

export const roleIn = (folder: Roled | undefined): string | null => folder?.role ?? folder?.shared?.role ?? null

type Righted = { role?: string | null; shared?: object; rights?: string | null }

export function mayIn(f: Righted | undefined, what: 'seen' | 'flag' | 'move' | 'insert' | 'create' | 'change') {
  const rights = f?.shared ? f.rights : null
  if (rights == null) return true
  const has = (letter: string) => rights.includes(letter)
  switch (what) {
    case 'seen':
      return has('s')
    case 'flag':
      return has('w')
    case 'insert':
      return has('i')
    case 'create':
      return has('k') || has('c')
    case 'change':
      return has('x') || has('c')
    // In RFC 2086, `d` covered both `t` and `e`.
    case 'move':
      return (has('t') || has('d')) && (has('e') || has('d'))
  }
}

export const takesMail = (f: Righted) => !['drafts', 'starred', 'snoozed'].includes(f.role ?? '') && mayIn(f, 'insert')

export const takesMailFromElsewhere = (f: Righted & Roled) => takesMail(f) && !deletesForGood(f)

export const filtersMoveInto = (f: Righted & Roled): boolean => !roleIn(f) && takesMail(f)

export const holdsFolders = (account: Account, folder: { role?: string | null }): boolean => !folder.role || (folder.role === 'inbox' && !labelsAreFolders(account))

export function roleSearch(account: Account | undefined, role: string): string | null {
  if (role === 'attachments') return 'has:attachment'
  return account && labelsAreFolders(account) && role === 'archive' ? 'in:done' : null
}

export const ROLE_NAMES: Record<string, string> = {
  inbox: phrase('Inbox'),
  starred: phrase('Starred'),
  sent: phrase('Sent'),
  drafts: phrase('Drafts'),
  snoozed: phrase('Snoozed'),
  important: phrase('Important'),
  archive: phrase('Done'),
  all: phrase('All Mail'),
  spam: phrase('Spam'),
  trash: phrase('Trash'),
  history: phrase('Conversation History'),
  attachments: phrase('Large attachments'),
}

export const OUTLOOK_ROLES: Record<string, string | null> = {
  inbox: 'inbox',
  drafts: 'drafts',
  sentitems: 'sent',
  deleteditems: 'trash',
  junkemail: 'spam',
  archive: 'archive',
  conversationhistory: 'history',
  scheduled: 'snoozed',
  outbox: null,
  syncissues: null,
  conflicts: null,
  localfailures: null,
  serverfailures: null,
}

export const EXCHANGE_NAMES: Record<string, string[]> = {
  drafts: ['Drafts', 'Entwürfe'],
  sentitems: ['Sent Items', 'Gesendete Elemente'],
  deleteditems: ['Deleted Items', 'Gelöschte Elemente'],
  junkemail: ['Junk Email', 'Junk E-mail', 'Junk-E-Mail'],
  archive: ['Archive', 'Archiv'],
  outbox: [phrase('Outbox'), 'Postausgang'],
  conversationhistory: ['Conversation History', 'Verlauf der Unterhaltung', 'Unterhaltungsverlauf'],
  scheduled: ['Scheduled', 'Erneut erinnern aktiviert'],
  syncissues: [phrase('Sync Issues'), 'Synchronisierungsprobleme'],
  conflicts: [phrase('Conflicts'), 'Konflikte'],
  localfailures: [phrase('Local Failures'), 'Lokale Fehler'],
  serverfailures: [phrase('Server Failures'), 'Serverfehler'],
  rssfeeds: [phrase('RSS Feeds'), 'RSS-Feeds', 'RSS-Abonnements'],
  calendar: [phrase('Calendar'), 'Kalender'],
  contacts: [phrase('Contacts'), 'Kontakte'],
  tasks: [phrase('Tasks'), 'Aufgaben'],
  notes: [phrase('Notes'), 'Notizen'],
  journal: [phrase('Journal')],
}

const OTHER_NAMES: Record<string, string[]> = {
  sent: ['Sent', 'Sent Messages', 'Gesendet', 'Gesendete Objekte'],
  archive: ['Archives'],
  spam: ['Junk', 'Spam'],
  trash: ['Trash', 'Deleted Messages', 'Papierkorb', 'Gelöschte Objekte'],
}

export function roleByName(name: string): string | null {
  const named = (names: string[]) => names.some((n) => n.toLowerCase() === name.toLowerCase())
  const exchange = Object.keys(EXCHANGE_NAMES).find((key) => OUTLOOK_ROLES[key] && named(EXCHANGE_NAMES[key]))
  return (exchange && OUTLOOK_ROLES[exchange]) || Object.keys(OTHER_NAMES).find((role) => named(OTHER_NAMES[role])) || null
}

const GMAIL_LONGEST = 225
const GMAIL_BYTES = 255

const tooLongForGmail = (path: string) => path.length > GMAIL_LONGEST || new TextEncoder().encode(path).length > GMAIL_BYTES

export const GMAIL_OWN = /^\[(?:Gmail|Google Mail)\](?:\/|$)/

export const cleaned = (name: string | null | undefined): string =>
  String(name ?? '')
    .replace(/\t/g, ' ')
    .trim()

export function refusal({
  account,
  list,
  delimiter,
  name,
  parent = null,
  itself = null,
}: {
  account: Account
  list: { path: string }[]
  delimiter: string | null | undefined
  name: string
  parent?: string | null
  itself?: string | null
}): { text: string; values?: Record<string, string | number> } | null {
  const gmail = labelsAreFolders(account)
  const clean = cleaned(name)
  if (!clean) return { text: phrase('A folder needs a name.') }
  if (delimiter && clean.includes(delimiter)) return { text: phrase('A folder’s name can’t have “{delimiter}” in it.'), values: { delimiter } }
  if (gmail && clean.includes('  ')) return { text: phrase('A Gmail label can’t have two spaces in a row.') }
  const path = [parent, clean].filter(Boolean).join(delimiter ?? '/')
  if (gmail && tooLongForGmail(path)) return { text: phrase('Gmail takes labels of up to {n} characters.'), values: { n: GMAIL_LONGEST } }
  if (list.some((f) => f.path.toLowerCase() === path.toLowerCase() && f.path !== itself)) return { text: phrase('There is a folder “{folder}” already.'), values: { folder: path } }
  return null
}
