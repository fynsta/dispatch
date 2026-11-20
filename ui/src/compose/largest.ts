/** Attachment size limits, so the composer can warn before sending rather than the server after Undo has expired. */
import { call } from '../api'
import { MB } from '../sizes'
import type { Attachment, Draft } from '../../../server/api/compose.js'

/** Size factor of an encoded attachment: base64 plus a line break every 76 characters. */
const ENCODED = (4 / 3) * (78 / 76)

/** Attachment limit assumed when the account's server doesn't report one. */
const USUAL = 25 * MB

/** The files shown as attachments, leaving out the pictures in the text. */
export const filesOf = <A extends Pick<Attachment, 'cid'>>(attachments: A[]) => attachments.filter((a) => !a.cid)

/** The files a message sends: attachments plus inline images still referenced in the text. */
const sentFiles = (attachments: Attachment[], text: string) => attachments.filter((a) => !a.cid || text.includes(`cid:${a.cid}`))

const bytesOf = (a: Attachment) => a.size || Math.ceil((a.content.length * 3) / 4)

/** Total size of the files a message sends. */
export const filesSize = (attachments: Attachment[], text: string) => sentFiles(attachments, text).reduce((sum, a) => sum + bytesOf(a), 0)

/** The largest file a message sends, an attachment or a picture in the text. */
export const largestFile = (attachments: Attachment[], text: string) =>
  sentFiles(attachments, text).reduce<Attachment | undefined>((largest, a) => (!largest || bytesOf(a) > bytesOf(largest) ? a : largest), undefined)

/** `d` without `file`, and without its picture in the text if it is one. */
export const withoutFile = (d: Draft, file: Attachment): Draft => ({
  ...d,
  attachments: d.attachments.filter((a) => a !== file),
  text: file.cid ? d.text.replace(/!\[[^\]]*\]\(cid:([^)\s]+)\)/g, (picture, cid) => (cid === file.cid ? '' : picture)) : d.text,
})

/** Bytes of files that fit in the server's largest message, in whole MB; USUAL when the server reports none. */
export const filesLimit = (largest: number | null | undefined) => (largest ? Math.floor(largest / ENCODED / MB) * MB : USUAL)

/** The largest message in bytes the account's server accepts; null when unknown or the server can't be asked. */
export const largestOf = (accountId: string) =>
  call('GET /api/accounts/:id/largest', { id: accountId }).then(
    (r) => r.largest,
    () => null,
  )
