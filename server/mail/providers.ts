import type { Audience } from '../api/mail.js'
import { phrase } from '../text/i18n.ts'

export const PROVIDER_LARGEST = 35 * 1024 * 1024

export type MailProvider = {
  host: string | null
  labels: 'folders' | 'categories' | null
  keptIn: (role: 'inbox' | 'sent' | 'archive' | 'drafts') => string
  syncs: (role: string | null) => boolean
  sends: 'gmail' | 'graph' | 'shared' | 'smtp'
  largest: number | null
  keeper: { where: 'google' | 'microsoft'; audiences: Audience[]; stars: boolean } | 'sieve' | 'dispatch'
  addsBookings: boolean
  exchange: boolean
  reportsJunk: boolean
  sendAs: boolean
  company: 'Google' | 'Microsoft' | null
  cloud: 'Drive' | 'OneDrive' | null
  meetings: 'Google Meet' | 'Teams' | null
  contacts: string | null
  groups: boolean
  tasks: 'Google Tasks' | 'Microsoft To Do' | null
}

const GMAIL_SYNCED = ['inbox', 'all', 'sent', 'drafts', 'spam', 'trash', 'snoozed']

const imap: MailProvider = {
  host: null,
  labels: null,
  keptIn: (role) => role,
  syncs: (role) => role !== 'starred',
  sends: 'smtp',
  largest: null,
  keeper: 'sieve',
  addsBookings: false,
  exchange: false,
  reportsJunk: false,
  sendAs: false,
  company: null,
  cloud: null,
  meetings: null,
  contacts: null,
  groups: false,
  tasks: null,
}

const google: MailProvider = {
  ...imap,
  host: 'Gmail',
  labels: 'folders',
  keptIn: () => 'all',
  syncs: (role) => GMAIL_SYNCED.includes(role as string),
  sends: 'gmail',
  largest: PROVIDER_LARGEST,
  keeper: { where: 'google', audiences: ['all', 'contacts', 'organisation'], stars: true },
  addsBookings: true,
  sendAs: true,
  company: 'Google',
  cloud: 'Drive',
  meetings: 'Google Meet',
  contacts: phrase('Google contacts'),
  groups: true,
  tasks: 'Google Tasks',
}

const microsoft: MailProvider = {
  ...imap,
  host: 'Outlook',
  labels: 'categories',
  sends: 'graph',
  largest: PROVIDER_LARGEST,
  keeper: { where: 'microsoft', audiences: ['all', 'contacts', 'organisation'], stars: false },
  exchange: true,
  reportsJunk: true,
  company: 'Microsoft',
  cloud: 'OneDrive',
  meetings: 'Teams',
  contacts: phrase('Outlook contacts'),
  tasks: 'Microsoft To Do',
}

const shared: MailProvider = { ...microsoft, labels: null, sends: 'shared', keeper: 'dispatch', reportsJunk: false }

export const providerOf = (account: { kind: string; via?: string }): MailProvider =>
  account.kind === 'google' ? google : account.kind === 'microsoft' ? (account.via ? shared : microsoft) : imap

export const labelsAreFolders = (account: { kind: string; via?: string }) => providerOf(account).labels === 'folders'

// Where labels are folders, as on Gmail, Done takes off only the Inbox label: done in a label's folder, mail keeps that label.
export const keepsLabelWhenDone = (role: string | null | undefined) => role !== 'inbox' && role !== 'snoozed'
