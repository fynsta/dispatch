/**
 * How large a message's files may be: what they come to, and how much the account's server takes, so the composer can say
 * before sending that they are too many, rather than the server once the Undo is gone.
 */
import { api, type Attachment } from '../api'
import { locale, t } from '../i18n'

const MB = 1_000_000

/** How much larger a file is in a message: base64, and a line break after every 76 characters. */
export const ENCODED = (4 / 3) * (78 / 76)

/** What most mail servers take in files, where the account's doesn't say. */
export const USUAL = 25 * MB

/** What the files sent with a message come to: those attached, and images in the text still there. */
export const filesSize = (attachments: Attachment[], text: string) =>
  attachments.filter((a) => !a.cid || text.includes(`cid:${a.cid}`)).reduce((sum, a) => sum + (a.size || Math.ceil((a.content.length * 3) / 4)), 0)

/** How much in files fits in the largest message a server takes, in whole MB; USUAL where it says nothing. */
export const filesLimit = (largest: number | null | undefined) => (largest ? Math.floor(largest / ENCODED / MB) * MB : USUAL)

/** A size as people read it: 840 KB, 3.4 MB, 31 MB. */
export function size(bytes: number) {
  const n = (value: number, digits: number) => value.toLocaleString(locale(), { maximumFractionDigits: digits })
  if (bytes < MB) return t('{n} KB', { n: n(Math.max(1, Math.round(bytes / 1000)), 0) })
  return t('{n} MB', { n: n(bytes / MB, bytes < 10 * MB ? 1 : 0) })
}

/** The largest message, in bytes as it goes, the account's server takes; null where it doesn't say or can't be asked. */
export const largestOf = (accountId: string) =>
  api<{ largest: number | null }>(`accounts/${encodeURIComponent(accountId)}/largest`).then(
    (r) => r.largest,
    () => null,
  )
