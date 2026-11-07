/** Attachment size limits, so the composer can warn before sending rather than the server after Undo has expired. */
import { call } from '../api'
import { locale, t } from '../i18n'
import type { Attachment } from '../../../server/api/compose.js'

const MB = 1_000_000

/** Size factor of an encoded attachment: base64 plus a line break every 76 characters. */
export const ENCODED = (4 / 3) * (78 / 76)

/** Attachment limit assumed when the account's server doesn't report one. */
export const USUAL = 25 * MB

/** Total size of the files a message sends: attachments plus inline images still referenced in the text. */
export const filesSize = (attachments: Attachment[], text: string) =>
  attachments.filter((a) => !a.cid || text.includes(`cid:${a.cid}`)).reduce((sum, a) => sum + (a.size || Math.ceil((a.content.length * 3) / 4)), 0)

/** Bytes of files that fit in the server's largest message, in whole MB; USUAL when the server reports none. */
export const filesLimit = (largest: number | null | undefined) => (largest ? Math.floor(largest / ENCODED / MB) * MB : USUAL)

/** Formats a size for display: 840 KB, 3.4 MB, 31 MB. */
export function size(bytes: number) {
  const n = (value: number, digits: number) => value.toLocaleString(locale(), { maximumFractionDigits: digits })
  if (bytes < MB) return t('{n} KB', { n: n(Math.max(1, Math.round(bytes / 1000)), 0) })
  return t('{n} MB', { n: n(bytes / MB, bytes < 10 * MB ? 1 : 0) })
}

/** The largest message in bytes the account's server accepts; null when unknown or the server can't be asked. */
export const largestOf = (accountId: string) =>
  call('GET /api/accounts/:id/largest', { id: accountId }).then(
    (r) => r.largest,
    () => null,
  )
