import { languagesOf, wordsFor } from '../../../server/text/languages.ts'
import { forwardedStart } from '../../../server/mail/quoting.ts'
import { PICTURES } from '../../../server/text/markdown.ts'
import { withoutSignature } from './signatures'

export function ownText(text: string, signature = '') {
  const written = withoutSignature(text, signature)
  const forward = forwardedStart(written)
  const lines = (forward < 0 ? written : written.slice(0, forward)).split('\n')
  const quoted = (line?: string) => line?.trimStart().startsWith('>')
  return lines
    .filter(
      (line, i) =>
        !quoted(line) && !(line.trim().endsWith(':') && quoted(lines.slice(i + 1).find((next) => next.trim()))),
    )
    .join('\n')
    .replace(PICTURES, '')
}

export const mentionsAttachment = (text: string, signature = '') => {
  const own = ownText(text, signature)
  return wordsFor('attachment', languagesOf({ text: own })).test(own)
}
