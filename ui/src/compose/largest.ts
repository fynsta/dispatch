import { call } from '../api'
import { MB } from '../../../server/text/sizes.ts'
import { PICTURES } from '../../../server/text/markdown.ts'
import { sentFiles } from '../../../server/mail/messageHtml.ts'
import type { Draft } from '../../../server/api/compose.ts'
import type { Attachment } from '../../../server/api/files.ts'

const BASE64_FACTOR = (4 / 3) * (78 / 76)

const ASSUMED_LIMIT = 25 * MB

export const filesOf = <A extends Pick<Attachment, 'cid'>>(attachments: A[]) => attachments.filter((a) => !a.cid)

const filesSent = (d: Draft) => sentFiles(d.attachments, d.text + (d.quote ?? ''))

const bytesOf = (a: Attachment) => a.size || Math.ceil((a.content.length * 3) / 4)

export const filesSize = (d: Draft) => filesSent(d).reduce((sum, a) => sum + bytesOf(a), 0)

export function filesToShed(d: Draft, limit: number) {
  const shed: Attachment[] = []
  let left = filesSize(d)
  for (const file of filesOf(d.attachments).sort((a, b) => bytesOf(b) - bytesOf(a))) {
    if (left <= limit) break
    shed.push(file)
    left -= bytesOf(file)
  }
  return shed
}

export const largestFile = (d: Draft) =>
  filesSent(d).reduce<Attachment | undefined>((largest, a) => (!largest || bytesOf(a) > bytesOf(largest) ? a : largest), undefined)

export const withoutFile = (d: Draft, file: Attachment): Draft => ({
  ...d,
  attachments: d.attachments.filter((a) => a !== file),
  text: file.cid ? d.text.replace(PICTURES, (picture, _name, src) => (src === `cid:${file.cid}` ? '' : picture)) : d.text,
})

export const filesLimit = (largest: number | null | undefined) => (largest ? Math.floor(largest / BASE64_FACTOR / MB) * MB : ASSUMED_LIMIT)

export const largestAccepted = (accountId: string) =>
  call('GET /api/accounts/:id/largest', { id: accountId }).then(
    (r) => r.largest,
    () => null,
  )
