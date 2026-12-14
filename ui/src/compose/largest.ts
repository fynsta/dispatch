import { call } from '../api'
import { MB } from '../../../server/text/sizes.ts'
import { PICTURES, sentFiles } from '../../../server/mail/markdown.ts'
import type { Draft } from '../../../server/api/compose.ts'
import type { Attachment } from '../../../server/api/files.ts'

const BASE64_FACTOR = (4 / 3) * (78 / 76)

const ASSUMED_LIMIT = 25 * MB

export const filesOf = <A extends Pick<Attachment, 'cid'>>(attachments: A[]) => attachments.filter((a) => !a.cid)

const filesSent = (d: Draft) => sentFiles(d.attachments, d.text + (d.quote ?? ''))

const bytesOf = (a: Attachment) => a.size || Math.ceil((a.content.length * 3) / 4)

export const filesSize = (d: Draft) => filesSent(d).reduce((sum, a) => sum + bytesOf(a), 0)

export const largestFile = (d: Draft) =>
  filesSent(d).reduce<Attachment | undefined>((largest, a) => (!largest || bytesOf(a) > bytesOf(largest) ? a : largest), undefined)

export const withoutFile = (d: Draft, file: Attachment): Draft => ({
  ...d,
  attachments: d.attachments.filter((a) => a !== file),
  text: file.cid ? d.text.replace(PICTURES, (picture, _name, src) => (src === `cid:${file.cid}` ? '' : picture)) : d.text,
})

export const filesLimit = (largest: number | null | undefined) => (largest ? Math.floor(largest / BASE64_FACTOR / MB) * MB : ASSUMED_LIMIT)

export const largestOf = (accountId: string) =>
  call('GET /api/accounts/:id/largest', { id: accountId }).then(
    (r) => r.largest,
    () => null,
  )
