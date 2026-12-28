import { languagesOf, wordsFor } from '../../../server/text/languages.ts'
import { forwardedStart } from '../../../server/mail/quoting.ts'
import { PICTURES } from '../../../server/text/markdown.ts'

export function ownText(text: string) {
  const forward = forwardedStart(text)
  const lines = (forward < 0 ? text : text.slice(0, forward)).split('\n')
  const signature = lines.findIndex((line) => /^--\s*$/.test(line))
  const above = signature < 0 ? lines : lines.slice(0, signature)
  const quoted = (line?: string) => line?.trimStart().startsWith('>')
  return above
    .filter(
      (line, i) =>
        !quoted(line) && !(line.trim().endsWith(':') && quoted(above.slice(i + 1).find((next) => next.trim()))),
    )
    .join('\n')
    .replace(PICTURES, '')
}

export const mentionsAttachment = (text: string) => {
  const own = ownText(text)
  return wordsFor('attachment', languagesOf({ text: own })).test(own)
}
