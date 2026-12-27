import { attachedBytes } from '../../../server/mail/listed.ts'
import { KB } from '../../../server/text/sizes.ts'
import type { Summary } from '../../../server/api/mail.ts'
import { fileEntry } from '../list/entries'

const LEAST = 100 * KB

export function largeFiles(largestFirst: Summary[], hasMore: boolean) {
  const last = largestFirst.at(-1)
  const unloaded = hasMore && last ? attachedBytes(last) : 0
  const files = largestFirst.flatMap((message) => (message.files ?? []).map((_, at) => fileEntry(message, at)))
  return { files: files.filter(({ file }) => file.size >= Math.max(LEAST, unloaded)), hasMore: unloaded >= LEAST }
}
